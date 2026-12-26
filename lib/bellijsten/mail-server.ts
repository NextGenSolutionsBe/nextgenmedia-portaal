import 'server-only'
import { createHash, createHmac } from 'crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { sendEmail, sendEmailMetAfzenderTerugval, baseUrl } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { eigenAgenda, isEmail } from '@/lib/meetings/model'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { BelFout, type Ik } from './server'
import { isBelBedrijf, type BelBedrijf, type BelLead, type BelLijst } from './model'
import {
  adresVoorstellen, belMailAfzender, belMailVoorstellen, voornaamVan, BEL_MAIL_WEBSITE, BEL_MAIL_MAX_PER_DAG, BEL_MAIL_EERDER_DAGEN,
  KNOP_AFSPRAAK, KNOP_WEBSITE, LINK_GELDIG_DAGEN, type BelMailSoort,
} from './mail'

/**
 * Mail vanuit de bellijst (16 dec 2026): een kant-en-klare mail na een gesprek, aan te passen
 * en enkel na een klik verstuurd, vanaf het eigen adres van wie belt. De knop Afspraak aanvragen
 * opent een persoonlijke link (/afspraak/<token>, 30 dagen) waar de prospect een vrij moment kiest;
 * wij bevestigen. We bewaren enkel de SHA-256 van de link.
 *
 * Geen spam: één mail per klik naar één adres, in naam van een persoon (antwoorden komen in de
 * eigen mailbox), een tekstversie erbij, geen volgpixels, enkel links naar onze eigen domeinen,
 * hoogstens BEL_MAIL_MAX_PER_DAG per persoon per 24 uur en een waarschuwing als de lead kort
 * geleden al een mail kreeg. Elke mail staat in het E-mail Center en als notitie op de lead
 * (zonder uitkomst: een mail is geen belletje en telt niet in de statistieken).
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const geheim = () => process.env.BELMAIL_GEHEIM || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
/** Dezelfde verzendpoging = dezelfde link: een herhaling (time-out, dubbele klik) verstuurt nooit een tweede, andere mail. */
function tokenVoor(sleutel: string): string {
  const g = geheim()
  if (!g) throw new BelFout('Versturen kan nu niet: de app mist een geheim op de server.', 503)
  return createHmac('sha256', g).update(`belmail:${sleutel}`).digest('base64url').slice(0, 43)
}
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex')
export const afspraakUrl = (token: string): string => `${baseUrl()}/afspraak/${token}`

type Agenda = { id: string; name: string | null; status: string; active: boolean | null; provider: string; signature_email: string | null; signature_phone?: string | null }

/**
 * In welke agenda komt een aangevraagde afspraak? De eigen Google-agenda van wie mailt
 * (handtekening = eigen adres), anders de vaste agenda van dat bedrijf (Pipeline). Lukt het
 * lezen niet, dan een fout: met "geen agenda" vertrok de mail zonder de knop Afspraak aanvragen.
 */
export async function afspraakAgenda(admin: Admin, email: string, merk: BelBedrijf): Promise<{ id: string; naam: string; eigen: boolean; telefoon: string | null } | null> {
  const nietGelezen = () => new BelFout('De agenda voor de knop Afspraak aanvragen kon niet gelezen worden. Probeer het opnieuw: er is niets verstuurd.', 503)
  const met = await admin.from('sales_calendar_connections').select('id, name, status, active, provider, signature_email, signature_phone').eq('active', true)
  const { data: rijen, error }: { data: unknown[] | null; error: unknown } = met.error
    ? await admin.from('sales_calendar_connections').select('id, name, status, active, provider, signature_email').eq('active', true)
    : met
  if (error) throw nietGelezen()
  const lijst = (rijen ?? []) as Agenda[]
  const naamVan = (a: Agenda) => String(a.name ?? '').split(/\s+[—-]\s+/)[0] || 'NextGenMedia'
  const eigen = eigenAgenda(lijst, email)
  const a = eigen ? lijst.find((x) => x.id === eigen) : null
  if (a) return { id: a.id, naam: naamVan(a), eigen: true, telefoon: a.signature_phone ?? null }
  const { data: p, error: pFout } = await admin.from('sales_pipelines').select('default_calendar_id').eq('key', merk).maybeSingle()
  if (pFout) throw nietGelezen()
  const vast = lijst.find((x) => x.id === (p as { default_calendar_id?: string | null } | null)?.default_calendar_id && x.status === 'connected')
  return vast ? { id: vast.id, naam: naamVan(vast), eigen: false, telefoon: null } : null
}

