import 'server-only'
import { randomBytes, createHash } from 'crypto'
import { rateLimit } from '@/lib/rate-limit'
import { sendEmail, baseUrl, EMAIL_FROM } from '@/lib/email'
import { buildEmailHtml } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { haalBezetStrikt } from '@/lib/sales/google-calendar'
import { persoonVanKoppeling, agendaBezetVoor, wegVoor } from '@/lib/agenda/bezet-server'
import { zelfdePersoon } from '@/lib/meetings/kalender'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { getOrCreateSalesOrg, loadCalendar } from '@/lib/sales/service'
import {
  kandidaatSlots, vrijeSlots, clickupBezet, valideerBoeking, redenNietBoekbaar, bevestigingsMail, kbTitel, teamVoorKlant, linkInNaam, voorGenodigde,
  KB_DUUR_MIN, type Interval, type BoekingInvoer,
} from '@/lib/meetings/klantboeking'
import {
  stapGoogle, stapClickup, planHerinnering, bestaatGoogleAfspraak, annuleer, annuleerGoogle, bewaarMeeting, leesMeeting, veiligeFout, type MeetingRij,
} from '@/lib/meetings/server'
import { isEmail, type Persoon } from '@/lib/meetings/model'
import { vasteBlokkenVoor } from '@/lib/agenda/team-server'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { viaApp } from '@/lib/meetings/uitnodiging'
import { uitnodigingBijlage } from '@/lib/meetings/uitnodiging-server'

/**
 * Klantboeking — server. Klanten boeken zelf een gratis meeting: via de publieke
 * pagina /boeken (beheren met een persoonlijke link) of vanuit hun klantapp
 * (/portal/meetings, beheren met hun login). Eén motor voor beide. Hergebruikt alles wat er al is: de Google-koppeling en de
 * werkuren van de agenda (Appointment setting), wat in de Agenda van de app tijd
 * inneemt als bezet, en dezelfde meetingstappen (Google + Meet, herinnering) als intern.
 *
 * Bij twijfel boeken we niet: lukt één van de bezet-controles niet, dan krijgt
 * de klant geen tijdstippen te zien in plaats van een gok.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage?: { from: (b: string) => any } }

/** Voor de klant: kort en eerlijk, zonder technische details. */
export class BoekingFout extends Error {
  constructor(public publiek: string, public status = 400, public intern?: string) {
    super(publiek)
    this.name = 'BoekingFout'
  }
}

const NIET_BETROUWBAAR = 'Online boeken is even niet mogelijk: we kunnen de agenda nu niet betrouwbaar controleren. Probeer het later opnieuw of mail ons op info@nextgenmedia.be.'

// ── Instellingen ─────────────────────────────────────────────────────────────

export type KlantboekingInstellingen = { actief: boolean; agenda_id: string | null }

export async function leesKbInstellingen(admin: Admin): Promise<KlantboekingInstellingen> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'klantboeking').maybeSingle()
  // Niet te lezen is geen "staat aan met de standaardagenda".
  if (error) throw new BoekingFout(NIET_BETROUWBAAR, 503, error.message)
  const v = (data?.value ?? {}) as Partial<KlantboekingInstellingen>
  let agenda = typeof v.agenda_id === 'string' ? v.agenda_id : null
  if (!agenda) {
    // Standaard: de vaste agenda van het merk NextGenMedia (zelfde als het boekscherm).
    const { data: p, error: pFout } = await admin.from('sales_pipelines').select('default_calendar_id').eq('key', 'nextgenmedia').maybeSingle()
    if (pFout) throw new BoekingFout(NIET_BETROUWBAAR, 503, pFout.message)
    agenda = (p?.default_calendar_id as string | null) ?? null
  }
  return { actief: v.actief !== false, agenda_id: agenda }
}

