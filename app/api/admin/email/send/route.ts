import { safeMessage } from '@/lib/api-error'
import { zonderWachtwoord } from '@/lib/klanten/toegangsmail'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { mailMerkVan, MERK_STIJL } from '@/lib/merk-mail'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { workflowControle } from '@/lib/team/nakijken-server'
import { geldigeOntvanger, geldigeKnopLink, mailSleutel } from '@/lib/email-verzoek'
import { magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { rateLimit } from '@/lib/rate-limit'
import { looptNog, magNogEens, MAIL_BEZIG } from '@/lib/email-poging'
import { nietTeLezen } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

/** Zoveel mails per dag kan een medewerker via het mailvenster sturen (zaakvoerders onbeperkt): ruim boven wat iemand echt stuurt. */
const MAX_PER_DAG = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function requireAdminUser() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
  const isAdmin = data?.role === 'admin'
  return isAdmin || (await isActiveStaff(user.id)) ? { user, isAdmin } : null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
/** Schrijven die ontbrekende (niet-gemigreerde) kolommen laat vallen en opnieuw probeert. */
async function veerkrachtig(admin: Admin, tabel: string, op: 'insert' | 'update', rij: Record<string, unknown>, id?: string): Promise<{ id: string | null; fout: string | null }> {
  const p = { ...rij }
  for (let i = 0; i < 12; i++) {
    const q = op === 'insert' ? admin.from(tabel).insert(p).select('id').single() : admin.from(tabel).update(p).eq('id', id)
    const { data, error } = await q
    if (!error) return { id: op === 'insert' ? String(data.id) : id ?? null, fout: null }
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in p) { delete p[col]; continue }
    return { id: null, fout: String(error.message || 'Opslaan mislukt') }
  }
  return { id: null, fout: 'Opslaan mislukt' }
}

/**
 * POST — iemand van het team verstuurt bewust een mail naar een klant (nooit
 * automatisch; altijd vanuit de MailComposer met voorbeeld).
 *  · verzend_sleutel: één per verzendpoging. Dezelfde klik (dubbelklik, netwerk
 *    dat opnieuw probeert) verstuurt nooit twee keer; een eerder gelukte poging
 *    geeft gewoon haar resultaat terug.
 *  · deadline_id: de goedkeuringstermijn waarbij deze mail hoort. Na een gelukte
 *    verzending krijgt die termijn het tijdstip en de deadline die in de mail stond.
 * Elke poging wordt EERST gelogd (status 'bezig'), dan verstuurd en bijgewerkt
 * naar 'sent' of 'error'. Een fout van de mailprovider (of geen sleutel
 * geconfigureerd) komt als fout terug: nooit doen alsof er gemaild werd.
 */