export type BelMailContext = {
  aan: string
  adresVoorstellen: { email: string; uitleg: string }[]
  voorstellen: ReturnType<typeof belMailVoorstellen>
  merk: BelBedrijf
  van: string
  /** null = er is geen agenda; ontbreekt het bedrijf, dan was ze even niet te lezen. */
  agenda: Partial<Record<BelBedrijf, { naam: string; eigen: boolean } | null>>
  eerder: { op: string; door: string | null; onderwerp: string | null; aan: string } | null
  vandaag: number
  max: number
  websites: Record<BelBedrijf, string>
  knop: string
  knop2: string
}

/** Alles voor het mailvenster: adres (met voorstellen), de mails per bedrijf, wie afzender is en of er al gemaild werd. */
export async function belMailContext(admin: Admin, lead: BelLead & { lijst: BelLijst | null }, ik: Ik, voorkeur: BelBedrijf | null): Promise<BelMailContext> {
  const merk: BelBedrijf = voorkeur ?? (isBelBedrijf(lead.lijst?.bedrijf) ? lead.lijst!.bedrijf : isBelBedrijf(lead.bedrijf) ? lead.bedrijf : 'nextgenmedia')
  const sinds = new Date(Date.now() - 24 * 3600_000).toISOString()
  const [media, solutions, eerderRes, telRes] = await Promise.all([
    // Enkel voor het voorbeeld: niet te lezen = onbekend (nooit "er is geen agenda"); bij het versturen kijken we opnieuw.
    afspraakAgenda(admin, ik.email, 'nextgenmedia').catch(() => undefined),
    afspraakAgenda(admin, ik.email, 'nextgensolutions').catch(() => undefined),
    admin.from('bel_afspraak_links').select('verstuurd_op, afzender_naam, onderwerp, ontvanger_email').eq('lead_id', lead.id).not('verstuurd_op', 'is', null)
      .gte('verstuurd_op', new Date(Date.now() - BEL_MAIL_EERDER_DAGEN * 86400_000).toISOString()).order('verstuurd_op', { ascending: false }).limit(1),
    admin.from('bel_afspraak_links').select('id', { count: 'exact', head: true }).eq('afzender_id', ik.userId).gte('verstuurd_op', sinds),
  ])
  stopBijLeesfout(eerderRes, telRes) // anders lijkt het of deze lead nog geen mail kreeg
  const e = ((eerderRes.data ?? []) as { verstuurd_op: string; afzender_naam: string | null; onderwerp: string | null; ontvanger_email: string }[])[0]
  const telefoon = media?.eigen ? media.telefoon : solutions?.eigen ? solutions.telefoon : null
  const afz = belMailAfzender({ naam: ik.naam, email: ik.email })
  return {
    aan: lead.email?.trim().toLowerCase() || '',
    adresVoorstellen: adresVoorstellen({ email: lead.email, website: lead.website, contactpersoon: lead.contactpersoon }),
    voorstellen: belMailVoorstellen({ voornaam: voornaamVan(lead.contactpersoon), afzender: { naam: ik.naam, telefoon } }),
    merk, van: afz.from,
    agenda: { nextgenmedia: media && { naam: media.naam, eigen: media.eigen }, nextgensolutions: solutions && { naam: solutions.naam, eigen: solutions.eigen } },
    eerder: e ? { op: e.verstuurd_op, door: e.afzender_naam, onderwerp: e.onderwerp, aan: e.ontvanger_email } : null,
    vandaag: telRes.count ?? 0, max: BEL_MAIL_MAX_PER_DAG, websites: BEL_MAIL_WEBSITE, knop: KNOP_AFSPRAAK, knop2: KNOP_WEBSITE,
  }
}