export async function bewaarKbInstellingen(admin: Admin, w: KlantboekingInstellingen, door: string): Promise<void> {
  const { error } = await admin.from('app_settings').upsert({ key: 'klantboeking', value: w, updated_at: new Date().toISOString(), updated_by_email: door }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
}

// ── Vrije momenten ───────────────────────────────────────────────────────────

type Agenda = { id: string; name: string | null; status: string; active: boolean | null; account_email: string | null; clickup_assignee_id: number | null; signature_email?: string | null }

async function boekbareAgenda(admin: Admin, teamlid?: Teamlid | null): Promise<Agenda> {
  const inst = await leesKbInstellingen(admin)
  if (!inst.actief) throw new BoekingFout('Online boeken staat momenteel uit. Mail ons gerust op info@nextgenmedia.be.', 503)
  // Een teamlid met een eigen agenda: vrije momenten en de afspraak in die agenda.
  const agendaId = teamlid?.meeting_agenda_id || inst.agenda_id
  if (!agendaId) throw new BoekingFout(NIET_BETROUWBAAR, 503, 'Geen agenda ingesteld voor klantboekingen')
  const { data } = await admin.from('sales_calendar_connections').select('id, name, status, active, account_email, clickup_assignee_id, signature_email').eq('id', agendaId).maybeSingle()
  const a = data as Agenda | null
  if (!a || a.active === false || a.status !== 'connected') throw new BoekingFout(NIET_BETROUWBAAR, 503, 'Agenda voor klantboekingen niet (meer) gekoppeld')
  return a
}

/**
 * Agenda's van dezelfde persoon (zelfdePersoon), ook inactieve: meetings die
 * nog in een oude agenda staan (bv. van vóór een overstap naar een eigen
 * Google-account) blijven zo bezet tellen.
 */
async function zusterIds(admin: Admin, a: Agenda): Promise<string[]> {
  const { data, error } = await admin.from('sales_calendar_connections').select('id, name, account_email, clickup_assignee_id')
  if (error) throw new BoekingFout(NIET_BETROUWBAAR, 503, error.message)
  const ids = ((data ?? []) as { id: string; name: string | null; account_email: string | null; clickup_assignee_id: number | null }[])
    .filter((o) => zelfdePersoon(a, o)).map((x) => x.id)
  return ids.includes(a.id) ? ids : [a.id, ...ids]
}

// ── Team: met wie boekt de klant? ────────────────────────────────────────────
//
// Wie bij Meeting boeken staat, zet je in Instellingen → Team in de klantapp
// (personeel.meeting_zichtbaar). Met een eigen agenda (meeting_agenda_id) komen
// de vrije momenten en de afspraak uit die agenda; zonder uit de standaardagenda,
// en dan blokkeren ook de ClickUp-meetings van dat teamlid. De ClickUp-taak gaat
// altijd naar het gekozen teamlid.

export type Teamlid = { id: string; voornaam: string; achternaam: string | null; clickup_user_id: number | null; meeting_agenda_id: string | null }
export type TeamKeuze = { id: string; naam: string; voornaam: string; rol: string | null; foto_url: string | null; bedrijven: string[] }
const PERSONEEL_FOTOS = 'personeel'

async function leesTeamlid(admin: Admin, id: unknown): Promise<Teamlid | null> {
  if (!id) return null
  if (!UUID.test(String(id))) throw new BoekingFout('Kies een teamlid uit de lijst.')
  const { data, error } = await admin.from('personeel').select('id, voornaam, achternaam, clickup_user_id, meeting_agenda_id, actief, meeting_zichtbaar').eq('id', String(id)).maybeSingle()
  if (error) throw new BoekingFout(NIET_BETROUWBAAR, 503, error.message)
  const t = data as (Teamlid & { actief: boolean; meeting_zichtbaar: boolean }) | null
  if (!t || !t.actief || !t.meeting_zichtbaar) throw new BoekingFout('Dit teamlid kan je nu niet kiezen. Kies iemand anders.', 409)
  return { id: t.id, voornaam: t.voornaam, achternaam: t.achternaam, clickup_user_id: t.clickup_user_id ? Number(t.clickup_user_id) : null, meeting_agenda_id: t.meeting_agenda_id }
}

/** Bij welke bedrijven is deze klant klant (uit projecten, contracten en offertes)? */
export async function klantBedrijvenVan(admin: Admin, clientId: string): Promise<string[]> {
  const rijen = await Promise.all((['opdrachten', 'contracts', 'offertes'] as const).map((t) =>
    admin.from(t).select('bedrijf').eq('client_id', clientId).in('bedrijf', ['nextgenmedia', 'nextgensolutions']).limit(200)))
  stopBijLeesfout(...rijen)
  return [...new Set(rijen.flatMap((r) => ((r.data ?? []) as { bedrijf: string }[]).map((x) => x.bedrijf)))]
}

/**
 * Mag deze klant dit teamlid kiezen? Zelfde regel als de lijst (`meetingTeam`): die verbergt enkel,
 * dit weigert ook. Staat niemand op één bedrijf, dan is er niets na te kijken.
 */
export async function controleerTeamlidKeuze(admin: Admin, clientId: string, id: unknown): Promise<void> {
  if (!id) return
  const { data, error } = await admin.from('personeel').select('id, klantapp_bedrijven').eq('actief', true).eq('meeting_zichtbaar', true)
  if (error) throw new BoekingFout('Boeken lukt nu niet. Probeer het later opnieuw.', 503, error.message)
  const team = ((data ?? []) as { id: string; klantapp_bedrijven: string[] | null }[]).map((t) => ({ id: t.id, bedrijven: t.klantapp_bedrijven ?? [] }))
  if (!team.some((t) => t.bedrijven.length)) return
  const mag = teamVoorKlant(team, await klantBedrijvenVan(admin, clientId))
  if (!mag.some((t) => t.id === String(id))) throw new BoekingFout('Dit teamlid kan je nu niet kiezen. Kies iemand anders.', 409)
}

/**
 * De teamleden waarmee een klant een meeting kan boeken, met een grote foto. Met een klant:
 * is die maar bij één bedrijf klant, dan enkel wie daarbij hoort (personeel.klantapp_bedrijven, leeg = beide).
 */
export async function meetingTeam(admin: Admin, clientId?: string | null): Promise<TeamKeuze[]> {
  const kol = 'id, voornaam, achternaam, functie, expert_rollen, profielfoto_pad, klantapp_volgorde'
  let { data, error } = await admin.from('personeel').select(`${kol}, klantapp_bedrijven`).eq('actief', true).eq('meeting_zichtbaar', true)
  if (error) ({ data } = await admin.from('personeel').select(kol).eq('actief', true).eq('meeting_zichtbaar', true)) // vóór de migratie
  let lijst = ((data ?? []) as { id: string; voornaam: string; achternaam: string | null; functie: string | null; expert_rollen: string[] | null; profielfoto_pad: string | null; klantapp_volgorde: number | null; klantapp_bedrijven?: string[] | null }[])
    .map((t) => ({ ...t, bedrijven: t.klantapp_bedrijven ?? [] }))
    .sort((a, b) => (a.klantapp_volgorde ?? 99) - (b.klantapp_volgorde ?? 99) || a.voornaam.localeCompare(b.voornaam, 'nl'))
  if (clientId) lijst = teamVoorKlant(lijst, await klantBedrijvenVan(admin, clientId))
  const paden = lijst.map((t) => t.profielfoto_pad).filter((x): x is string => !!x)
  const urls = new Map<string, string>()
  if (paden.length && admin.storage) {
    const { data: s } = await admin.storage.from(PERSONEEL_FOTOS).createSignedUrls(paden, 3600)
    for (const r of (s ?? []) as { path: string | null; signedUrl: string | null }[]) if (r.path && r.signedUrl) urls.set(r.path, r.signedUrl)
  }
  return lijst.map((t) => ({
    id: t.id, voornaam: t.voornaam, naam: [t.voornaam, t.achternaam].filter(Boolean).join(' '),
    rol: (t.expert_rollen ?? [])[0] ?? t.functie ?? null,
    foto_url: t.profielfoto_pad ? urls.get(t.profielfoto_pad) ?? null : null,
    bedrijven: t.bedrijven,
  }))
}

export type Beschikbaarheid = { agendaId: string; slots: string[] }

const cache = new Map<string, { tot: number; waarde: Beschikbaarheid }>()
const CACHE_MS = 60_000

/**
 * Vrije momenten voor klanten in [van, tot). Alle bronnen moeten lukken:
 * werkuren + verkoopafspraken (loadCalendar), Google vrij/bezet (strikt),
 * wat in de agenda van de app staat, shoots en verlof van de eigenaar (en het gekozen teamlid), en de meetings uit de app.
 */
export async function berekenVrijeSlots(admin: Admin, opts: { nu?: Date; van?: number; tot?: number; vers?: boolean; negeerMeetingId?: string; teamlidId?: string | null } = {}): Promise<Beschikbaarheid> {
  const nu = opts.nu ?? new Date()
  const teamlid = await leesTeamlid(admin, opts.teamlidId)
  const agenda = await boekbareAgenda(admin, teamlid)
  const alle = kandidaatSlots(nu)
  const kandidaten = alle.filter((s) => (opts.van === undefined || new Date(s).getTime() >= opts.van) && (opts.tot === undefined || new Date(s).getTime() < opts.tot))
  if (!kandidaten.length) return { agendaId: agenda.id, slots: [] }
  const sleutel = `${agenda.id}|${teamlid?.id ?? ''}|${kandidaten[0]}|${kandidaten[kandidaten.length - 1]}|${opts.negeerMeetingId ?? ''}`
  const hit = cache.get(sleutel)
  if (!opts.vers && hit && hit.tot > Date.now()) return hit.waarde

  const van = new Date(kandidaten[0]).getTime() - 3600_000
  const tot = new Date(kandidaten[kandidaten.length - 1]).getTime() + KB_DUUR_MIN * 60000 + 3600_000

  let werkuren: Interval[]
  let google: Interval[]
  let clickup: Interval[]
  let weg: Interval[]
  try {
    const org = await getOrCreateSalesOrg()
    // Wat in de Agenda van de app tijd inneemt, van de agenda-eigenaar én van het gekozen teamlid.
    const [eigenaar, lid] = await Promise.all([
      persoonVanKoppeling(admin, agenda),
      teamlid ? persoonVanKoppeling(admin, { clickup_assignee_id: teamlid.clickup_user_id, name: teamlid.voornaam }) : Promise.resolve(null),
    ])
    const personen = [...new Set([eigenaar, lid].filter(Boolean) as string[])]
    const [cal, g, taken, w] = await Promise.all([
      loadCalendar(org.id, van, tot, agenda.id),
      haalBezetStrikt(agenda.id, van, tot),
      Promise.all(personen.map((p) => agendaBezetVoor(admin, p, van - 86400_000, tot + 86400_000))).then((l) => l.flat()),
      Promise.all(personen.map((p) => wegVoor(admin, p, p === eigenaar ? agenda.signature_email : null, van, tot))).then((l) => l.flat()),
    ])
    if (!cal || cal.ownerId !== agenda.id) throw new Error('Werkuren van de agenda niet gelezen')
    werkuren = cal.segments
    google = g
    weg = w
    const eigenTaak = opts.negeerMeetingId ? (await leesMeeting(admin, opts.negeerMeetingId))?.clickup_task_id ?? null : null
    clickup = clickupBezet(taken.filter((t) => t.id !== eigenTaak))
  } catch (e) {
    if (e instanceof BoekingFout) throw e
    throw new BoekingFout(NIET_BETROUWBAAR, 503, veiligeFout(e))
  }

  // Meetings uit de app (ook die nog niet in Google staan) op dezelfde persoon.
  const zusters = await zusterIds(admin, agenda)
  const { data: mt, error: mtErr } = await admin.from('klant_meetings').select('id, starts_at, ends_at')
    .in('agenda_id', zusters).eq('status', 'ingepland')
    .lt('starts_at', new Date(tot).toISOString()).gt('ends_at', new Date(van).toISOString())
  if (mtErr) throw new BoekingFout(NIET_BETROUWBAAR, 503, mtErr.message)
  const meetings = ((mt ?? []) as { id: string; starts_at: string; ends_at: string }[])
    .filter((m) => m.id !== opts.negeerMeetingId)
    .map((m) => ({ start: new Date(m.starts_at).getTime(), end: new Date(m.ends_at).getTime() }))
  // Het eigen event van een te verplaatsen meeting telt niet als bezet.
  let eigen: Interval | null = null
  if (opts.negeerMeetingId) {
    const m = await leesMeeting(admin, opts.negeerMeetingId)
    if (m) eigen = { start: new Date(m.starts_at).getTime(), end: new Date(m.ends_at).getTime() }
  }
  const zonderEigen = (l: Interval[]) => (eigen ? l.filter((b) => !(b.start === eigen!.start && b.end === eigen!.end)) : l)

  // Vaste blokken uit de teamagenda (Sales, Focuswerk …) van de agenda-eigenaar en het gekozen teamlid: nooit boekbaar.
  const blokken = (await Promise.all([{ id: agenda.clickup_assignee_id, naam: agenda.name }, ...(teamlid ? [{ id: teamlid.clickup_user_id, naam: teamlid.voornaam }] : [])]
    .map((p) => vasteBlokkenVoor(admin, p.id, van, tot, p.naam, { streng: true })))
    .catch((e) => { throw new BoekingFout(NIET_BETROUWBAAR, 503, veiligeFout(e)) })).flat().map((b) => ({ start: b.start, end: b.end }))
  const slots = vrijeSlots(kandidaten, { werkuren, bezet: [...zonderEigen(google), ...clickup, ...weg, ...meetings, ...blokken] })
  const waarde = { agendaId: agenda.id, slots }
  cache.set(sleutel, { tot: Date.now() + CACHE_MS, waarde })
  return waarde
}

/** Is precies dit moment nu (vers berekend) nog vrij? */
async function nogVrij(admin: Admin, startsAt: string, negeerMeetingId?: string, teamlidId?: string | null): Promise<Beschikbaarheid & { vrij: boolean }> {
  const t = new Date(startsAt).getTime()
  const b = await berekenVrijeSlots(admin, { van: t - 60_000, tot: t + 60_000, vers: true, negeerMeetingId, teamlidId })
  return { ...b, vrij: b.slots.includes(new Date(startsAt).toISOString()) }
}

/**
 * Nacontrole na het reserveren: overlapt er intussen iets op dezelfde persoon? De strikte controle ging
 * net vooraf. Hapert een lezing hier, dan gaan we verder: de rij is al bewaard en mag niet half blijven staan.
 */
async function botstNaReservering(admin: Admin, m: MeetingRij, agenda: Agenda): Promise<boolean> {
  const zusters = await zusterIds(admin, agenda).catch(() => [agenda.id])
  const [{ data: mt }, { data: ap }] = await Promise.all([
    admin.from('klant_meetings').select('id').in('agenda_id', zusters).eq('status', 'ingepland').neq('id', m.id)
      .lt('starts_at', m.ends_at).gt('ends_at', m.starts_at).limit(1),
    admin.from('sales_appointments').select('id').in('calendar_id', zusters).neq('status', 'cancelled')
      .lt('starts_at', m.ends_at).gt('ends_at', m.starts_at).limit(1),
  ])
  return ((mt ?? []).length + (ap ?? []).length) > 0
}

// ── Beheerlink ───────────────────────────────────────────────────────────────

export const nieuwBeheerToken = (): string => randomBytes(32).toString('base64url')
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex')
export const isTokenVorm = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(t)
export const beheerUrl = (token: string): string => `${baseUrl()}/boeken/beheer#t=${token}`

/** Hoe beheert de klant deze boeking: met een persoonlijke link, of in de klantapp. */
export type Beheer = { soort: 'link'; token: string } | { soort: 'klantapp' }
export const klantappUrl = (): string => `${baseUrl()}/portal/meetings`
/** Geboekt vanuit de klantapp? Dan hangt ze aan een klant en is er geen beheerlink. */
export const viaKlantapp = (m: Pick<MeetingRij, 'client_id' | 'beheer_token_hash'>): boolean => !!m.client_id && !m.beheer_token_hash

/**
 * Bevestiging (na boeken, verplaatsen of op vraag van ons) — status op de
 * meeting. Naar de hoofdcontactpersoon, extra deelnemers in kopie. De
 * idempotentiesleutel hangt aan meeting + startuur + de vorige bevestiging: een
 * herhaling (dubbele klik, time-out) verstuurt niets opnieuw, terug naar een
 * eerder uur wel. `opnieuw` = bewust nog eens.
 */
export async function stuurBevestiging(admin: Admin, m: MeetingRij, beheer: Beheer, verplaatst = false, opnieuw = false): Promise<MeetingRij> {
  const [ontvanger, ...kopie] = m.klant_ontvangers
  if (!ontvanger) return bewaarMeeting(admin, m.id, { bevestiging_status: 'mislukt', bevestiging_fout: 'Geen e-mailadres.' })
  const url = beheer.soort === 'link' ? beheerUrl(beheer.token) : klantappUrl()
  // Uitnodiging via de app: het agendabestand (organisator = het eigen nextgenmedia.be-adres) zit in deze bevestiging.
  const bijlage = viaApp(m) ? await uitnodigingBijlage(admin, m) : null
  const aan = voorGenodigde(m)
  const mail = bevestigingsMail({
    naam: aan.klant_ontvangers[0].naam || aan.klant_naam, startsAt: m.starts_at, meetUrl: m.meet_url, beheerUrl: url, verplaatst,
    // Publieke pagina: wat iemand daar intikt, sturen we niet door naar een adres dat van een ander kan zijn.
    onderwerp: beheer.soort === 'klantapp' ? m.boeker_reden ?? null : null, organisator: { naam: m.organisator_naam, email: m.organisator_email },
    viaKlantapp: beheer.soort === 'klantapp', metAgendabestand: !!bijlage,
  })
  await laadMerkGegevens() // contactadres, website en voettekst uit Instellingen → Bedrijven
  // Met de handtekening van de organisator (zelfde huisstijl als altijd: NextGenMedia).
  const html = buildEmailHtml({ bodyText: mail.tekst, ctaText: mail.ctaTekst, ctaLink: mail.ctaLink, handtekening: handtekeningVoor(m.organisator_email, 'nextgenmedia') })
  const merk = beheer.soort === 'link' ? hashToken(beheer.token).slice(0, 12) : 'klantapp'
  const sleutel = `kb-${m.id}-${merk}-${new Date(m.starts_at).getTime()}${m.bevestiging_op ? `-${Date.parse(m.bevestiging_op).toString(36)}` : ''}${opnieuw ? `-r${Date.now()}` : ''}`
  const res = await sendEmail({
    to: ontvanger.email, cc: kopie.map((p) => p.email).filter((e) => e && e !== ontvanger.email),
    subject: mail.onderwerp, text: mail.tekst, html, replyTo: m.organisator_email || null, idempotencyKey: sleutel,
    ...(bijlage ? { attachments: [bijlage] } : {}),
  })
  try {
    await admin.from('email_messages').insert({
      to_email: ontvanger.email, subject: mail.onderwerp, body: mail.tekst.replace(/#t=[A-Za-z0-9_-]+/g, '#t=…'), from_email: EMAIL_FROM,
      kind: 'klantboeking_bevestiging', audience: 'client', trigger_type: 'auto', status: res.ok ? 'sent' : 'error',
      error: res.ok ? null : veiligeFout(res.error), provider_id: res.id ?? null, related_id: m.id,
      ...(m.client_id ? { to_client_id: m.client_id } : {}),
    })
  } catch { /* logboek is een extra */ }
  return bewaarMeeting(admin, m.id, res.ok
    ? { bevestiging_status: 'verzonden', bevestiging_op: new Date().toISOString(), bevestiging_fout: null, ...(m.uitnodiging_fout ? { uitnodiging_fout: null } : {}) }
    : { bevestiging_status: 'mislukt', bevestiging_fout: veiligeFout(res.error) })
}

/**
 * Intern: bevestiging opnieuw sturen. Via de link: een nieuwe link (we bewaren
 * enkel de hash), de oude werkt dan niet meer. Via de klantapp: dezelfde
 * verwijzing naar de klantapp.
 */
export async function bevestigingOpnieuw(admin: Admin, m: MeetingRij): Promise<MeetingRij> {
  if (viaKlantapp(m)) return stuurBevestiging(admin, m, { soort: 'klantapp' }, false, true)
  const token = nieuwBeheerToken()
  const bij = await bewaarMeeting(admin, m.id, { beheer_token_hash: hashToken(token) })
  return stuurBevestiging(admin, bij, { soort: 'link', token })
}

// ── Boeken ───────────────────────────────────────────────────────────────────

export type BoekResultaat = {
  id: string; startsAt: string; endsAt: string; meetUrl: string | null; beheerUrl: string | null
  bevestigingVerstuurd: boolean; herhaald?: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Een klant boekt. Volgorde: regels → nog vrij? → reserveren (unieke index)
 * → nacontrole → Google + Meet (anders niet geboekt) → ClickUp → herinnering
 * → bevestiging. Een herhaling met dezelfde aanvraagsleutel boekt niets opnieuw.
 */
export type Klantapp = {
  clientId: string
  /** Bedrijfsnaam uit het klantdossier (niet wat de klant intikt). */
  bedrijf: string
  /** Wie boekte (voor het logboek). */
  doorEmail: string | null
  /** Collega's die mee uitgenodigd worden. */
  extraDeelnemers?: unknown
  /** Met wie (Instellingen → Team in de klantapp); leeg = maakt niet uit. */
  teamlidId?: unknown
}

/** Extra deelnemers uit de klantapp: geldige, unieke e-mailadressen, hoogstens vijf. */
export function schoonDeelnemers(invoer: unknown, hoofd: string): Persoon[] {
  if (!Array.isArray(invoer)) return []
  const gezien = new Set([hoofd.toLowerCase()])
  const uit: Persoon[] = []
  for (const r of invoer.slice(0, 10)) {
    const email = String((r as { email?: unknown })?.email ?? '').trim().toLowerCase()
    const naam = String((r as { naam?: unknown })?.naam ?? '').trim().slice(0, 120)
    if (!isEmail(email) || gezien.has(email)) continue
    gezien.add(email)
    uit.push({ naam: naam || null, email })
    if (uit.length >= 5) break
  }
  return uit
}

/** Zolang kan de eerste aanvraag nog bezig zijn (maxDuration van de routes is 60 seconden). */
const BOEKEN_BEZIG_MS = 90_000
const NIET_BEVESTIGD = 'Je boeking kon niet bevestigd worden. Probeer het later opnieuw of mail ons op info@nextgenmedia.be.'

/** Vraagt de klant met dezelfde aanvraag iets anders dan wat we bewaarden: moment, wie de mail krijgt of met wie? */
function andereKeuze(m: MeetingRij, invoer: BoekingInvoer, klantapp?: Klantapp): boolean {
  const email = String(invoer.email ?? '').trim().toLowerCase()
  const adressen = [email, ...(klantapp ? schoonDeelnemers(klantapp.extraDeelnemers, email).map((p) => p.email) : [])]
  return Date.parse(String(invoer.start ?? '')) !== Date.parse(m.starts_at)
    || adressen.join() !== m.klant_ontvangers.map((p) => p.email).join()
    || (!!klantapp && String(klantapp.teamlidId || '') !== (m.teamlid_id ?? ''))
}

/**
 * Dezelfde aanvraag nog eens. Staat ze vast, dan geven we ze terug. Bleef ze hangen bij Google
 * (onduidelijke afloop), dan werken we ze nu af: nooit "geboekt" zonder afspraak. Een tweede
 * afspraak kan niet, Google kent de vaste event-id. Koos de klant intussen een ander moment, adres of
 * teamlid, dan gaat de hangende aanvraag stil weg en boekt hij opnieuw (409 = het scherm begint opnieuw).
 */
async function herhaalBoeking(admin: Admin, m: MeetingRij, invoer: BoekingInvoer, klantapp?: Klantapp): Promise<BoekResultaat> {
  const eigen = m.bron === 'klantboeking' && (klantapp ? m.client_id === klantapp.clientId : !viaKlantapp(m))
  if (!eigen) throw new BoekingFout('Ververs de pagina en probeer opnieuw.', 409)
  if (m.status !== 'ingepland') throw new BoekingFout('Deze meeting is geannuleerd. Kies een nieuw moment.', 409)
  const klaar = (x: MeetingRij, url: string | null = null): BoekResultaat =>
    ({ id: x.id, startsAt: x.starts_at, endsAt: x.ends_at, meetUrl: x.meet_url, beheerUrl: url, bevestigingVerstuurd: x.bevestiging_status === 'verzonden', herhaald: true })
  if (m.google_status === 'ok') return klaar(m)
  if (m.google_status === 'wacht' && Date.now() - Date.parse(m.created_at) < BOEKEN_BEZIG_MS) {
    throw new BoekingFout('We verwerken je boeking nog. Wacht even en probeer dan opnieuw.', 503)
  }
  if (andereKeuze(m, invoer, klantapp)) {
    // Google nog altijd onbereikbaar: dan weten we niet of er een afspraak staat om weg te halen.
    if (await bestaatGoogleAfspraak(admin, m) === 'onbekend') throw new BoekingFout(NIET_BEVESTIGD, 503)
    await annuleer(admin, m, 'klant (koos opnieuw)', false)
    throw new BoekingFout('Je vorige poging lukte niet. Kies je moment nog eens.', 409)
  }
  m = await stapGoogle(admin, m)
  if (m.google_status !== 'ok') throw new BoekingFout(NIET_BEVESTIGD, 503, m.google_fout ?? undefined)
  m = await stapClickup(admin, m)
  try { await planHerinnering(admin, m) } catch (e) { console.error('[klantboeking:herinnering]', e) }
  if (m.bevestiging_status === 'verzonden') return klaar(m)
  if (klantapp) return klaar(await stuurBevestiging(admin, m, { soort: 'klantapp' }))
  // We bewaren enkel de hash van de beheerlink: voor de mail is er een nieuwe nodig.
  const token = nieuwBeheerToken()
  m = await bewaarMeeting(admin, m.id, { beheer_token_hash: hashToken(token) })
  return klaar(await stuurBevestiging(admin, m, { soort: 'link', token }), beheerUrl(token))
}

/** Een reservering die niet doorgaat weer weghalen. Eén keer opnieuw: blijft ze staan, dan houdt ze dat tijdstip bezet. */
async function haalReserveringWeg(admin: Admin, id: string): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const { error } = await admin.from('klant_meetings').delete().eq('id', id)
    if (!error) return
    console.error('[klantboeking] reservering weghalen mislukt', id, error.message)
  }
}

export async function boekKlantmeeting(admin: Admin, invoer: BoekingInvoer & { aanvraag_sleutel?: unknown }, nu: Date = new Date(), klantapp?: Klantapp): Promise<BoekResultaat> {
  const sleutel = String(invoer.aanvraag_sleutel ?? '')
  if (!UUID.test(sleutel)) throw new BoekingFout('Ververs de pagina en probeer opnieuw.')
  const { data: al, error: alFout } = await admin.from('klant_meetings').select('*').eq('aanvraag_sleutel', sleutel).maybeSingle()
  // Staat deze boeking er misschien al, dan is haar eigen moment "niet meer vrij" en boekt de klant een tweede.
  if (alFout) throw new BoekingFout(NIET_BETROUWBAAR, 503, alFout.message)
  if (al) return herhaalBoeking(admin, al as MeetingRij, invoer, klantapp)

  const v = valideerBoeking(invoer, nu)
  if (!v.ok) throw new BoekingFout(v.fout)
  const w = v.waarde
  if (!klantapp && linkInNaam(w.naam)) throw new BoekingFout('Vul je naam in, zonder link.')

  // Geen spam: hoogstens drie komende boekingen per e-mailadres (of per klant in de klantapp).
  const { data: eigen, error: eigenFout } = await admin.from('klant_meetings').select('id, klant_ontvangers, client_id').eq('bron', 'klantboeking').eq('status', 'ingepland').gt('starts_at', nu.toISOString())
  if (eigenFout) throw new BoekingFout(NIET_BETROUWBAAR, 503, eigenFout.message)
  const lopend = (eigen ?? []) as { klant_ontvangers: { email: string }[]; client_id: string | null }[]
  if (klantapp) {
    if (lopend.filter((x) => x.client_id === klantapp.clientId).length >= 3) {
      throw new BoekingFout('Jullie hebben al drie meetings gepland. Verplaats of annuleer er eerst één hieronder bij Mijn meetings.', 429)
    }
  } else if (lopend.filter((x) => x.klant_ontvangers?.some((p) => p.email === w.email)).length >= 3) {
    throw new BoekingFout('Je hebt al drie meetings gepland. Verplaats of annuleer er eerst één via de link in je bevestigingsmail.', 429)
  }
  const extra = klantapp ? schoonDeelnemers(klantapp.extraDeelnemers, w.email) : []
  const bedrijf = klantapp ? klantapp.bedrijf : w.bedrijf

  const teamlid = klantapp ? await leesTeamlid(admin, klantapp.teamlidId) : null
  const agenda = await boekbareAgenda(admin, teamlid)
  const vrij = await nogVrij(admin, w.startsAt, undefined, teamlid?.id)
  if (!vrij.vrij) throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)

  // Publieke pagina: de bevestiging gaat naar een adres dat we niet kennen. Ook geannuleerde boekingen
  // tellen hier mee (enkel een hash van het adres), en over iedereen heen kan de agenda niet volgeboekt raken.
  if (!klantapp) {
    const perAdres = await rateLimit(`kb:adres:${createHash('sha256').update(w.email).digest('hex').slice(0, 32)}`, { limit: 5, windowSec: 86400 })
    if (!perAdres.allowed) throw new BoekingFout('Met dit e-mailadres is vandaag al vaak geboekt. Mail ons gerust op info@nextgenmedia.be.', 429)
    const totaal = await rateLimit('kb:boeken:totaal', { limit: 40, windowSec: 86400 })
    if (!totaal.allowed) throw new BoekingFout('Online boeken is even niet mogelijk. Mail ons gerust op info@nextgenmedia.be.', 429, 'Daglimiet voor publieke boekingen bereikt')
  }

  // Via de link: een persoonlijke beheerlink. Via de klantapp: beheren met de login.
  const beheer: Beheer = klantapp ? { soort: 'klantapp' } : { soort: 'link', token: nieuwBeheerToken() }
  const { data: rij, error } = await admin.from('klant_meetings').insert({
    aanvraag_sleutel: sleutel, bron: 'klantboeking', client_id: klantapp?.clientId ?? null, klant_naam: bedrijf || w.naam,
    titel: kbTitel({ naam: w.naam, bedrijf }), beschrijving: w.reden, starts_at: w.startsAt, ends_at: w.endsAt, tijdzone: 'Europe/Brussels',
    agenda_id: agenda.id, organisator_naam: (agenda.name ?? '').split(/\s+[—-]\s+/)[0] || null, organisator_email: agenda.signature_email || null,
    // Extra collega's krijgen ook de uitnodiging en de herinnering.
    klant_ontvangers: [{ naam: w.naam, email: w.email }, ...extra], deelnemers: [], herinnering_aan: true,
    boeker_bedrijf: bedrijf, boeker_reden: w.reden, beheer_token_hash: beheer.soort === 'link' ? hashToken(beheer.token) : null,
    created_by_email: klantapp ? `klantapp${klantapp.doorEmail ? `:${klantapp.doorEmail}` : ''}` : 'klantboeking',
    // Gekozen teamlid: zijn of haar ClickUp-gebruiker krijgt de taak.
    ...(teamlid ? { teamlid_id: teamlid.id, clickup_toegewezen: teamlid.clickup_user_id } : {}),
  }).select('*').single()
  if (error) {
    if (/klant_meetings_klantslot|duplicate|unique|23505/i.test(error.message)) {
      const { data: dubbel, error: dubbelFout } = await admin.from('klant_meetings').select('*').eq('aanvraag_sleutel', sleutel).maybeSingle()
      // Misschien staat deze boeking er al: dan geen ander moment laten kiezen, maar opnieuw laten proberen.
      if (dubbelFout) throw new BoekingFout('Boeken lukt nu niet. Probeer het later opnieuw.', 503, dubbelFout.message)
      if (dubbel) return herhaalBoeking(admin, dubbel as MeetingRij, invoer, klantapp)
      throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)
    }
    throw new BoekingFout('Boeken lukt nu niet. Probeer het later opnieuw.', 500, error.message)
  }
  let m = rij as MeetingRij

  if (await botstNaReservering(admin, m, agenda)) {
    await haalReserveringWeg(admin, m.id)
    throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)
  }

  m = await stapGoogle(admin, m)
  if (m.google_status !== 'ok') {
    const staat = await bestaatGoogleAfspraak(admin, m)
    if (staat === 'ja') m = await stapGoogle(admin, m)
    if (m.google_status !== 'ok') {
      if (staat === 'nee') await haalReserveringWeg(admin, m.id)
      throw new BoekingFout(NIET_BEVESTIGD, 503, m.google_fout ?? undefined)
    }
  }
  m = await stapClickup(admin, m)
  try { await planHerinnering(admin, m) } catch (e) { console.error('[klantboeking:herinnering]', e) }
  m = await stuurBevestiging(admin, m, beheer)
  return { id: m.id, startsAt: m.starts_at, endsAt: m.ends_at, meetUrl: m.meet_url, beheerUrl: beheer.soort === 'link' ? beheerUrl(beheer.token) : null, bevestigingVerstuurd: m.bevestiging_status === 'verzonden' }
}