export async function POST(req: NextRequest) {
  try {
    const wie = await requireAdminUser()
    if (!wie) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { user, isAdmin } = wie

    const b = await req.json()
    const toEmail = (b.to_email as string)?.trim()
    const subject = (b.subject as string)?.trim()
    const body = (b.body as string) ?? ''
    const ctaText = (b.cta_text as string)?.trim() || null
    const ctaLink = (b.cta_link as string)?.trim() || null
    if (!toEmail) return NextResponse.json({ error: 'Geen e-mailadres voor deze klant' }, { status: 400 })
    if (!geldigeOntvanger(toEmail)) return NextResponse.json({ error: 'Dit is geen geldig e-mailadres. Eén adres per mail.' }, { status: 400 })
    if (!subject) return NextResponse.json({ error: 'Onderwerp is verplicht' }, { status: 400 })
    if (ctaText && ctaLink && !geldigeKnopLink(ctaLink)) return NextResponse.json({ error: 'De link van de knop klopt niet. Gebruik een volledig adres dat begint met https://.' }, { status: 400 })
    // Een nooit ingevulde placeholder ({{voornaam}}, …) mag nooit vertrekken.
    if (/\{\{\s*[a-z_]+\s*\}\}/i.test(`${subject}\n${body}`)) return NextResponse.json({ error: 'De mail bevat nog een niet ingevulde code tussen {{ }}. Pas de tekst aan voor je verstuurt.' }, { status: 400 })
    const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
    const deadlineId = typeof b.deadline_id === 'string' && UUID.test(b.deadline_id) ? b.deadline_id : null
    const klant = typeof b.to_client_id === 'string' && UUID.test(b.to_client_id) ? b.to_client_id : null
    // Wie aan één bedrijf vastzit, zet geen mail in het dossier van een klant van het andere bedrijf.
    const clientId = klant && (await magKlantKoppelen(user.id, klant)) ? klant : null
    const kind = String(b.kind || 'generic').trim().slice(0, 40) || 'generic'

    const admin = createAdminSupabaseClient()

    // De oplevering bij Solutions (video van een workflow): de eerste keren eerst ter controle (versie 3, fase 4).
    if (kind === 'ngs_workflow') {
      const controle = await workflowControle(admin, user.id, b.workflow_id)
      if (controle) return NextResponse.json(controle.body, { status: controle.status })
    }

    // De termijn moet van dezelfde klant zijn; anders koppelen we niets.
    let deadline: { id: string; deadline: string } | null = null
    if (deadlineId) {
      const { data: d, error: dFout } = await admin.from('content_goedkeuring_deadlines').select('id, client_id, deadline').eq('id', deadlineId).maybeSingle()
      nietTeLezen(dFout)
      if (!d || d.client_id !== clientId) return NextResponse.json({ error: 'Deze goedkeuringstermijn hoort niet bij deze klant.' }, { status: 400 })
      deadline = { id: d.id, deadline: d.deadline }
    }

    // 0. Werd deze verzendpoging al verwerkt?
    let herprobeerId: string | null = null
    let bezig: { id: string; created_at: string; to_email: string | null; subject: string | null; body: string | null; html: string | null } | null = null
    if (sleutel) {
      const { data: al, error: alFout } = await admin.from('email_messages').select('id, status, created_at, to_email, subject, body, html').eq('verzend_sleutel', sleutel).maybeSingle()
      if (!alFout && al) {
        if (al.status === 'sent') {
          // Intussen een ander adres of een andere tekst in hetzelfde venster: niet doen alsof die versie vertrok. Een mail
          // over een oplevering ('generic') heeft een sleutel per adres en gaat na een fout opnieuw naar iedereen: daar telt enkel het adres.
          const anders = String(al.to_email ?? '').trim().toLowerCase() !== toEmail.toLowerCase() || (kind !== 'generic' && (al.subject !== subject || (al.body ?? '') !== zonderWachtwoord(body)))
          if (anders) return NextResponse.json({ error: `Deze mail vertrok al naar ${al.to_email}, zonder je laatste aanpassing. Sluit het venster en open het opnieuw om nog een mail te sturen.` }, { status: 409 })
          return NextResponse.json({ ok: true, id: al.id, al_verstuurd: true, verstuurd_op: al.created_at })
        }
        if (al.status === 'bezig') bezig = al
        else herprobeerId = String(al.id)   // vorige poging mislukte: dezelfde rij opnieuw gebruiken
      }
    }

    if (!isAdmin) {
      const rem = await rateLimit(`email-send:${user.id}`, { limit: MAX_PER_DAG, windowSec: 86_400 })
      if (!rem.allowed) return NextResponse.json({ error: `Je verstuurde vandaag al ${MAX_PER_DAG} mails. Probeer het morgen opnieuw.` }, { status: 429 })
    }

    // Merk: huisstijl en afzender (NextGenSolutions valt terug op het hoofdadres zolang dat domein niet geverifieerd is).
    const merk = mailMerkVan(b.merk)
    const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
    await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
    // De handtekening van wie verstuurt, in de gekozen huisstijl (enkel wie er een heeft).
    const htmlOpts = { bodyText: body, ctaText, ctaLink, merk, handtekening: handtekeningVoor(user.email, merk) }
    const html = buildEmailHtml(htmlOpts)
    const text = buildEmailText(htmlOpts)
    // De ontvanger krijgt de volledige mail; een wachtwoord komt nooit leesbaar in het logboek.
    const bodyLog = zonderWachtwoord(body)
    const htmlLog = bodyLog === body ? html : buildEmailHtml({ ...htmlOpts, bodyText: bodyLog })
    // Bleef de regel op bezig staan, dan mag exact dezelfde mail nog eens (zie magNogEens): de knop die dat vraagt, loopt anders vast.
    if (bezig && !(magNogEens(bezig) && bezig.to_email === toEmail && bezig.subject === subject && bodyLog === body && bezig.body === body && bezig.html === html)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
    const nu = () => new Date().toISOString()
    const rij = {
      to_email: toEmail, to_client_id: clientId, subject, body: bodyLog, html: htmlLog, from_email: van,
      template_id: b.template_id && UUID.test(String(b.template_id)) ? b.template_id : null, template_name: b.template_name || null,
      kind, audience: 'client', related_id: deadline?.id ?? null, verzend_sleutel: sleutel,
      sent_by: user.id, sent_by_email: user.email ?? null, updated_at: nu(),
    }

    // 1. Eerst loggen.
    let logId: string | null = bezig?.id ?? herprobeerId
    if (herprobeerId) {
      // Enkel wie de mislukte poging als eerste vastneemt, verstuurt ze opnieuw.
      const { data: mijn, error: claimFout } = await admin.from('email_messages').update({ status: 'bezig', error: null }).eq('id', herprobeerId).eq('status', 'error').select('id')
      if (!claimFout && !mijn?.length) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
      await veerkrachtig(admin, 'email_messages', 'update', { ...rij, verzend_sleutel: undefined, status: 'bezig', error: null }, herprobeerId)
    } else if (!bezig) {
      const r = await veerkrachtig(admin, 'email_messages', 'insert', { ...rij, status: 'bezig' })
      if (r.fout && /duplicate key|unique/i.test(r.fout)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
      logId = r.id
    }

    // 2. Versturen.
    const result = await sendEmailMetAfzenderTerugval({ to: toEmail, subject, text, html, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk), idempotencyKey: mailSleutel(sleutel, [toEmail, subject, text, html, merk]) })

    if (bezig && looptNog(result)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })

    // 3. Resultaat vastleggen. Lukte het vooraf loggen niet, dan alsnog achteraf (zoals voorheen).
    const resultaat = { status: result.ok ? 'sent' : 'error', error: result.ok ? null : result.error ?? 'Onbekende fout', provider_id: result.id || null, updated_at: nu() }
    if (logId) await veerkrachtig(admin, 'email_messages', 'update', resultaat, logId)
    else logId = (await veerkrachtig(admin, 'email_messages', 'insert', { ...rij, verzend_sleutel: null, ...resultaat })).id

    if (!result.ok) return NextResponse.json({ error: result.error || 'Verzenden mislukt', log_id: logId }, { status: 400 })

    // 4. De goedkeuringstermijn weet nu wanneer en met welke deadline er gemaild werd.
    const verstuurdOp = nu()
    if (deadline) await veerkrachtig(admin, 'content_goedkeuring_deadlines', 'update', { mail_verstuurd_op: verstuurdOp, mail_deadline: deadline.deadline, mail_message_id: logId, updated_at: verstuurdOp }, deadline.id)

    return NextResponse.json({ ok: true, id: logId, provider_id: result.id ?? null, verstuurd_op: verstuurdOp })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
