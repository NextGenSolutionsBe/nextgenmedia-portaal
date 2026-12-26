import 'server-only'
import { createHash } from 'crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { kalenderData } from '@/lib/meetings/kalender-server'
import { persoonVanKoppeling } from '@/lib/agenda/bezet-server'
import { shootsInBereik } from '@/lib/agenda/server'
import { metReistijd } from '@/lib/agenda/reistijd-server'
import { GESCHAT_MIN, heeftRit, reisAdresVan, reisSleutel } from '@/lib/agenda/reistijd'
import { afwezigheidInBereik } from '@/lib/team/medewerkers-server'
import { lijstVoor, type LijstSoort } from '@/lib/agenda/app-taken-server'
import { veiligeFout } from '@/lib/meetings/server'
import { plusDagen, zoneNaarIso } from '@/lib/meetings/model'
import type { Item } from '@/lib/agenda/model'
import {
  aanvraagKandidaten, vrijeAanvraagMomenten, metRit, valideerAanvraag, momentKort, AANVRAAG_DUUR_MIN,
  type AanvraagInvoer, type Interval,
} from './mail'
import type { BelBedrijf } from './model'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

/**
 * Afspraak aanvragen (16 dec 2026). De prospect opent de persoonlijke link uit de mail
 * (/afspraak/<token>) en kiest een vrij moment tussen 9 en 5 op een werkdag, vanaf morgen.
 * Vrij = niets in de agenda van wie mailde: Google, de agenda van de app (met de rit ervoor en
 * erna bij alles op locatie), meetings, shoots, verlof, vaste blokken en andere aanvragen die nog
 * wachten. Strikt: lukt Google of de agenda niet, dan geen momenten maar een eerlijke melding.
 * Een aanvraag is nooit een afspraak: wij bevestigen in Bellijsten, en pas dan komt de meeting
 * met Google Meet (de uitnodiging van de app). Nooit een mail bij het aanvragen.
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>

export class AfspraakFout extends Error {
  constructor(public publiek: string, public status = 400, public intern?: string) { super(publiek); this.name = 'AfspraakFout' }
}

const NIET_NU = 'Online een moment kiezen lukt nu even niet. Probeer het straks opnieuw, of antwoord gewoon op de mail.'

export type LinkRij = {
  id: string; lead_id: string; bedrijf: BelBedrijf; agenda_id: string | null
  afzender_id: string | null; afzender_naam: string | null; afzender_email: string | null
  ontvanger_email: string; ontvanger_naam: string | null; verstuurd_op: string | null; verloopt_op: string
}

export const isTokenVorm = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(t)

export async function linkVoorToken(admin: Admin, token: unknown): Promise<LinkRij | null> {
  if (!isTokenVorm(token)) return null
  const l = rijOfFout(await admin.from('bel_afspraak_links')
    .select('id, lead_id, bedrijf, agenda_id, afzender_id, afzender_naam, afzender_email, ontvanger_email, ontvanger_naam, verstuurd_op, verloopt_op')
    .eq('token_hash', createHash('sha256').update(token).digest('hex')).maybeSingle()) as LinkRij | null
  // Een link uit een mail die nooit vertrok, werkt niet.
  return l && l.verstuurd_op ? l : null
}

export const isVerlopen = (l: Pick<LinkRij, 'verloopt_op'>, nu = new Date()): boolean => Date.parse(l.verloopt_op) <= nu.getTime()

type AanvraagRij = { id: string; status: 'aangevraagd' | 'bevestigd' | 'afgewezen'; starts_at: string; ends_at: string; naam: string; email: string; telefoon: string | null; bericht: string | null; meeting_id: string | null }

/** Wat de prospect over zijn eigen aanvraag ziet: het moment en de stand, nooit iets uit onze agenda. */
export async function publiekeStand(admin: Admin, l: LinkRij) {
  const { data, error } = await admin.from('bel_afspraak_aanvragen').select('id, status, starts_at, ends_at, naam, email, telefoon, bericht, meeting_id')
    .eq('link_id', l.id).order('created_at', { ascending: false }).limit(1)
  stopBijLeesfout({ error })
  const a = ((data ?? []) as AanvraagRij[])[0] ?? null
  let meeting: { starts_at: string; ends_at: string; meet_url: string | null } | null = null
  if (a?.status === 'bevestigd' && a.meeting_id) {
    const { data: m, error: mFout } = await admin.from('klant_meetings').select('starts_at, ends_at, meet_url, status').eq('id', a.meeting_id).maybeSingle()
    stopBijLeesfout({ error: mFout }) // anders lijkt een bevestigde afspraak geannuleerd
    const r = m as { starts_at: string; ends_at: string; meet_url: string | null; status: string } | null
    if (r && r.status === 'ingepland') meeting = { starts_at: r.starts_at, ends_at: r.ends_at, meet_url: r.meet_url }
  }
  const voornaam = (l.afzender_naam ?? '').trim().split(/\s+/)[0] || null
  return {
    merk: l.bedrijf, afzender: l.afzender_naam ?? null, voornaam, verlopen: isVerlopen(l), duur: AANVRAAG_DUUR_MIN,
    kanKiezen: !!l.agenda_id,
    ontvanger: { naam: l.ontvanger_naam ?? '', email: l.ontvanger_email },
    aanvraag: a ? {
      // Bevestigd maar de meeting staat er niet meer (geannuleerd): dan opnieuw kiezen.
      status: a.status === 'bevestigd' && !meeting && a.meeting_id ? 'afgewezen' as const : a.status,
      starts_at: meeting?.starts_at ?? a.starts_at, ends_at: meeting?.ends_at ?? a.ends_at, meet_url: meeting?.meet_url ?? null,
      naam: a.naam, email: a.email, telefoon: a.telefoon, bericht: a.bericht,
    } : null,
  }
}

