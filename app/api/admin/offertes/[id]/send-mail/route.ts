import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { logPoging, looptNog, magNogEens, MAIL_BEZIG, type Poging } from '@/lib/email-poging'
import { mailSleutel } from '@/lib/email-verzoek'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { mailMerkVan, MERK_STIJL } from '@/lib/merk-mail'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { leesOfferte, markeerVerstuurd, publiekeLink } from '@/lib/offertes-server'
import { fout } from '../../_fout'
import { magOfferte, nietGevonden } from '../../_toegang'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
type Regel = { id: string; status: string; created_at: string; to_email: string | null; related_id: string | null; subject: string | null; body: string | null; html: string | null }

/**
 * POST — de offerte per mail versturen, vanuit de MailComposer (voorbeeld en
 * knop Versturen; nooit automatisch). De knop in de mail opent altijd de
 * publieke offertepagina. Eerst loggen in het E-mail Center, dan versturen,
 * dan de offerte op verstuurd. Zelfde verzend_sleutel = één mail.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!(await magOfferte(user.id, id))) return nietGevonden()
    const admin = createAdminSupabaseClient()
    const o = await leesOfferte(admin, id)
    if (!o) return nietGevonden()
    if (o.status === 'ingetrokken') return NextResponse.json({ error: 'Deze offerte is ingetrokken.' }, { status: 409 })
    if (o.status === 'geaccepteerd') return NextResponse.json({ error: 'Deze offerte is al geaccepteerd.' }, { status: 409 })

    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const aan = String(b.to_email ?? '').trim()
    const onderwerp = String(b.subject ?? '').trim().slice(0, 200)
    const tekst = String(b.body ?? '')
    if (!EMAIL.test(aan)) return NextResponse.json({ error: 'Vul een geldig e-mailadres in.' }, { status: 400 })
    if (!onderwerp) return NextResponse.json({ error: 'Het onderwerp is verplicht.' }, { status: 400 })
    if (/\{\{\s*[a-z_]+\s*\}\}/i.test(`${onderwerp}\n${tekst}`)) return NextResponse.json({ error: 'De mail bevat nog een niet ingevulde code tussen {{ }}.' }, { status: 400 })
    const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
    let mislukt: string | null = null
    let bezig: Regel | null = null
    if (sleutel) {
      // Weten we niet of deze mail al vertrok, dan vertrekt er nu niets.
      const al = rijOfFout(await admin.from('email_messages').select('id, status, created_at, to_email, related_id, subject, body, html').eq('verzend_sleutel', sleutel).maybeSingle()) as Regel | null
      if (al?.status === 'sent') {
        // De mail vertrok al, maar de offerte bleef een concept (de databank antwoordde toen niet): nu wel op verstuurd.
        if (o.status === 'concept' && al.related_id === o.id) {
          const ident = await leesAdminIdentiteit().catch(() => null)
          await markeerVerstuurd(admin, o, { aan: al.to_email ?? aan, logId: al.id, door: { id: user.id, email: user.email ?? null, naam: ident?.naam || null } })
        }
        return NextResponse.json({ ok: true, id: al.id, al_verstuurd: true, verstuurd_op: al.created_at })
      }
      if (al?.status === 'bezig') bezig = al
      if (al?.status === 'error') mislukt = al.id
    }

    const merk = mailMerkVan(b.merk ?? o.merk)
    const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
    const link = publiekeLink(o)
    const knop = String(b.cta_text ?? '').trim() || 'Offerte bekijken'
    await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
    const handtekening = handtekeningVoor(user.email, merk)
    const html = buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: link, merk, handtekening })
    const text = buildEmailText({ bodyText: tekst, ctaText: knop, ctaLink: link, merk, handtekening })
    const t = () => new Date().toISOString()

    // Bleef de regel op bezig staan (de databank antwoordde niet nadat de mail vertrok), dan mag exact dezelfde mail
    // nog eens: met dezelfde sleutel stuurt de provider geen tweede, en de offerte komt alsnog op verstuurd.
    if (bezig && !(magNogEens(bezig) && bezig.related_id === o.id && bezig.to_email === aan && bezig.subject === onderwerp && bezig.body === tekst && bezig.html === html)) {
      return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
    }

    // 1. Eerst loggen.
    const log: Poging = bezig ? { id: bezig.id } : await logPoging(admin, mislukt, {
      to_email: aan, to_client_id: o.client_id, subject: onderwerp, body: tekst, html, from_email: van, kind: 'offerte', audience: 'client',
      related_id: o.id, verzend_sleutel: sleutel, sent_by: user.id, sent_by_email: user.email ?? null, updated_at: t(),
    })
    if (log.fout) return NextResponse.json({ error: log.fout }, { status: log.status })
    const logId = log.id

    // 2. Versturen.
    const res = await sendEmailMetAfzenderTerugval({ to: aan, subject: onderwerp, text, html, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk), idempotencyKey: mailSleutel(sleutel, [aan, onderwerp, text, html, merk]) })
    // Loopt de eerste poging echt nog, dan weigert de provider deze; hoe het afliep, schrijft die eerste zelf.
    if (bezig && looptNog(res)) return NextResponse.json({ error: MAIL_BEZIG }, { status: 409 })
    if (logId) {
      const regel = admin.from('email_messages').update({ status: res.ok ? 'sent' : 'error', error: res.ok ? null : res.error ?? 'Onbekende fout', provider_id: res.id ?? null, updated_at: t() }).eq('id', logId)
      // Vertrok ze intussen via een andere poging, dan blijft ze verstuurd.
      await (res.ok ? regel : regel.eq('status', 'bezig'))
    }
    if (!res.ok) return NextResponse.json({ error: res.error || 'Verzenden mislukt' }, { status: 400 })

    // 3. Offerte op verstuurd (en het project bij).
    const ident = await leesAdminIdentiteit().catch(() => null)
    await markeerVerstuurd(admin, o, { aan, logId, door: { id: user.id, email: user.email ?? null, naam: ident?.naam || null } })
    const meta = requestMeta(req)
    await logAudit({ action: 'offerte.verstuurd', entityType: 'offerte', entityId: o.id, summary: `Offerte "${o.titel}" verstuurd naar ${aan}`, actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ ok: true, id: logId, verstuurd_op: t() })
  } catch (e) { return fout(e, 'offerte.send-mail') }
}