// ── Beheren via de link ──────────────────────────────────────────────────────

export async function meetingVoorToken(admin: Admin, token: unknown): Promise<MeetingRij | null> {
  if (!isTokenVorm(token)) return null
  return rijOfFout<MeetingRij | null>(await admin.from('klant_meetings').select('*').eq('beheer_token_hash', hashToken(token)).eq('bron', 'klantboeking').maybeSingle())
}

/** Wat de klant over de eigen boeking te zien krijgt — niets meer. */
export function publiekeWeergave(m: MeetingRij, nu: Date = new Date()) {
  const komend = new Date(m.starts_at).getTime() > nu.getTime()
  return {
    status: m.status, naam: m.klant_ontvangers[0]?.naam ?? null, titel: m.titel, startsAt: m.starts_at, endsAt: m.ends_at,
    tijdzone: m.tijdzone, meetUrl: m.status === 'ingepland' ? m.meet_url : null,
    magAnnuleren: m.status === 'ingepland' && komend, magVerplaatsen: m.status === 'ingepland' && komend,
  }
}

export async function annuleerViaLink(admin: Admin, m: MeetingRij, nu: Date = new Date(), door = 'klant (beheerlink)'): Promise<MeetingRij> {
  if (m.status !== 'ingepland') return m
  if (new Date(m.starts_at).getTime() <= nu.getTime()) throw new BoekingFout('Deze meeting is al begonnen of voorbij.')
  return annuleer(admin, m, door, true)
}