const cache = new Map<string, { tot: number; slots: string[]; teBerekenen: string[] }>()
const CACHE_MS = 60_000

type Agenda = { id: string; sales_client_id: string; name: string | null; status: string; active: boolean | null; signature_email: string | null; clickup_assignee_id: string | number | null }

/**
 * Vrije momenten voor deze link in [van, tot) (standaard de hele horizon). `negeerLink` = de eigen
 * open aanvraag telt niet als bezet (een ander moment kiezen). `teBerekenen` = adressen zonder
 * gekende rijtijd (daar rekenden we nu een halfuur); de route laat ze op de achtergrond uitrekenen.
 */
export async function vrijeMomenten(admin: Admin, l: LinkRij, opts: { van?: number; tot?: number; vers?: boolean; nu?: Date } = {}): Promise<{ slots: string[]; teBerekenen: string[] }> {
  if (!l.agenda_id) throw new AfspraakFout(NIET_NU, 503, 'Geen agenda bij deze link')
  const nu = opts.nu ?? new Date()
  const kandidaten = aanvraagKandidaten(nu).filter((s) => (opts.van === undefined || Date.parse(s) >= opts.van) && (opts.tot === undefined || Date.parse(s) < opts.tot))
  if (!kandidaten.length) return { slots: [], teBerekenen: [] }
  const sleutel = `${l.agenda_id}|${l.id}|${kandidaten[0]}|${kandidaten[kandidaten.length - 1]}`
  const hit = cache.get(sleutel)
  if (!opts.vers && hit && hit.tot > Date.now()) return { slots: hit.slots, teBerekenen: hit.teBerekenen }

  const van = Date.parse(kandidaten[0]) - 3600_000
  const tot = Date.parse(kandidaten[kandidaten.length - 1]) + AANVRAAG_DUUR_MIN * 60000 + 3600_000
  const vanIso = new Date(van - 86400_000).toISOString(), totIso = new Date(tot + 86400_000).toISOString()

  const { data: ag } = await admin.from('sales_calendar_connections').select('id, sales_client_id, name, status, active, signature_email, clickup_assignee_id').eq('id', l.agenda_id).maybeSingle()
  const agenda = ag as Agenda | null
  if (!agenda || agenda.active === false || agenda.status !== 'connected') throw new AfspraakFout(NIET_NU, 503, 'Agenda niet (meer) gekoppeld')

  let bezet: Interval[] = []
  let teBerekenen: string[] = []
  try {
    const [d, persoon] = await Promise.all([
      kalenderData(admin, { agendaId: agenda.id, van, tot, vrij: false, verkoopDetails: false }),
      persoonVanKoppeling(admin, agenda),
    ])
    if (d.agendaId !== agenda.id) throw new Error('Agenda niet gevonden')
    // Strikt: ook als enkel de meetings of de vaste blokken niet te lezen waren, tonen we geen momenten.
    const fouten = [d.beschikbaarheid.ok ? null : d.beschikbaarheid.fout ?? 'niet betrouwbaar', d.bronnen.google.fout, d.bronnen.clickup.fout].filter(Boolean)
    if (fouten.length) throw new Error(fouten.join(' '))
    // Alles in de agenda (Google, agenda van de app, meetings, verkoopafspraken) en de vaste blokken.
    bezet = d.items.map((i) => ({ start: Date.parse(i.start), end: Date.parse(i.eind) }))
    for (const b of d.blokken ?? []) bezet.push({ start: Date.parse(b.start), end: Date.parse(b.eind) })

    // Ritten: meetings op locatie, items met een plaats in de agenda van de app, shoots.
    const ritten: Item[] = d.items.filter((i) => i.locatie).map((i) => ({ id: i.key, heel_dag: false, start_op: i.start, eind_op: i.eind, locatie: i.locatie ?? null, client_id: null } as unknown as Item))
    const email = String(agenda.signature_email ?? '').trim().toLowerCase()
    const [appItems, shoots, afwezig, open, besch, dagen] = await Promise.all([
      persoon ? appItemsMetPlaats(admin, persoon, vanIso, totIso) : Promise.resolve([] as Item[]),
      persoon ? shootsVan(admin, persoon, email, vanIso, totIso) : Promise.resolve([] as Item[]),
      persoon ? afwezigheidInBereik(admin, vanIso, totIso, { streng: true }).then((l2) => l2.filter((a) => a.personen.includes(persoon))) : Promise.resolve([]),
      admin.from('bel_afspraak_aanvragen').select('starts_at, ends_at, link_id').eq('agenda_id', agenda.id).eq('status', 'aangevraagd').lt('starts_at', totIso).gt('ends_at', vanIso),
      persoon ? admin.from('ag_beschikbaarheid').select('weekdag, van, tot').eq('persoon_id', persoon) : Promise.resolve({ data: [] }),
      admin.from('sales_availability_exceptions').select('date, closed, start_time, end_time, calendar_id').eq('sales_client_id', agenda.sales_client_id),
    ])
    stopBijLeesfout(open as { error?: { message: string } | null }, besch as { error?: { message: string } | null }, dagen)
    bezet.push(...dichteUren((dagen.data ?? []) as Uitzondering[], agenda.id))
    ritten.push(...appItems)
    for (const s of shoots) {
      if (s.heel_dag || !s.start_op) bezet.push({ start: Date.parse(s.eind_op ?? ''), end: Date.parse(s.eind_op ?? '') + 86400_000 })
      else { bezet.push({ start: Date.parse(s.start_op), end: Date.parse(s.eind_op ?? s.start_op) }); ritten.push(s) }
    }
    for (const a of afwezig) bezet.push({ start: Date.parse(a.start_op), end: Date.parse(a.eind_op) })
    // Een moment dat een andere prospect al aanvroeg (en nog wacht op ons), kan niet nog eens.
    for (const a of ((open as { data: { starts_at: string; ends_at: string; link_id: string }[] | null }).data ?? [])) {
      if (a.link_id !== l.id) bezet.push({ start: Date.parse(a.starts_at), end: Date.parse(a.ends_at) })
    }
    // Rijtijd ervoor en erna (vanaf Corda Campus). Nog nooit berekend = een halfuur, voor de zekerheid.
    const r = await metReistijd(admin, ritten.filter(heeftRit))
    const onbekend = new Set(r.teBerekenen.map((a) => reisSleutel(a)))
    teBerekenen = r.teBerekenen
    for (const i of r.items) {
      const adres = reisAdresVan(i)
      const heen = i.reistijd ?? (adres && onbekend.has(reisSleutel(adres)) ? GESCHAT_MIN : 0)
      const terug = i.reistijdTerug ?? heen
      if (!heen && !terug) continue
      bezet.push(metRit({ start: Date.parse(i.start_op!), end: Date.parse(i.eind_op ?? i.start_op!) }, heen, terug))
    }
    const slots = vrijeAanvraagMomenten(kandidaten, { bezet, beschikbaar: ((besch as { data: { weekdag: number; van: string; tot: string }[] | null }).data ?? []) })
    cache.set(sleutel, { tot: Date.now() + CACHE_MS, slots, teBerekenen })
    return { slots, teBerekenen }
  } catch (e) {
    if (e instanceof AfspraakFout) throw e
    throw new AfspraakFout(NIET_NU, 503, veiligeFout(e))
  }
}

