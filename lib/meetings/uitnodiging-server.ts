import 'server-only'
import { sendEmail, EMAIL_FROM } from '@/lib/email'
import { buildEmailHtml } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { adresUit } from '@/lib/meetings/meeting-mail'
import { googleEventId, type Persoon } from '@/lib/meetings/model'
import { voorGenodigde } from '@/lib/meetings/klantboeking'
import {
  afzenderVoor, bouwUitnodigingIcs, icsUid, ontvangersVan, uitnodigingMail, verzendSleutel, volgnummer,
  type Organisator, type UitnodigingSoort, type MailMeeting,
} from '@/lib/meetings/uitnodiging'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export type UitnodigingMeetingRij = MailMeeting & {
  client_id: string | null; organisator_naam: string | null; organisator_email: string | null
  deelnemers: Persoon[]; created_by_email?: string | null; bedrijf?: string | null; uitnodiging_op?: string | null
  bron?: string | null; beheer_token_hash?: string | null; boeker_reden?: string | null
}

/**
 * Wie organiseert: naam en adres. Het adres is dat van de agenda (bram@, chiara@,
 * marco@nextgenmedia.be); de volledige naam komt uit Personeel. Zonder adres: null
 * (dan kan de app geen uitnodiging in iemands naam sturen).
 */
export async function organisatorVan(admin: Admin, m: Pick<UitnodigingMeetingRij, 'organisator_naam' | 'organisator_email'>): Promise<Organisator | null> {
  const email = m.organisator_email?.trim().toLowerCase()
  if (!email) return null
  const voornaam = (m.organisator_naam ?? '').trim().split(/\s+/)[0] || email.split('@')[0]
  let naam = m.organisator_naam?.trim() || voornaam
  try {
    const { data } = await admin.from('personeel').select('voornaam, achternaam, email').or(`email.eq.${email},voornaam.ilike.${voornaam.replace(/[%,()]/g, '')}`).limit(5)
    const rijen = (data ?? []) as { voornaam: string | null; achternaam: string | null; email: string | null }[]
    const p = rijen.find((r) => r.email?.toLowerCase() === email)
      ?? (rijen.filter((r) => (r.voornaam ?? '').toLowerCase() === voornaam.toLowerCase()).length === 1
        ? rijen.find((r) => (r.voornaam ?? '').toLowerCase() === voornaam.toLowerCase()) : undefined)
    const vol = [p?.voornaam, p?.achternaam].filter(Boolean).join(' ').trim()
    if (vol) naam = vol
  } catch { /* zonder Personeel: de naam van de agenda */ }
  return { naam, email }
}

const bedrijfNaam = (b?: string | null) => (b === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia')

/**
 * De uitnodiging (of de wijziging of annulering) versturen, in naam van de
 * organisator, met het agendabestand als bijlage. Werpt nooit: de uitkomst
 * komt terug en de oproeper bewaart ze op de meeting. Gelogd in het E-mail Center.
 */
export async function stuurUitnodiging(admin: Admin, m: UitnodigingMeetingRij, soort: UitnodigingSoort, extra: { verplaatstVan?: { starts_at: string; ends_at: string } | null } = {}): Promise<{ ok: true; naar: string[]; van: string } | { ok: false; fout: string }> {
  try {
    m = voorGenodigde(m)
    const org = await organisatorVan(admin, m)
    if (!org) return { ok: false, fout: 'Deze agenda heeft geen e-mailadres om de uitnodiging van te sturen (Instellingen → agenda, e-mail van de handtekening).' }
    const ontvangers = ontvangersVan(m, org.email)
    if (!ontvangers.length) return { ok: true, naar: [], van: org.email }
    const ics = bouwUitnodigingIcs(m, { soort, organisator: org, genodigden: ontvangers, uid: icsUid(m, googleEventId), volgnummer: volgnummer() })
    const mail = uitnodigingMail(m, { soort, organisator: org, bedrijf: bedrijfNaam(m.bedrijf), ontvangers, verplaatstVan: extra.verplaatstVan ?? null })
    await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
    const merk = m.bedrijf === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
    // Vanaf het adres van de organisator, dus met diens handtekening (als die er een heeft).
    const html = buildEmailHtml({ bodyText: mail.tekst, ctaText: mail.ctaTekst, ctaLink: mail.ctaLink, merk, handtekening: handtekeningVoor(org.email, merk) })
    const { from, replyTo } = afzenderVoor(org, adresUit(EMAIL_FROM))
    const methode = soort === 'annulering' ? 'CANCEL' : 'REQUEST'
    const res = await sendEmail({
      from, replyTo, to: ontvangers.map((p) => p.email), subject: mail.onderwerp, text: mail.tekst, html,
      attachments: [{ filename: soort === 'annulering' ? 'annulering.ics' : 'uitnodiging.ics', content: Buffer.from(ics, 'utf8').toString('base64'), contentType: `text/calendar; charset=utf-8; method=${methode}` }],
      idempotencyKey: verzendSleutel(m, soort, ontvangers),
    })
    try {
      await admin.from('email_messages').insert({
        to_email: ontvangers.map((p) => p.email).join(', '), subject: mail.onderwerp, body: mail.tekst, html, from_email: from,
        kind: soort === 'annulering' ? 'meeting_annulering' : 'meeting_uitnodiging', audience: 'client', trigger_type: 'auto',
        status: res.ok ? 'sent' : 'error', error: res.ok ? null : String(res.error ?? '').slice(0, 300), provider_id: res.id ?? null,
        related_id: m.id, sent_by_email: m.created_by_email ?? null, ...(m.client_id ? { to_client_id: m.client_id } : {}),
      })
    } catch { /* logboek is een extra */ }
    if (!res.ok) return { ok: false, fout: String(res.error ?? 'Versturen mislukt').slice(0, 300) }
    return { ok: true, naar: ontvangers.map((p) => p.email), van: org.email }
  } catch (e) {
    return { ok: false, fout: (e instanceof Error ? e.message : 'Versturen mislukt').slice(0, 300) }
  }
}

/** Het agendabestand voor de bevestiging van een klantboeking (de bevestiging is daar de uitnodiging). */
export async function uitnodigingBijlage(admin: Admin, m: UitnodigingMeetingRij): Promise<{ filename: string; content: string; contentType: string } | null> {
  try {
    m = voorGenodigde(m)
    const org = await organisatorVan(admin, m)
    if (!org) return null
    const ontvangers = ontvangersVan(m, org.email)
    if (!ontvangers.length) return null
    const ics = bouwUitnodigingIcs(m, { soort: 'nieuw', organisator: org, genodigden: ontvangers, uid: icsUid(m, googleEventId), volgnummer: volgnummer() })
    return { filename: 'uitnodiging.ics', content: Buffer.from(ics, 'utf8').toString('base64'), contentType: 'text/calendar; charset=utf-8; method=REQUEST' }
  } catch { return null }
}
