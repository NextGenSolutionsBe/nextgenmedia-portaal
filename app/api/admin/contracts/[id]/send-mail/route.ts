import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { mailSleutel } from '@/lib/email-verzoek'
import { looptNog, magNogEens, MAIL_BEZIG } from '@/lib/email-poging'
import { mailMerkVan, MERK_STIJL } from '@/lib/merk-mail'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { logContractEvent } from '@/lib/contract-audit'
import { revalidatePath } from 'next/cache'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { canonicalStatus, NIET_NAAR_VERZONDEN } from '@/lib/contract-status'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const adressen = (v: unknown): string[] => String(v ?? '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
/**
 * Insert/update die ontbrekende kolommen laat vallen (werkt ook vóór de migratie). Met `alsStatus` enkel als de
 * regel nog in die status staat; staat ze er niet meer in, dan zijn id en fout allebei leeg.
 */
async function veerkrachtig(admin: Admin, op: 'insert' | 'update', rij: Record<string, unknown>, id?: string, alsStatus?: string): Promise<{ id: string | null; fout: string | null }> {
  const p = { ...rij }
  for (let i = 0; i < 10; i++) {
    const q = op === 'insert' ? admin.from('email_messages').insert(p).select('id').single() : admin.from('email_messages').update(p).eq('id', id)
    const { data, error } = await (alsStatus ? q.eq('status', alsStatus).select('id') : q)
    if (!error) return { id: op === 'insert' ? String(data.id) : alsStatus && !data?.length ? null : id ?? null, fout: null }
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in p) { delete p[col]; continue }
    return { id: null, fout: String(error.message || 'Onbekende fout') }
  }
  return { id: null, fout: 'Te veel ontbrekende kolommen' }
}