export type BelMailInvoer = { aan: unknown; onderwerp: unknown; tekst: unknown; knop: unknown; knop2: unknown; merk: unknown; soort: unknown; verzend_sleutel: unknown }

/**
 * Versturen. Zelfde verzend_sleutel opnieuw (dubbele klik, time-out) = dezelfde mail met
 * dezelfde link en dezelfde sleutel bij de mailprovider: nooit twee mails.
 */
export async function verstuurBelMail(admin: Admin, lead: BelLead & { lijst: BelLijst | null }, ik: Ik, b: BelMailInvoer, vast: BelBedrijf | null): Promise<{ id: string | null; verstuurd_op: string; al_verstuurd: boolean }> {
  const sleutel = String(b.verzend_sleutel ?? '')
  if (!UUID.test(sleutel)) throw new BelFout('Ververs het venster en probeer opnieuw.', 400)
  const aan = String(b.aan ?? '').trim().toLowerCase()
  if (!isEmail(aan) || /[,;\s]/.test(aan)) throw new BelFout('Eén geldig e-mailadres, aub.', 400)
  const onderwerp = String(b.onderwerp ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
  if (!onderwerp) throw new BelFout('Het onderwerp is leeg.', 400)
  const tekst = String(b.tekst ?? '').trim().slice(0, 8000)
  if (!tekst) throw new BelFout('De mail is leeg.', 400)
  const merk = isBelBedrijf(b.merk) ? b.merk : null
  if (!merk) throw new BelFout('Kies de huisstijl: NextGenMedia of NextGenSolutions.', 400)
  if (vast && merk !== vast) throw new BelFout('Je mailt enkel in naam van je eigen bedrijf.', 403)
  const knop = String(b.knop ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const knop2 = String(b.knop2 ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  const soort = ['terugbellen', 'afspraak', 'voorstellen'].includes(String(b.soort)) ? String(b.soort) as BelMailSoort : null

  // Al verstuurd met deze sleutel? Dan niets opnieuw.
  const al = rijOfFout(await admin.from('bel_afspraak_links').select('id, email_id, verstuurd_op, lead_id').eq('verzend_sleutel', sleutel).maybeSingle())
  const bestaand = al as { id: string; email_id: string | null; verstuurd_op: string | null; lead_id: string } | null
  if (bestaand && bestaand.lead_id !== lead.id) throw new BelFout('Ververs het venster en probeer opnieuw.', 409)
  if (bestaand?.verstuurd_op) return { id: bestaand.email_id, verstuurd_op: bestaand.verstuurd_op, al_verstuurd: true }

  // Geen mailing: hoogstens zoveel per persoon per 24 uur.
  const dagTerug = new Date(Date.now() - 24 * 3600_000).toISOString()
  const teVeel = (n: number) => new BelFout(`Je stuurde de voorbije 24 uur al ${n} mails uit de bellijst. Meer per dag ziet er voor mailboxen uit als spam; morgen kan het weer.`, 429)
  const telFout = () => new BelFout('Nakijken hoeveel mails je al stuurde lukte even niet. Probeer het opnieuw.', 503)
  const { count, error: tel1 } = await admin.from('bel_afspraak_links').select('id', { count: 'exact', head: true }).eq('afzender_id', ik.userId).gte('verstuurd_op', dagTerug)
  if (tel1 || count === null) throw telFout()
  if (count >= BEL_MAIL_MAX_PER_DAG) throw teVeel(count)

  const agenda = await afspraakAgenda(admin, ik.email, merk)
  const token = tokenVoor(sleutel)
  let linkId = bestaand?.id ?? null
  // Wanneer deze poging de rij zelf maakte. Leeg = een andere poging met dezelfde sleutel maakte ze.
  let gemaaktOp: string | null = null
  if (!linkId) {
    const ins = await admin.from('bel_afspraak_links').insert({
      token_hash: hashToken(token), verzend_sleutel: sleutel, lead_id: lead.id, bedrijf: merk, agenda_id: agenda?.id ?? null,
      afzender_id: ik.userId, afzender_naam: ik.naam, afzender_email: ik.email, ontvanger_email: aan, ontvanger_naam: lead.contactpersoon,
      soort, onderwerp, verloopt_op: new Date(Date.now() + LINK_GELDIG_DAGEN * 86400_000).toISOString(),
    }).select('id, created_at').single()
    if (ins.error) {
      const { data: weer } = await admin.from('bel_afspraak_links').select('id, verstuurd_op, email_id').eq('verzend_sleutel', sleutel).maybeSingle()
      const w = weer as { id: string; verstuurd_op: string | null; email_id: string | null } | null
      if (!w) throw new Error(ins.error.message)
      if (w.verstuurd_op) return { id: w.email_id, verstuurd_op: w.verstuurd_op, al_verstuurd: true }
      linkId = w.id
    } else {
      const nieuw = ins.data as { id: string; created_at: string }
      linkId = String(nieuw.id)
      gemaaktOp = nieuw.created_at
    }
  }
  /** Enkel wie de rij maakte haalt ze weer weg, en enkel als intussen geen andere poging ermee verdergaat. */
  const weg = async () => { if (gemaaktOp) await admin.from('bel_afspraak_links').delete().eq('id', linkId).eq('created_at', gemaaktOp).is('verstuurd_op', null) }
  if (!gemaaktOp) {
    // Verdergaan met een bestaande rij: die telt vanaf nu mee, en wie ze maakte haalt ze niet meer weg.
    const { data: over, error } = await admin.from('bel_afspraak_links').update({ created_at: new Date().toISOString() }).eq('id', linkId).is('verstuurd_op', null).select('id')
    if (error || !(over ?? []).length) throw new BelFout('Deze mail werd net al verwerkt. Probeer het opnieuw: er vertrekt nooit een tweede.', 409)
  }
  // Nog eens tellen met deze erbij, vlak vóór het versturen: bij een salvo zagen ze anders allemaal nog de oude stand.
  const { count: samen, error: tel2 } = await admin.from('bel_afspraak_links').select('id', { count: 'exact', head: true }).eq('afzender_id', ik.userId).gte('created_at', dagTerug)
  if (tel2 || samen === null || samen > BEL_MAIL_MAX_PER_DAG) {
    await weg()
    throw tel2 || samen === null ? telFout() : teVeel(samen - 1)
  }

  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  // Zonder agenda kan niemand een moment kiezen: dan enkel de website als knop.
  const opties = {
    bodyText: tekst, merk,
    ctaText: agenda && knop ? knop : (knop2 || null), ctaLink: agenda && knop ? afspraakUrl(token) : (knop2 ? BEL_MAIL_WEBSITE[merk] : null),
    cta2Text: agenda && knop ? knop2 || null : null, cta2Link: agenda && knop && knop2 ? BEL_MAIL_WEBSITE[merk] : null,
    handtekening: handtekeningVoor(ik.email, merk),
  }
  const html = buildEmailHtml(opties)
  const text = buildEmailText(opties)
  const afz = belMailAfzender({ naam: ik.naam, email: ik.email })
  const mail = { from: afz.from, replyTo: afz.replyTo, to: aan, subject: onderwerp, text, html, idempotencyKey: `belmail-${sleutel}` }
  const res = afz.terugval ? await sendEmailMetAfzenderTerugval(mail) : await sendEmail(mail)

  // In het E-mail Center, zonder de persoonlijke link (die staat enkel in de knop).
  let emailId: string | null = null
  try {
    const { data } = await admin.from('email_messages').insert({
      to_email: aan, subject: onderwerp, body: `${tekst}${agenda && knop ? `\n\n[Knop: ${knop}]` : ''}${knop2 ? `\n[Knop: ${knop2}, ${BEL_MAIL_WEBSITE[merk]}]` : ''}`,
      from_email: afz.from, kind: 'bellijst_mail', audience: 'client', trigger_type: 'manual', status: res.ok ? 'sent' : 'error',
      error: res.ok ? null : String(res.error ?? '').slice(0, 300), provider_id: res.id ?? null, related_id: lead.id,
      sent_by: ik.userId, sent_by_email: ik.email,
    }).select('id').single()
    emailId = (data as { id: string } | null)?.id ?? null
  } catch { /* logboek is een extra */ }

  if (!res.ok) {
    // Zeker niet vertrokken: de link weg (er hangt niets aan). Onzeker: laten staan, opnieuw = dezelfde mail.
    if (!res.onzeker) await weg()
    throw new BelFout(res.onzeker ? 'Onduidelijk of de mail vertrok. Probeer opnieuw: er vertrekt nooit een tweede.' : `De mail vertrok niet: ${String(res.error ?? 'onbekende fout').slice(0, 200)}`, 502)
  }
  const op = new Date().toISOString()
  // De mail is weg. Blijft dit leeg, dan telt hij niet mee en staat hij niet bij de lead: nog één keer proberen.
  const verstuurd = () => admin.from('bel_afspraak_links').update({ verstuurd_op: op, email_id: emailId, ontvanger_email: aan, onderwerp, bedrijf: merk, agenda_id: agenda?.id ?? null }).eq('id', linkId).select('id')
  let bewaard = await verstuurd()
  if (bewaard.error) bewaard = await verstuurd()
  if (bewaard.error || !(bewaard.data ?? []).length) console.error('[bellijst-mail] verstuurd maar niet bewaard:', bewaard.error?.message ?? 'de rij is weg')
  // Een notitie op de lead, zonder uitkomst: een mail telt niet als belletje.
  await admin.from('abm_notities').insert({ abm_id: lead.id, soort: 'mail', uitkomst: null, tekst: `Mail gestuurd naar ${aan}: ${onderwerp}`, door: ik.naam, door_id: ik.userId })
  return { id: emailId, verstuurd_op: op, al_verstuurd: false }
}

export type VerstuurdeMail = {
  id: string; op: string; door: string | null; aan: string; aan_naam: string | null
  onderwerp: string | null; bedrijf: BelBedrijf | null; tekst: string | null
}

/**
 * De mails die vanuit de bellijst naar een lead vertrokken (17 dec 2026), recentste eerst:
 * wanneer, door wie, naar welk adres, het onderwerp en de tekst zoals in het E-mail Center
 * (zonder de persoonlijke link). Enkel lezen.
 */
export async function mailsVan(admin: Admin, leadId: string): Promise<VerstuurdeMail[]> {
  const data = await lijstOfFout(admin.from('bel_afspraak_links')
    .select('id, verstuurd_op, afzender_naam, ontvanger_email, ontvanger_naam, onderwerp, bedrijf, email_id')
    .eq('lead_id', leadId).not('verstuurd_op', 'is', null).order('verstuurd_op', { ascending: false }).limit(20))
  const rijen = data as { id: string; verstuurd_op: string; afzender_naam: string | null; ontvanger_email: string; ontvanger_naam: string | null; onderwerp: string | null; bedrijf: string | null; email_id: string | null }[]
  const ids = rijen.map((r) => r.email_id).filter((x): x is string => !!x)
  const tekst = new Map<string, string>()
  if (ids.length) {
    const m = await lijstOfFout(admin.from('email_messages').select('id, body').in('id', ids))
    for (const r of m as { id: string; body: string | null }[]) if (r.body) tekst.set(r.id, r.body)
  }
  return rijen.map((r) => ({
    id: r.id, op: r.verstuurd_op, door: r.afzender_naam, aan: r.ontvanger_email, aan_naam: r.ontvanger_naam,
    onderwerp: r.onderwerp, bedrijf: isBelBedrijf(r.bedrijf) ? r.bedrijf : null, tekst: r.email_id ? tekst.get(r.email_id) ?? null : null,
  }))
}