export async function verplaatsViaLink(admin: Admin, m: MeetingRij, token: string, nieuweStart: unknown, nu: Date = new Date()): Promise<MeetingRij> {
  return verplaatsKlantboeking(admin, m, { soort: 'link', token }, nieuweStart, nu)
}

const GEANNULEERD = 'Deze meeting is geannuleerd. Boek gerust een nieuwe.'

/**
 * Een klant verplaatst de eigen boeking (link of klantapp): dezelfde regels als
 * bij het boeken (72 uur, 11:00–17:00, vrij in ClickUp en Google), dezelfde
 * Google-afspraak en ClickUp-taak, herinnering mee, één "Verplaatst"-mail.
 */
export async function verplaatsKlantboeking(admin: Admin, m: MeetingRij, beheer: Beheer, nieuweStart: unknown, nu: Date = new Date()): Promise<MeetingRij> {
  if (m.status !== 'ingepland') throw new BoekingFout(GEANNULEERD)
  if (new Date(m.starts_at).getTime() <= nu.getTime()) throw new BoekingFout('Deze meeting is al begonnen of voorbij.')
  const start = String(nieuweStart ?? '')
  const reden = redenNietBoekbaar(start, nu)
  if (reden) throw new BoekingFout(reden)
  const startsAt = new Date(start).toISOString()
  if (startsAt === new Date(m.starts_at).toISOString()) return m
  // Een teamlid dat je intussen niet meer kan kiezen: verplaatsen mag nog. Niet te lezen: later opnieuw.
  const teamlid = m.teamlid_id ? await leesTeamlid(admin, m.teamlid_id).catch((e) => { if (e instanceof BoekingFout && e.status !== 503) return null; throw e }) : null
  const agenda = await boekbareAgenda(admin, teamlid)
  if (m.agenda_id !== agenda.id) throw new BoekingFout('Verplaatsen lukt niet via de link. Mail ons op info@nextgenmedia.be.', 409)
  const vrij = await nogVrij(admin, startsAt, m.id, teamlid?.id)
  if (!vrij.vrij) throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)
  const vorig = { starts_at: m.starts_at, ends_at: m.ends_at }
  // Enkel als ze nog ingepland is: tijdens de controle hierboven kan iemand ze geannuleerd hebben.
  const { data: verzet, error } = await admin.from('klant_meetings')
    .update({ starts_at: startsAt, ends_at: new Date(new Date(startsAt).getTime() + KB_DUUR_MIN * 60000).toISOString(), updated_at: new Date().toISOString() })
    .eq('id', m.id).eq('status', 'ingepland').select('*').maybeSingle()
  if (error) {
    if (/klant_meetings_klantslot|duplicate|unique|23505/i.test(error.message)) throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)
    throw new Error(error.message)
  }
  if (!verzet) throw new BoekingFout(GEANNULEERD)
  m = verzet as MeetingRij
  if (await botstNaReservering(admin, m, agenda)) {
    await bewaarMeeting(admin, m.id, vorig)
    throw new BoekingFout('Dit tijdstip is net niet meer beschikbaar. Kies een ander moment.', 409)
  }
  m = await stapGoogle(admin, m, { bijwerken: true })
  // Intussen geannuleerd? Dan kan de Google-stap de afspraak terug tot leven gewekt hebben: weer weg, en geen mail.
  const actueel = await leesMeeting(admin, m.id).catch(() => null) // de meeting is al verplaatst: een hapering hier mag dat niet meer tegenhouden
  if (actueel?.status === 'geannuleerd') {
    await annuleerGoogle(admin, { ...actueel, google_status: 'ok' }, false)
    throw new BoekingFout(GEANNULEERD)
  }
  if (m.google_status !== 'ok') {
    // Google niet bijgewerkt: terugzetten, de klant behoudt het oude moment.
    m = await bewaarMeeting(admin, m.id, vorig)
    m = await stapGoogle(admin, m, { bijwerken: true })
    throw new BoekingFout('Verplaatsen lukte niet. Je meeting blijft op het oorspronkelijke moment staan.', 503)
  }
  m = await stapClickup(admin, m)
  try { await planHerinnering(admin, m) } catch (e) { console.error('[klantboeking:herinnering]', e) }
  return stuurBevestiging(admin, m, beheer, true)
}