type Uitzondering = { date: string; closed: boolean; start_time: string | null; end_time: string | null; calendar_id: string | null }
/** Een dag die in Calendar dicht staat (of andere uren heeft), is dat hier ook. Eigen dagen van deze agenda gaan voor op de algemene, zoals in Calendar: daarom altijd op alle dagen beslissen, niet enkel op die van het venster. */
function dichteUren(rijen: Uitzondering[], agendaId: string): Interval[] {
  const eigen = rijen.filter((r) => r.calendar_id === agendaId)
  return (eigen.length ? eigen : rijen.filter((r) => !r.calendar_id)).flatMap((r) => {
    const om = (uur: string, dagen = 0) => Date.parse(zoneNaarIso(plusDagen(r.date.slice(0, 10), dagen), uur.slice(0, 5)))
    const dag = { start: om('00:00'), end: om('00:00', 1) }
    if (r.closed || !r.start_time || !r.end_time) return [dag]
    return [{ start: dag.start, end: om(r.start_time) }, { start: om(r.end_time), end: dag.end }]
  })
}

/** Items in de agenda van de app met een plaats, voor deze persoon (de items zelf staan al bij bezet). */
async function appItemsMetPlaats(admin: Admin, persoon: string, vanIso: string, totIso: string): Promise<Item[]> {
  // Eén vraag met een join (nooit eerst alle toegewezen ids: hoogstens 1000 per antwoord).
  const { data, error } = await admin.from('ag_items').select('id, start_op, eind_op, locatie, client_id, ag_toegewezen!inner(persoon_id)')
    .eq('ag_toegewezen.persoon_id', persoon).is('verwijderd_op', null).eq('heel_dag', false).neq('status', 'klaar')
    .not('locatie', 'is', null).not('start_op', 'is', null).lt('start_op', totIso).gt('eind_op', vanIso).limit(1000)
  if (error) throw new Error(error.message)
  return ((data ?? []) as { id: string; start_op: string; eind_op: string | null; locatie: string; client_id: string | null }[])
    .map((r) => ({ id: r.id, heel_dag: false, start_op: r.start_op, eind_op: r.eind_op ?? r.start_op, locatie: r.locatie, client_id: r.client_id } as unknown as Item))
}