// POST — admin verstuurt bewust de contractmail (nooit automatisch).
// Werkt voor gekoppelde én losse contracten. Elke verzendpoging wordt EERST
// gelogd (status 'bezig', met de volledige mail), daarna verstuurd en bijgewerkt
// naar 'sent' of 'error' met de berichtreferentie van de mailprovider.
// Zet de contractstatus op 'sent' (verzonden); dat is NIET 'getekend'.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const admin = createAdminSupabaseClient()
    const { data: contract, error: contractFout } = await admin.from('contracts').select('*').eq('id', id).maybeSingle()
    nietTeLezen(contractFout)
    if (!contract) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const b = await req.json()
    const subject = (b.subject as string)?.trim()
    const body = (b.body as string) ?? ''
    const ctaText = (b.cta_text as string)?.trim() || null
    const ctaLink = (b.cta_link as string)?.trim() || null
    if (!subject) return NextResponse.json({ error: 'Onderwerp is verplicht' }, { status: 400 })

    // Ontvanger: expliciete override → ondertekenaar → klant-e-mail.
    let toEmail = (b.to_email as string)?.trim() || contract.signer_email || ''
    if (!toEmail && contract.client_id) {
      const client = rijOfFout(await admin.from('clients').select('email').eq('id', contract.client_id).maybeSingle())
      toEmail = client?.email || ''
    }
    if (!toEmail) return NextResponse.json({ error: 'Geen e-mailadres voor deze ontvanger' }, { status: 400 })
    if (!EMAIL.test(toEmail)) return NextResponse.json({ error: `“${toEmail}” is geen geldig e-mailadres.` }, { status: 400 })
    const cc = adressen(b.cc)
    const fout = cc.find((x) => !EMAIL.test(x))
    if (fout) return NextResponse.json({ error: `“${fout}” (cc) is geen geldig e-mailadres.` }, { status: 400 })
    // Optioneel: een verborgen kopie naar het eigen adres (aanvulling op het logboek, geen vervanging).
    const bcc = b.kopie_naar_mij === true && user.email && EMAIL.test(user.email) ? [user.email] : []

    // Een herinnering bij een al verstuurd contract laat status en verzenddatum
    // ongemoeid: "Geopend" blijft zichtbaar en de wachttijd telt verder.
    const herinnering = b.herinnering === true && !!contract.sent_at
    // Het contract op verzonden. Enkel een antwoord als het niet lukte: nog eens versturen met dezelfde sleutel stuurt
    // geen tweede mail en zet het alsnog op verzonden.
    const zetVerzonden = async () => {
      const { error } = await admin.from('contracts').update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', id).not('status', 'in', NIET_NAAR_VERZONDEN)
      if (!error) return null
      console.error('[contractmail] status → verzonden mislukt:', error.message)
      return NextResponse.json({ error: 'De mail is vertrokken, maar het contract staat nog niet op verzonden. Klik nog eens op Versturen: er vertrekt geen tweede mail.' }, { status: 503 })
    }

    // Een sleutel per verzendpoging (zoals /api/admin/email/send): dubbelklikken of opnieuw proberen
    // na een netwerkfout stuurt nooit een tweede mail.
    const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
    let herprobeerId: string | null = null
    let bezig: Record<string, string | null> | null = null
    if (sleutel) {
      // Weten we niet of deze mail al vertrok, dan vertrekt er nu niets.
      const al = rijOfFout(await admin.from('email_messages').select('id, status, created_at, to_email, cc, bcc, subject, body, html').eq('verzend_sleutel', sleutel).maybeSingle())
      if (al) {
        if (al.status === 'bezig') bezig = al
        else if (al.status !== 'error') {
          // Intussen aangepast in hetzelfde venster: niet doen alsof de nieuwe versie vertrok.
          if (al.to_email !== toEmail || al.subject !== subject || (al.body ?? '') !== body || (al.cc ?? '') !== cc.join(', ')) return NextResponse.json({ error: `Deze mail vertrok al naar ${al.to_email}, zonder je laatste aanpassing. Sluit het venster en open het opnieuw om nog een mail te sturen.` }, { status: 409 })
          // De mail vertrok al, maar het contract bleef klaarstaan (de databank antwoordde toen niet): nu wel op verzonden.
          const nogNiet = al.status === 'sent' && !herinnering && ['klaar_voor_verzenden', 'verlopen'].includes(canonicalStatus(contract.status)) ? await zetVerzonden() : null
          if (nogNiet) return nogNiet
          return NextResponse.json({ ok: true, id: al.id, log_id: al.id, to: al.to_email, al_verstuurd: true })
        }
        if (!bezig) herprobeerId = String(al.id)
      }
    }
    const templateId = typeof b.template_id === 'string' && UUID.test(b.template_id) ? b.template_id : null
    const templateNaam = typeof b.template_name === 'string' ? b.template_name.trim().slice(0, 200) || null : null

    const merk = mailMerkVan(b.merk)
    const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
    await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
    const htmlOpts = { bodyText: body, ctaText, ctaLink, merk, handtekening: handtekeningVoor(user.email, merk) }
    const html = buildEmailHtml(htmlOpts)
    const text = buildEmailText(htmlOpts)
    // Bleef de regel op bezig staan, dan mag exact dezelfde mail nog eens (zie magNogEens).
    if (bezig && !(magNogEens(bezig) && bezig.to_email === toEmail && bezig.subject === subject && bezig.body === body && (bezig.cc ?? '') === cc.join(', ') && (bezig.bcc ?? '') === bcc.join(', ') && bezig.html === html)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
    const nu = () => new Date().toISOString()
    const bijlage = ctaLink ? `Ondertekenlink: ${ctaLink}${contract.signed_pdf_path ? ' · getekende versie beschikbaar' : contract.pdf_path ? ` · contractversie: ${String(contract.pdf_path).split('/').pop()}` : ''}` : contract.pdf_path ? `Contractversie: ${String(contract.pdf_path).split('/').pop()}` : null

    // 1. Eerst loggen: zo is elke verzendpoging terug te vinden, ook als er onderweg iets misgaat.
    const rij = {
      to_email: toEmail, to_client_id: contract.client_id || null, contract_id: id, related_id: id,
      subject, body, html, cc: cc.join(', ') || null, bcc: bcc.join(', ') || null, from_email: van, bijlage,
      template_id: templateId, template_name: templateNaam, kind: 'contract', audience: 'client',
      status: 'bezig', sent_by: user.id, sent_by_email: user.email ?? null, updated_at: nu(),
    }
    // Enkel wie een mislukte poging als eerste vastneemt, verstuurt ze opnieuw.
    const log = bezig ? { id: String(bezig.id), fout: null } : herprobeerId
      ? await veerkrachtig(admin, 'update', { ...rij, error: null }, herprobeerId, 'error')
      : await veerkrachtig(admin, 'insert', { ...rij, verzend_sleutel: sleutel })
    const logId = log.id
    // Twee keer tegelijk met dezelfde sleutel: de andere poging is al bezig.
    if (!logId && (!log.fout || /duplicate|unique/i.test(log.fout))) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
    // Zonder regel in het logboek vertrekt er niets: anders weet niemand dat de klant deze mail kreeg.
    if (!logId) {
      console.error('[contractmail] loggen mislukt:', log.fout)
      return NextResponse.json({ error: 'De mail kon niet gelogd worden; er is niets verstuurd. Probeer opnieuw.' }, { status: 503 })
    }

    // 2. Versturen.
    const result = await sendEmailMetAfzenderTerugval({ to: toEmail, subject, text, html, cc, bcc, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk), idempotencyKey: mailSleutel(sleutel, [toEmail, cc.join(','), bcc.join(','), subject, text, html, merk]) })

    if (bezig && looptNog(result)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })

    // 3. Resultaat vastleggen (status + berichtreferentie of foutmelding).
    await veerkrachtig(admin, 'update', { status: result.ok ? 'sent' : 'error', error: result.ok ? null : result.error ?? 'Onbekende fout', provider_id: result.id || null, updated_at: nu() }, logId, result.ok ? undefined : 'bezig') // vertrok ze intussen via een andere poging, dan blijft ze verstuurd

    if (!result.ok) return NextResponse.json({ error: result.error, log_id: logId }, { status: 400 })

    // Status → verzonden (sent) + audit, tenzij al getekend/geannuleerd (ook als dat tijdens het versturen gebeurde).
    let nogNiet: NextResponse | null = null
    if (!herinnering && !['signed', 'getekend', 'cancelled', 'geannuleerd', 'niet_geaccepteerd', 'declined'].includes(String(contract.status))) {
      nogNiet = await zetVerzonden()
    }
    // Dezelfde mail nog eens (haar regel stond nog op bezig): één regel in de tijdlijn.
    const al = bezig ? (await admin.from('contract_events').select('id').eq('contract_id', id).contains('meta', { email_message_id: logId }).limit(1)).data : null
    if (!al?.length) await logContractEvent(admin, id, herinnering ? 'herinnering_verstuurd' : 'sent', {
      actor: user.email ?? user.id, meta: { to: toEmail, cc: cc.length ? cc : null, template: templateNaam, email_message_id: logId, provider_id: result.id ?? null },
    })

    try {
      revalidatePath('/admin/contracts')
      revalidatePath(`/admin/contracts/${id}`)
      if (contract.client_id) revalidatePath(`/admin/clients/${contract.client_id}`)
    } catch { }

    if (nogNiet) return nogNiet
    return NextResponse.json({ ok: true, id: result.id, to: toEmail, log_id: logId })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