// ── Klantapp ─────────────────────────────────────────────────────────────────

/** De klantboekingen van één klant (enkel die uit de klantapp of aan deze klant gekoppeld). */
export async function klantappMeetings(admin: Admin, clientId: string, nu: Date = new Date()): Promise<MeetingRij[]> {
  const sinds = new Date(nu.getTime() - 30 * 86400000).toISOString()
  const { data, error } = await admin.from('klant_meetings').select('*')
    .eq('client_id', clientId).eq('bron', 'klantboeking').gt('starts_at', sinds)
    .order('starts_at', { ascending: true }).limit(50)
  if (error) throw new BoekingFout('Je meetings konden niet geladen worden. Probeer het zo meteen opnieuw.', 503, error.message)
  return (data ?? []) as MeetingRij[]
}

/** Eén boeking van deze klant, of null — nooit die van een andere klant. */
export async function klantappMeeting(admin: Admin, clientId: string, id: unknown): Promise<MeetingRij | null> {
  if (!UUID.test(String(id ?? ''))) return null
  return rijOfFout<MeetingRij | null>(await admin.from('klant_meetings').select('*').eq('id', String(id)).eq('client_id', clientId).eq('bron', 'klantboeking').maybeSingle())
}

/** Wat de klant in de klantapp over de eigen boeking ziet. Geen interne statussen of agenda-info. */
export function klantappWeergave(m: MeetingRij, nu: Date = new Date()) {
  const p = publiekeWeergave(m, nu)
  return {
    id: m.id, ...p,
    onderwerp: m.boeker_reden ?? null,
    deelnemers: m.klant_ontvangers.map((x) => ({ naam: x.naam ?? null, email: x.email })),
    organisator: m.organisator_naam ?? 'NextGenMedia',
    teamlid_id: m.teamlid_id ?? null,
  }
}