/** Shoots waar deze persoon bij is (op e-mail, of als maker zolang er niemand gekozen is). */
async function shootsVan(admin: Admin, persoon: string, email: string, vanIso: string, totIso: string): Promise<Item[]> {
  const { data: p, error } = await admin.from('ag_personen').select('user_id, email').eq('id', persoon).maybeSingle()
  stopBijLeesfout({ error })
  const rij = p as { user_id: string | null; email: string | null } | null
  const perEmail = new Map<string, string>()
  for (const e of [email, rij?.email].filter(Boolean) as string[]) perEmail.set(e.toLowerCase(), persoon)
  const perGebruiker = new Map<string, string>(rij?.user_id ? [[rij.user_id, persoon]] : [])
  const items = await shootsInBereik(admin as never, vanIso, totIso, perEmail, perGebruiker, { streng: true })
  return items.filter((s) => s.toegewezen.includes(persoon))
}

/** De prospect vraagt een moment aan (of kiest een ander). Nooit een mail; wij bevestigen. */
export async function vraagAan(admin: Admin, l: LinkRij, invoer: AanvraagInvoer, nu = new Date()): Promise<{ starts_at: string }> {
  if (isVerlopen(l, nu)) throw new AfspraakFout('Deze link is verlopen. Antwoord gewoon op de mail, dan zoeken we samen een moment.', 410)
  const v = valideerAanvraag(invoer, nu)
  if (!v.ok) throw new AfspraakFout(v.fout)
  const w = v.waarde
  const { data: eerder, error: eerderFout } = await admin.from('bel_afspraak_aanvragen').select('id, status, meeting_id').eq('link_id', l.id).order('created_at', { ascending: false }).limit(1)
  // Niet weten of er al een aanvraag of afspraak is: niets bewaren, anders vraagt wie al een afspraak heeft er een tweede aan.
  if (eerderFout) throw new AfspraakFout('Aanvragen lukt nu niet. Probeer het zo opnieuw.', 500, eerderFout.message)
  const laatste = ((eerder ?? []) as { id: string; status: string; meeting_id: string | null }[])[0]
  if (laatste?.status === 'bevestigd') {
    // Staat de meeting nog? Dan niets nieuws; werd ze geannuleerd, dan mag een nieuw moment.
    const { data: m, error: mFout } = laatste.meeting_id ? await admin.from('klant_meetings').select('status').eq('id', laatste.meeting_id).maybeSingle() : { data: null, error: null }
    // Niet te lezen is niet "staat al vast": anders wacht iemand op een afspraak die geannuleerd is.
    if (mFout) throw new AfspraakFout('Aanvragen lukt nu niet. Probeer het zo opnieuw.', 500, mFout.message)
    if (!m || (m as { status: string }).status === 'ingepland') throw new AfspraakFout('Je afspraak staat al vast. Wil je ze verplaatsen? Antwoord gewoon op de mail.', 409)
  }
  const t = Date.parse(w.startsAt)
  const vrij = await vrijeMomenten(admin, l, { van: t - 60_000, tot: t + 60_000, vers: true, nu })
  if (!vrij.slots.includes(w.startsAt)) throw new AfspraakFout('Dit moment is net niet meer vrij. Kies een ander moment.', 409)

  const velden = { starts_at: w.startsAt, ends_at: w.endsAt, naam: w.naam, email: w.email, telefoon: w.telefoon, bericht: w.bericht, updated_at: nu.toISOString() }
  if (laatste?.status === 'aangevraagd') {
    const { data: raak, error } = await admin.from('bel_afspraak_aanvragen').update(velden).eq('id', laatste.id).eq('status', 'aangevraagd').select('id')
    if (error) throw new AfspraakFout('Aanvragen lukt nu niet. Probeer het zo opnieuw.', 500, error.message)
    // Net op dat moment bevestigd of afgewezen: dan is het nieuwe moment niet bewaard, en dat zeggen we.
    if (!(raak ?? []).length) throw new AfspraakFout('Over je aanvraag is net beslist. Ververs de pagina.', 409)
  } else {
    const { error } = await admin.from('bel_afspraak_aanvragen').insert({ link_id: l.id, lead_id: l.lead_id, agenda_id: l.agenda_id, bedrijf: l.bedrijf, status: 'aangevraagd', ...velden })
    if (error) {
      if (/duplicate|unique|23505/i.test(error.message)) throw new AfspraakFout('Je aanvraag is al binnen. Ververs de pagina.', 409)
      throw new AfspraakFout('Aanvragen lukt nu niet. Probeer het zo opnieuw.', 500, error.message)
    }
  }
  for (const k of [...cache.keys()]) if (k.startsWith(`${l.agenda_id}|`)) cache.delete(k)
  // Een regel op de lead (zonder uitkomst: telt niet als belletje).
  await admin.from('abm_notities').insert({
    abm_id: l.lead_id, soort: 'notitie', uitkomst: null, door: w.naam, door_id: null,
    tekst: `${laatste?.status === 'aangevraagd' ? 'Ander moment aangevraagd' : 'Afspraak aangevraagd'} via de mail: ${momentKort(w.startsAt)} (${w.naam}, ${w.email}${w.telefoon ? `, ${w.telefoon}` : ''})${w.bericht ? `\n${w.bericht}` : ''}`,
  }).then(() => undefined, () => undefined)
  return { starts_at: w.startsAt }
}

// ── In de app: open aanvragen bevestigen of afwijzen ─────────────────────────

export type OpenAanvraag = {
  id: string; lead_id: string; lead_naam: string; lijst_id: string | null; lijst_naam: string | null; bedrijf: BelBedrijf
  starts_at: string; ends_at: string; naam: string; email: string; telefoon: string | null; bericht: string | null
  afzender_naam: string | null; afzender_id: string | null; agenda_id: string | null; agenda_naam: string | null; created_at: string; voorbij: boolean
}

/** Alle aanvragen die op ons wachten (wie aan één bedrijf vastzit: enkel die van zijn bedrijf). */
export async function openAanvragen(admin: Admin, vast: string | null): Promise<{ aanvragen: OpenAanvraag[]; agendaLijsten: Record<BelBedrijf, string | null> }> {
  let q = admin.from('bel_afspraak_aanvragen').select('id, link_id, lead_id, agenda_id, bedrijf, starts_at, ends_at, naam, email, telefoon, bericht, created_at')
    .eq('status', 'aangevraagd').order('starts_at', { ascending: true }).limit(100)
  if (vast) q = q.eq('bedrijf', vast)
  // Niet te lezen is niet "geen aanvragen": een prospect die op ons wacht, mag niet stil van de lijst verdwijnen.
  const rijen = await lijstOfFout<unknown>(q) as { id: string; link_id: string; lead_id: string; agenda_id: string | null; bedrijf: BelBedrijf; starts_at: string; ends_at: string; naam: string; email: string; telefoon: string | null; bericht: string | null; created_at: string }[]
  const [leads, links, agendas, media, solutions] = await Promise.all([
    rijen.length ? admin.from('abm_bedrijven').select('id, naam, lijst_id').in('id', [...new Set(rijen.map((r) => r.lead_id))]) : Promise.resolve({ data: [] }),
    rijen.length ? admin.from('bel_afspraak_links').select('id, afzender_naam, afzender_id').in('id', [...new Set(rijen.map((r) => r.link_id))]) : Promise.resolve({ data: [] }),
    rijen.length ? admin.from('sales_calendar_connections').select('id, name').in('id', [...new Set(rijen.map((r) => r.agenda_id).filter(Boolean) as string[])]) : Promise.resolve({ data: [] }),
    lijstVoor(admin as never, 'nextgenmedia' as LijstSoort).catch(() => null),
    lijstVoor(admin as never, 'nextgensolutions' as LijstSoort).catch(() => null),
  ])
  const ld = new Map((((leads as { data: unknown }).data ?? []) as { id: string; naam: string; lijst_id: string | null }[]).map((x) => [x.id, x]))
  const lk = new Map((((links as { data: unknown }).data ?? []) as { id: string; afzender_naam: string | null; afzender_id: string | null }[]).map((x) => [x.id, x]))
  const ag = new Map((((agendas as { data: unknown }).data ?? []) as { id: string; name: string | null }[]).map((x) => [x.id, String(x.name ?? '').split(/\s+[—-]\s+/)[0] || null]))
  const lijstIds = [...new Set([...ld.values()].map((x) => x.lijst_id).filter(Boolean) as string[])]
  const { data: lj } = lijstIds.length ? await admin.from('abm_lijsten').select('id, naam').in('id', lijstIds) : { data: [] }
  const lijstNaam = new Map(((lj ?? []) as { id: string; naam: string }[]).map((x) => [x.id, x.naam]))
  const nu = Date.now()
  return {
    aanvragen: rijen.map((r) => {
      const lead = ld.get(r.lead_id)
      const link = lk.get(r.link_id)
      return {
        id: r.id, lead_id: r.lead_id, lead_naam: lead?.naam ?? r.naam, lijst_id: lead?.lijst_id ?? null, lijst_naam: lead?.lijst_id ? lijstNaam.get(lead.lijst_id) ?? null : null,
        bedrijf: r.bedrijf, starts_at: r.starts_at, ends_at: r.ends_at, naam: r.naam, email: r.email, telefoon: r.telefoon, bericht: r.bericht,
        afzender_naam: link?.afzender_naam ?? null, afzender_id: link?.afzender_id ?? null, agenda_id: r.agenda_id, agenda_naam: r.agenda_id ? ag.get(r.agenda_id) ?? null : null,
        created_at: r.created_at, voorbij: Date.parse(r.starts_at) <= nu,
      }
    }),
    agendaLijsten: { nextgenmedia: media, nextgensolutions: solutions },
  }
}

/** Afwijzen: geen mail naar de prospect (bel of mail zelf voor een ander moment). Een regel op de lead. */
export async function wijsAf(admin: Admin, id: string, door: { naam: string; userId: string }, vast: string | null): Promise<void> {
  const { data, error: leesFout } = await admin.from('bel_afspraak_aanvragen').select('id, lead_id, bedrijf, status, starts_at').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  const a = data as { id: string; lead_id: string; bedrijf: string; status: string; starts_at: string } | null
  if (!a || (vast && a.bedrijf !== vast)) throw new AfspraakFout('Deze aanvraag bestaat niet (meer).', 404)
  if (a.status !== 'aangevraagd') throw new AfspraakFout('Over deze aanvraag is al beslist.', 409)
  const { error } = await admin.from('bel_afspraak_aanvragen').update({ status: 'afgewezen', beslist_door: door.naam, beslist_op: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'aangevraagd')
  if (error) throw new Error(error.message)
  await admin.from('abm_notities').insert({ abm_id: a.lead_id, soort: 'notitie', uitkomst: null, door: door.naam, door_id: door.userId, tekst: `Aangevraagde afspraak van ${momentKort(a.starts_at)} niet bevestigd.` }).then(() => undefined, () => undefined)
}
