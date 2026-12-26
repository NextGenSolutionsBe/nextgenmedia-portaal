import 'server-only'
import { isDeepStrictEqual } from 'util'
import type { SupabaseClient } from '@supabase/supabase-js'
import { meld } from '@/lib/personeel/server'
import { leesWerking } from '@/lib/werking/instellingen'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { BESTAND_HAPERT, isEchtWeg } from '@/lib/opslag-lezen'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { MEDIA, SOLUTIONS } from '@/lib/bedrijven/model'
import { schoonDocJson } from '@/lib/agenda/doc-opmaak'
import { TEKST_BOTSING, opNieuwste, tekstGekend } from '@/lib/op-nieuwste'
import { brusselNaarIso, dagBrussel, isDag, isUur, uurBrussel } from '@/lib/personeel/tijd'
import {
  WO_STATUS, statusUitMensen, magBeslissen, controleerWeigering, magOpleveren, projectAfronden, magTaakVerplaatsen,
  controleerTaak, controleerWerkopdracht, controleerUren, controleerBestand, veiligeNaam, isTaakStatus, voorMedewerker, isWoStatus,
  controleerUpdate, controleerReactie, naReactie, controleerLinks, eventsVoorMedewerker, magBestanden, veldenOngewijzigd,
  type WoStatus, type Persoon, type TaakStatus, type Link, type Oordeel, type Reactie,
} from './model'

/**
 * Werkopdrachten op de server (zie model.ts). Alles via de service-role client;
 * de toegang regelt de route: de admin-route via de module `werkopdrachten`,
 * de team-route via `eisTeamLid` en `zichtbaarVoor` (enkel eigen opdrachten).
 */

type Admin = SupabaseClient
export const BUCKET = 'werkopdrachten'
const nu = () => new Date().toISOString()
const vandaag = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' })
/** Schrijven dat bewaard moet zijn: weigert de databank, dan is dat een fout en nooit "gelukt". */
const bewaard = async (q: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await q; if (error) throw new Error(error.message) }
/** De instellingen van Werking → Werkopdrachten. Niet te lezen is een fout; enkel om te tonen volstaan dan de beginwaarden. */
async function instellingen(admin: Admin, tonen = false) {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  if (!tonen) stopBijLeesfout({ error })
  return leesWerking((data as { value?: unknown } | null)?.value).werkopdrachten
}

export type Door = { soort: 'team'; naam: string; userId: string } | { soort: 'medewerker'; naam: string; personeelId: string }

const WO_KOLOMMEN = 'id, titel, client_id, opdracht_id, contract_id, bedrijf, status, prioriteit, briefing, briefing_json, doel, deliverables, werkwijze, start_op, deadline_op, geschatte_uren, verantwoordelijke, interne_notitie, aangemaakt_door, aangeboden_op, opgeleverd_op, opgeleverd_door, oplever_notitie, afgerond_op, afgerond_door, project_vorige_status, verwijderd_op, versie, links, created_at, updated_at'
export type WoRij = {
  id: string; titel: string; client_id: string | null; opdracht_id: string | null; contract_id: string | null; bedrijf: string | null
  status: WoStatus; prioriteit: string; briefing: string | null; briefing_json: unknown; doel: string | null; deliverables: string | null; werkwijze: string | null
  start_op: string | null; deadline_op: string | null; geschatte_uren: number | null; verantwoordelijke: string | null; interne_notitie: string | null
  aangemaakt_door: string | null; aangeboden_op: string | null; opgeleverd_op: string | null; opgeleverd_door: string | null; oplever_notitie: string | null
  afgerond_op: string | null; afgerond_door: string | null; project_vorige_status: string | null; verwijderd_op: string | null; versie: number; created_at: string; updated_at: string
  links: Link[]
}
type MensRij = { id: string; werkopdracht_id: string; personeel_id: string; status: Persoon['status']; reden: string | null; beslist_op: string | null }
type TaakRij = { id: string; werkopdracht_id: string; fase_id: string | null; titel: string; beschrijving: string | null; status: TaakStatus; personeel_id: string | null; deadline: string | null; geschatte_min: number | null; volgorde: number; klaar_op: string | null; gemaakt_door: string | null; created_at: string }
type FaseRij = { id: string; werkopdracht_id: string; naam: string; volgorde: number; deadline: string | null; klaar_op: string | null }
type BestandRij = { id: string; werkopdracht_id: string; taak_id: string | null; update_id: string | null; naam: string; pad: string; type: string | null; grootte: number | null; van: 'team' | 'medewerker'; door_naam: string | null; personeel_id: string | null; intern: boolean; bij_oplevering: boolean; created_at: string }
type UurRij = { id: string; werkopdracht_id: string; taak_id: string | null; personeel_id: string; datum: string; minuten: number; wat: string; door_naam: string | null; created_at: string }
export type UpdateRij = { id: string; werkopdracht_id: string; fase_id: string | null; van: 'team' | 'medewerker'; personeel_id: string | null; door_naam: string | null; tekst: string | null; links: Link[]; feedback: 'gevraagd' | 'gegeven' | null; oordeel: Oordeel | null; reacties: Reactie[]; created_at: string; updated_at: string }
const UPDATE_KOLOMMEN = 'id, werkopdracht_id, fase_id, van, personeel_id, door_naam, tekst, links, feedback, oordeel, reacties, created_at, updated_at'
type EventRij = { id: string; werkopdracht_id: string; soort: string; tekst: string; van: 'team' | 'medewerker' | 'systeem'; door_naam: string | null; personeel_id: string | null; created_at: string }

export type MensInfo = { id: string; voornaam: string; achternaam: string | null; functie: string | null; foto: string | null }

async function mensenInfo(admin: Admin, ids: string[]): Promise<Record<string, MensInfo>> {
  const uniek = [...new Set(ids.filter(Boolean))]
  if (!uniek.length) return {}
  const rijen = await lijstOfFout<{ id: string; voornaam: string; achternaam: string | null; functie: string | null; profielfoto_pad: string | null }>(
    admin.from('personeel').select('id, voornaam, achternaam, functie, profielfoto_pad').in('id', uniek))
  const metFoto = rijen.filter((r) => r.profielfoto_pad)
  const links = metFoto.length ? (await admin.storage.from('personeel').createSignedUrls(metFoto.map((r) => r.profielfoto_pad!), 6 * 3600)).data ?? [] : []
  const foto = new Map(metFoto.map((r, i) => [r.id, links[i]?.signedUrl ?? null]))
  return Object.fromEntries(rijen.map((r) => [r.id, { id: r.id, voornaam: r.voornaam, achternaam: r.achternaam, functie: r.functie, foto: foto.get(r.id) ?? null }]))
}

/** Medewerkers die een opdracht kunnen krijgen: actief, met een login. */
export async function kiesbareMedewerkers(admin: Admin): Promise<MensInfo[]> {
  const rijen = await lijstOfFout<{ id: string }>(admin.from('personeel').select('id').eq('actief', true).not('auth_user_id', 'is', null))
  const info = await mensenInfo(admin, rijen.map((r) => r.id))
  return Object.values(info).sort((a, b) => a.voornaam.localeCompare(b.voornaam))
}

/** Een regel in de tijdlijn. Geeft terug of het lukte: een bericht bestaat enkel hier. */
async function event(admin: Admin, woId: string, soort: string, tekst: string, door: Door | null): Promise<boolean> {
  const { error } = await admin.from('werkopdracht_events').insert({
    werkopdracht_id: woId, soort, tekst: tekst.slice(0, 4000),
    van: door ? door.soort : 'systeem', door_naam: door?.naam ?? null, personeel_id: door?.soort === 'medewerker' ? door.personeelId : null,
  })
  if (error) console.error('[werkopdracht_events]', error.message)
  return !error
}

/**
 * Wie aan één bedrijf vastzit (zie lib/bedrijven/afscherming.ts): enkel werkopdrachten van dat bedrijf, en wat hij zelf
 * maakte zolang er geen bedrijf op staat. Null = geen beperking.
 */
export type WoVast = { bedrijf: string; userId: string | null } | null
type VastRij = { bedrijf: string | null; aangemaakt_door_id?: string | null }
const vanVast = (vast: WoVast | undefined, w: VastRij) => !vast || rijVanVast(vast.bedrijf, vast.userId, { bedrijf: w.bedrijf, created_by: w.aangemaakt_door_id })
/** Hoort deze werkopdracht bij zijn bedrijf? Een onbekend id geeft hetzelfde antwoord. */
export async function eisZichtbaar(admin: Admin, id: string, vast: WoVast): Promise<void> {
  if (!vast) return
  const { data, error } = await admin.from('werkopdrachten').select('bedrijf, aangemaakt_door_id').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data || !vanVast(vast, data as VastRij)) throw new Error('Werkopdracht niet gevonden.')
}

async function leesWo(admin: Admin, id: string): Promise<WoRij> {
  const { data, error } = await admin.from('werkopdrachten').select(WO_KOLOMMEN).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Werkopdracht niet gevonden.')
  return data as unknown as WoRij
}
/** Wie erop staat. Niet te lezen is een fout, nooit "niemand": de status en de lijst in het scherm volgen hieruit. */
async function leesMensen(admin: Admin, woId: string): Promise<MensRij[]> {
  const { data, error } = await admin.from('werkopdracht_mensen').select('id, werkopdracht_id, personeel_id, status, reden, beslist_op').eq('werkopdracht_id', woId)
  stopBijLeesfout({ error })
  return (data ?? []) as MensRij[]
}
/** Enkel voor de melding na iets dat al bewaard is: lukt het lezen niet, dan gaat er geen melding weg. */
const mensenOfNiemand = (admin: Admin, woId: string) => leesMensen(admin, woId).catch(() => [] as MensRij[])
/** De status zetten, enkel als ze nog is wat we lazen (false = iemand anders was net voor). */
async function probeerStatus(admin: Admin, wo: WoRij, status: WoStatus, extra: Record<string, unknown> = {}): Promise<boolean> {
  const { data, error } = await admin.from('werkopdrachten').update({ status, ...extra, updated_at: nu(), versie: wo.versie + 1 }).eq('id', wo.id).eq('status', wo.status).select('id')
  if (error) throw new Error(error.message)
  return !!data?.length
}
async function zetStatus(admin: Admin, wo: WoRij, status: WoStatus, extra: Record<string, unknown> = {}) {
  if (!(await probeerStatus(admin, wo, status, extra))) throw new Error('Iemand anders wijzigde deze opdracht net. Herlaad de pagina.')
}
/** Status opnieuw afleiden uit de mensen (na een akkoord, weigering of een wijziging van wie erop staat). */
async function herbereken(admin: Admin, woId: string) {
  // Een gevolg van wat al bewaard is: veranderde de status intussen, dan opnieuw kijken, nooit een fout.
  // Lukt het nu niet, dan zet `detail` het recht zodra iemand de opdracht opent.
  try {
    for (let poging = 0; poging < 3; poging++) {
      const wo = await leesWo(admin, woId)
      const s = statusUitMensen(wo.status, await leesMensen(admin, woId))
      if (s === wo.status || await probeerStatus(admin, wo, s)) return
    }
  } catch (e) { console.error('[werkopdracht:status]', e instanceof Error ? e.message : e) }
}

// ── Lezen ────────────────────────────────────────────────────────────────────

export type WoOverzicht = WoRij & {
  klant: string | null; project: string | null
  mensen: (MensRij & { info: MensInfo | null })[]
  taken: number; klaar: number; teLaatTaken: number; minuten: number
  /** Updates waarop de medewerker nog feedback vraagt. */
  feedbackOpen: number
}

export async function overzicht(admin: Admin, opties: { archief?: boolean; opdrachtId?: string; clientId?: string; ids?: string[]; vast?: WoVast } = {}): Promise<{ werkopdrachten: WoOverzicht[]; medewerkers: MensInfo[]; urenPerPersoon: Record<string, { week: number; maand: number }> }> {
  let q = admin.from('werkopdrachten').select(opties.vast ? `${WO_KOLOMMEN}, aangemaakt_door_id` : WO_KOLOMMEN).order('deadline_op', { ascending: true, nullsFirst: false }).limit(500)
  q = opties.archief ? q.not('verwijderd_op', 'is', null) : q.is('verwijderd_op', null)
  if (opties.opdrachtId) q = q.eq('opdracht_id', opties.opdrachtId)
  if (opties.clientId) q = q.eq('client_id', opties.clientId)
  if (opties.ids) q = q.in('id', opties.ids)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const wos = ((data ?? []) as unknown as (WoRij & VastRij)[]).filter((w) => vanVast(opties.vast, w)).map(({ aangemaakt_door_id: _maker, ...w }) => { void _maker; return w as WoRij })
  const ids = wos.map((w) => w.id)
  const leeg = { data: [] as never[], error: null }
  const maandBegin = `${vandaag().slice(0, 7)}-01`
  const [mensen, taken, uren, klanten, projecten, medewerkers, urenPersoon, vragen] = await Promise.all([
    ids.length ? admin.from('werkopdracht_mensen').select('id, werkopdracht_id, personeel_id, status, reden, beslist_op').in('werkopdracht_id', ids) : leeg,
    ids.length ? admin.from('werkopdracht_taken').select('werkopdracht_id, status, deadline').in('werkopdracht_id', ids).is('verwijderd_op', null) : leeg,
    ids.length ? admin.from('werkopdracht_uren').select('werkopdracht_id, minuten').in('werkopdracht_id', ids).is('verwijderd_op', null) : leeg,
    admin.from('clients').select('id, company_name').in('id', [...new Set(wos.map((w) => w.client_id).filter(Boolean) as string[])].concat(['00000000-0000-0000-0000-000000000000'])),
    admin.from('opdrachten').select('id, titel').in('id', [...new Set(wos.map((w) => w.opdracht_id).filter(Boolean) as string[])].concat(['00000000-0000-0000-0000-000000000000'])),
    kiesbareMedewerkers(admin),
    admin.from('werkopdracht_uren').select('personeel_id, minuten, datum').gte('datum', maandBegin < weekBegin() ? maandBegin : weekBegin()).is('verwijderd_op', null),
    ids.length ? admin.from('werkopdracht_updates').select('werkopdracht_id').in('werkopdracht_id', ids).eq('feedback', 'gevraagd').is('verwijderd_op', null) : leeg,
  ])
  // Wie erop staat, de taken, de uren en de vragen: niet te lezen is nooit "niemand" of 0.
  stopBijLeesfout(mensen, taken, uren, klanten, projecten, urenPersoon, vragen)
  const vragenPer = new Map<string, number>()
  for (const v of (vragen.data ?? []) as { werkopdracht_id: string }[]) vragenPer.set(v.werkopdracht_id, (vragenPer.get(v.werkopdracht_id) ?? 0) + 1)
  const m = (mensen.data ?? []) as MensRij[]
  const info = await mensenInfo(admin, m.map((x) => x.personeel_id))
  const klantNaam = new Map(((klanten.data ?? []) as { id: string; company_name: string }[]).map((k) => [k.id, k.company_name]))
  const projectNaam = new Map(((projecten.data ?? []) as { id: string; titel: string }[]).map((k) => [k.id, k.titel]))
  const v = vandaag()
  const takenPer = new Map<string, { taken: number; klaar: number; teLaat: number }>()
  for (const t of (taken.data ?? []) as { werkopdracht_id: string; status: TaakStatus; deadline: string | null }[]) {
    const r = takenPer.get(t.werkopdracht_id) ?? { taken: 0, klaar: 0, teLaat: 0 }
    r.taken++; if (t.status === 'klaar') r.klaar++; else if (t.deadline && t.deadline < v) r.teLaat++
    takenPer.set(t.werkopdracht_id, r)
  }
  const minPer = new Map<string, number>()
  for (const u of (uren.data ?? []) as { werkopdracht_id: string; minuten: number }[]) minPer.set(u.werkopdracht_id, (minPer.get(u.werkopdracht_id) ?? 0) + u.minuten)
  const urenPerPersoon: Record<string, { week: number; maand: number }> = {}
  const wb = weekBegin()
  for (const u of (urenPersoon.data ?? []) as { personeel_id: string; minuten: number; datum: string }[]) {
    const r = urenPerPersoon[u.personeel_id] ?? { week: 0, maand: 0 }
    if (u.datum >= wb) r.week += u.minuten
    if (u.datum >= maandBegin) r.maand += u.minuten
    urenPerPersoon[u.personeel_id] = r
  }
  return {
    werkopdrachten: wos.map((w) => ({
      ...w,
      klant: w.client_id ? klantNaam.get(w.client_id) ?? null : null,
      project: w.opdracht_id ? projectNaam.get(w.opdracht_id) ?? null : null,
      mensen: m.filter((x) => x.werkopdracht_id === w.id).map((x) => ({ ...x, info: info[x.personeel_id] ?? null })),
      taken: takenPer.get(w.id)?.taken ?? 0, klaar: takenPer.get(w.id)?.klaar ?? 0, teLaatTaken: takenPer.get(w.id)?.teLaat ?? 0,
      minuten: minPer.get(w.id) ?? 0,
      feedbackOpen: vragenPer.get(w.id) ?? 0,
    })),
    medewerkers,
    urenPerPersoon,
  }
}

function weekBegin(): string {
  const d = new Date(`${vandaag()}T12:00:00Z`)
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
}

export type WoDetail = {
  wo: WoRij; klant: string | null
  project: { id: string; titel: string; status: string } | null
  contract: { id: string; titel: string; status: string; getekend: boolean } | null
  mensen: (MensRij & { info: MensInfo | null })[]
  fases: FaseRij[]; taken: TaakRij[]; bestanden: BestandRij[]; uren: UurRij[]; events: EventRij[]; updates: UpdateRij[]
  medewerkers: MensInfo[]
}

export async function detail(admin: Admin, id: string): Promise<WoDetail> {
  let wo = await leesWo(admin, id)
  const [mensen, fases, taken, bestanden, uren, events, klant, project, contract, medewerkers, updates] = await Promise.all([
    leesMensen(admin, id),
    admin.from('werkopdracht_fases').select('id, werkopdracht_id, naam, volgorde, deadline, klaar_op').eq('werkopdracht_id', id).order('volgorde'),
    admin.from('werkopdracht_taken').select('id, werkopdracht_id, fase_id, titel, beschrijving, status, personeel_id, deadline, geschatte_min, volgorde, klaar_op, gemaakt_door, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('volgorde').order('created_at'),
    admin.from('werkopdracht_bestanden').select('id, werkopdracht_id, taak_id, update_id, naam, pad, type, grootte, van, door_naam, personeel_id, intern, bij_oplevering, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('created_at', { ascending: false }),
    admin.from('werkopdracht_uren').select('id, werkopdracht_id, taak_id, personeel_id, datum, minuten, wat, door_naam, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('datum', { ascending: false }).order('created_at', { ascending: false }),
    admin.from('werkopdracht_events').select('id, werkopdracht_id, soort, tekst, van, door_naam, personeel_id, created_at').eq('werkopdracht_id', id).order('created_at', { ascending: false }).limit(300),
    wo.client_id ? admin.from('clients').select('company_name').eq('id', wo.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    wo.opdracht_id ? admin.from('opdrachten').select('id, titel, status').eq('id', wo.opdracht_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    wo.contract_id ? admin.from('contracts').select('id, title, status, signed_at').eq('id', wo.contract_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    kiesbareMedewerkers(admin),
    admin.from('werkopdracht_updates').select(UPDATE_KOLOMMEN).eq('werkopdracht_id', id).is('verwijderd_op', null).order('created_at', { ascending: false }).limit(300),
  ])
  stopBijLeesfout(fases, taken, bestanden, uren, events, klant, project, contract, updates)
  // Haperde de databank net na een antwoord of toen iemand vervangen werd, dan volgt de opdracht nu alsnog. Teruggestuurd werk blijft bezig.
  const teruggestuurd = wo.status === 'bezig' && ((events.data ?? []) as EventRij[]).some((e) => e.soort === 'terug')
  if (mensen.length && !teruggestuurd && statusUitMensen(wo.status, mensen) !== wo.status) { await herbereken(admin, id); wo = await leesWo(admin, id) }
  const info = await mensenInfo(admin, mensen.map((m) => m.personeel_id))
  const c = contract.data as { id: string; title: string | null; status: string; signed_at: string | null } | null
  return {
    wo,
    klant: (klant.data as { company_name?: string } | null)?.company_name ?? null,
    project: (project.data as WoDetail['project']) ?? null,
    contract: c ? { id: c.id, titel: c.title ?? 'Contract', status: c.status, getekend: !!c.signed_at || c.status === 'signed' } : null,
    mensen: mensen.map((m) => ({ ...m, info: info[m.personeel_id] ?? null })),
    fases: (fases.data ?? []) as FaseRij[],
    taken: (taken.data ?? []) as TaakRij[],
    bestanden: (bestanden.data ?? []) as BestandRij[],
    uren: (uren.data ?? []) as UurRij[],
    events: (events.data ?? []) as EventRij[],
    updates: (updates.data ?? []) as UpdateRij[],
    medewerkers,
  }
}

/** Mag deze medewerker de werkopdracht zien? Hij staat erop en ze is aangeboden (geen concept, niet geannuleerd of weg). */
async function zichtbaarVoor(admin: Admin, woId: string, personeelId: string): Promise<{ wo: WoRij; ik: MensRij }> {
  const wo = await leesWo(admin, woId)
  const ik = (await leesMensen(admin, woId)).find((m) => m.personeel_id === personeelId)
  if (!ik || wo.verwijderd_op || !WO_STATUS[wo.status].medewerkerZiet) throw new Error('Deze opdracht is niet voor jou.')
  return { wo, ik }
}

/** Wat een medewerker ziet: zijn opdrachten, zonder bedragen, zonder interne bestanden of notities. */
export async function voorMedewerkerLijst(admin: Admin, personeelId: string) {
  const { data: mijn, error } = await admin.from('werkopdracht_mensen').select('werkopdracht_id, status').eq('personeel_id', personeelId)
  if (error) throw new Error(error.message) // niet te lezen is geen "geen opdrachten"
  const ids = ((mijn ?? []) as { werkopdracht_id: string; status: string }[]).map((m) => m.werkopdracht_id)
  if (!ids.length) return { opdrachten: [] }
  const { werkopdrachten } = await overzicht(admin, { ids })
  const mijnStatus = new Map(((mijn ?? []) as { werkopdracht_id: string; status: string }[]).map((m) => [m.werkopdracht_id, m.status]))
  return {
    opdrachten: werkopdrachten
      .filter((w) => ids.includes(w.id) && WO_STATUS[w.status].medewerkerZiet)
      .map((w) => ({ ...voorMedewerker(w), mijnStatus: mijnStatus.get(w.id) ?? 'aangeboden', mensen: w.mensen.map((m) => ({ personeel_id: m.personeel_id, status: m.status, info: m.info })) })),
  }
}

export async function voorMedewerkerDetail(admin: Admin, woId: string, personeelId: string) {
  await zichtbaarVoor(admin, woId, personeelId)
  const [d, instelling, intern] = await Promise.all([
    detail(admin, woId),
    instellingen(admin, true),
    // Ook de weggehaalde: die staan niet meer in het detail, hun naam nog wel in de tijdlijn.
    admin.from('werkopdracht_bestanden').select('naam').eq('werkopdracht_id', woId).eq('intern', true),
  ])
  return {
    wo: voorMedewerker(d.wo),
    klant: d.klant,
    mensen: d.mensen.map((m) => ({ personeel_id: m.personeel_id, status: m.status, info: m.info })),
    ik: d.mensen.find((m) => m.personeel_id === personeelId)!,
    fases: d.fases, taken: d.taken,
    bestanden: d.bestanden.filter((b) => !b.intern),
    uren: d.uren.filter((u) => u.personeel_id === personeelId),
    totaalMinuten: d.uren.reduce((s, u) => s + u.minuten, 0),
    events: eventsVoorMedewerker(d.events, intern.error ? null : ((intern.data ?? []) as { naam: string }[]).map((b) => b.naam), personeelId),
    updates: d.updates,
    nakijken: instelling.taken_nakijken,
  }
}

// ── Schrijven: team ──────────────────────────────────────────────────────────

const LINK_TEAM = (id: string) => `/team/opdrachten/${id}`
const LINK_ADMIN = (id: string) => `/admin/werkopdrachten/${id}`

async function meldMedewerkers(admin: Admin, wo: { id: string; titel: string }, personeelIds: string[], titel: string, tekst: string, sleutel?: string) {
  await Promise.all(personeelIds.map((pid) => meld(admin, { personeel_id: pid, event: 'werkopdracht', titel, tekst, link: LINK_TEAM(wo.id), sleutel: sleutel ? `${sleutel}:${pid}` : undefined })))
}

export async function maak(admin: Admin, invoer: Record<string, unknown>, door: Door & { soort: 'team' }): Promise<{ id: string }> {
  const c = controleerWerkopdracht(invoer)
  if (!c.ok) throw new Error(c.fout)
  const personen = Array.isArray(invoer.personeel_ids) ? (invoer.personeel_ids as unknown[]).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)) : []
  const aanbieden = invoer.aanbieden === true
  if (aanbieden && !personen.length) throw new Error('Kies wie deze opdracht krijgt.')
  // Klant volgt de projectkaart als die er is.
  let clientId = c.w.client_id, bedrijf = c.w.bedrijf
  if (c.w.opdracht_id) {
    const o = rijOfFout<{ client_id: string | null; bedrijf: string | null } | null>(await admin.from('opdrachten').select('client_id, bedrijf').eq('id', c.w.opdracht_id).maybeSingle())
    if (!o) throw new Error('Die projectkaart bestaat niet meer.')
    clientId = clientId ?? o.client_id; bedrijf = bedrijf ?? o.bedrijf
  }
  // Zonder bedrijf vindt een medewerker die bij één bedrijf hoort ze nergens: dan dat van het contract, of dat van de klant
  // als die maar bij één bedrijf klant is.
  if (!bedrijf && c.w.contract_id) bedrijf = rijOfFout<{ bedrijf: string | null } | null>(await admin.from('contracts').select('bedrijf').eq('id', c.w.contract_id).maybeSingle())?.bedrijf ?? null
  if (!bedrijf && clientId) {
    const { klantenVanBedrijf } = await import('@/lib/bedrijven/afscherming-server')
    const [media, solutions] = await Promise.all([klantenVanBedrijf(MEDIA), klantenVanBedrijf(SOLUTIONS)])
    if (media.has(clientId) !== solutions.has(clientId)) bedrijf = media.has(clientId) ? MEDIA : SOLUTIONS
  }
  const { data, error } = await admin.from('werkopdrachten').insert({
    ...c.w, client_id: clientId, bedrijf,
    verantwoordelijke: typeof invoer.verantwoordelijke === 'string' ? invoer.verantwoordelijke.slice(0, 60) : door.naam,
    interne_notitie: typeof invoer.interne_notitie === 'string' && invoer.interne_notitie.trim() ? invoer.interne_notitie.trim().slice(0, 4000) : null,
    status: aanbieden ? 'aangeboden' : 'concept', aangeboden_op: aanbieden ? nu() : null,
    aangemaakt_door: door.naam, aangemaakt_door_id: door.userId,
  }).select('id').single()
  if (error) throw new Error(error.message)
  const id = (data as { id: string }).id
  // Weigert de databank iets dat erbij hoort, dan gaat de halve opdracht naar het archief en hoor je het: alles staat nog
  // in je venster, dus nog eens bewaren kan. De medewerker kreeg nog niets.
  const erbij = async <R extends { error: { message: string } | null }>(q: PromiseLike<R>): Promise<R> => {
    const r = await q
    if (r.error) { await admin.from('werkopdrachten').update({ verwijderd_op: nu() }).eq('id', id); throw new Error(r.error.message) }
    return r
  }
  if (personen.length) await erbij(admin.from('werkopdracht_mensen').insert(personen.map((p) => ({ werkopdracht_id: id, personeel_id: p }))))
  // Fases en taken meteen mee (uit het venster Nieuwe werkopdracht).
  const fases = Array.isArray(invoer.fases) ? (invoer.fases as { naam?: unknown; deadline?: unknown }[]).filter((f) => typeof f?.naam === 'string' && String(f.naam).trim()) : []
  let faseIds: string[] = []
  if (fases.length) {
    const { data: fr } = await erbij(admin.from('werkopdracht_fases').insert(fases.slice(0, 30).map((f, i) => ({ werkopdracht_id: id, naam: String(f.naam).trim().slice(0, 120), volgorde: i, deadline: typeof f.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.deadline) ? f.deadline : null }))).select('id, volgorde'))
    faseIds = ((fr ?? []) as { id: string; volgorde: number }[]).sort((a, b) => a.volgorde - b.volgorde).map((f) => f.id)
  }
  // Taken (bv. uit het inspreken): bij hun fase op volgorde, aan niemand toegewezen tenzij er één medewerker is.
  const taken = Array.isArray(invoer.taken) ? (invoer.taken as Record<string, unknown>[]).slice(0, 60) : []
  const rijen = taken.map((t, i) => {
    const c2 = controleerTaak(t)
    if (!c2.ok) return null
    const { ok: _ok, ...velden } = c2
    void _ok
    const fi = typeof t.fase === 'number' && Number.isInteger(t.fase) ? faseIds[t.fase] ?? null : null
    return { werkopdracht_id: id, ...velden, fase_id: fi, personeel_id: personen.length === 1 ? personen[0] : null, volgorde: i, gemaakt_door: door.naam }
  }).filter((r): r is NonNullable<typeof r> => r !== null)
  if (rijen.length) await erbij(admin.from('werkopdracht_taken').insert(rijen))
  await event(admin, id, 'aangemaakt', aanbieden ? 'Werkopdracht aangemaakt en aangeboden.' : 'Werkopdracht aangemaakt als concept.', door)
  if (aanbieden) await meldMedewerkers(admin, { id, titel: c.w.titel }, personen, `Nieuwe opdracht: ${c.w.titel}`, 'Bekijk de briefing en accepteer of weiger de opdracht.', `wo-aangeboden:${id}`)
  return { id }
}

/** De deadline is in het scherm twee vakken, dag en uur: enkel het vak dat je aanpaste komt mee, de andere helft is wat er nu staat. */
const metDeadline = (wo: WoRij): Record<string, unknown> => ({ ...wo, deadline_dag: wo.deadline_op && dagBrussel(wo.deadline_op), deadline_uur: wo.deadline_op ? uurBrussel(wo.deadline_op) : '17:00' })

export async function wijzig(admin: Admin, id: string, invoer: Record<string, unknown>, door: Door & { soort: 'team' }) {
  let wo = await leesWo(admin, id)
  if (typeof invoer.versie === 'number' && invoer.versie !== wo.versie) throw Object.assign(new Error('Iemand anders paste deze opdracht intussen aan. Herlaad de pagina.'), { status: 409 })
  const eerst = wo
  const bewaar = async () => {
    const v = { ...metDeadline(wo), ...invoer }
    if ('deadline_dag' in invoer || 'deadline_uur' in invoer) {
      const { deadline_dag: dag, deadline_uur: uur } = v
      if ((dag && !isDag(dag)) || !isUur(uur)) throw new Error('De deadline klopt niet.')
      v.deadline_op = isDag(dag) ? brusselNaarIso(dag, uur) : null
    }
    const c = controleerWerkopdracht(v)
    if (!c.ok) throw new Error(c.fout)
    // De briefing bewaart vanzelf tijdens het typen: schreef een collega er intussen in, dan blijft zijn tekst staan.
    if ('briefing_json' in invoer && !tekstGekend(invoer.briefing_gezien, c.w.briefing, wo.briefing)) throw Object.assign(new Error(TEKST_BOTSING), { status: 409 })
    const patch: Record<string, unknown> = { ...c.w }
    if ('interne_notitie' in invoer) patch.interne_notitie = typeof invoer.interne_notitie === 'string' && invoer.interne_notitie.trim() ? invoer.interne_notitie.trim().slice(0, 4000) : null
    if ('verantwoordelijke' in invoer) patch.verantwoordelijke = typeof invoer.verantwoordelijke === 'string' ? invoer.verantwoordelijke.slice(0, 60) : null
    const { data, error } = await admin.from('werkopdrachten').update({ ...patch, updated_at: nu(), versie: wo.versie + 1 }).eq('id', id).eq('versie', wo.versie).select('id')
    if (error) throw new Error(error.message)
    return data?.length ? c : null
  }
  let c = await bewaar()
  // Er kwam net iets tussen (een link, een ander veld, de status): opnieuw op de verse rij, zolang
  // niemand anders dezelfde velden aanpaste.
  for (let poging = 0; !c; poging++) {
    const vers = await leesWo(admin, id)
    if (typeof invoer.versie === 'number' || poging >= 3 || !veldenOngewijzigd(invoer, metDeadline(eerst), metDeadline(vers))) throw Object.assign(new Error(TEKST_BOTSING), { status: 409 })
    wo = vers
    c = await bewaar()
  }
  const gewijzigd: string[] = []
  // Hetzelfde moment en dezelfde opmaak, niet dezelfde tekens: de databank schrijft een tijdstip en de volgorde in de opmaak anders op.
  const ms = (op: unknown) => (op ? Date.parse(String(op)) : null)
  const opmaak = (json: unknown) => (json ? JSON.parse(JSON.stringify(schoonDocJson(json))) : null)
  if (ms(c.w.deadline_op) !== ms(wo.deadline_op)) gewijzigd.push('de deadline')
  if ((c.w.briefing ?? null) !== (wo.briefing ?? null) || !isDeepStrictEqual(opmaak(c.w.briefing_json), opmaak(wo.briefing_json))) gewijzigd.push('de briefing')
  if (gewijzigd.length) {
    // De briefing bewaart vanzelf tijdens het typen: één regel in de tijdlijn per half uur, één melding per twee uur.
    const { data: laatste } = await admin.from('werkopdracht_events').select('created_at').eq('werkopdracht_id', id).eq('soort', 'gewijzigd').order('created_at', { ascending: false }).limit(1).maybeSingle()
    const recent = !!laatste && Date.now() - Date.parse((laatste as { created_at: string }).created_at) < 30 * 60_000
    if (!recent) await event(admin, id, 'gewijzigd', `Aangepast: ${gewijzigd.join(' en ')}.`, door)
    if (WO_STATUS[wo.status].medewerkerZiet && wo.status !== 'afgerond') {
      const mensen = (await mensenOfNiemand(admin, id)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id)
      await meldMedewerkers(admin, wo, mensen, `Aangepast: ${wo.titel}`, `We pasten ${gewijzigd.join(' en ')} aan.`, `wo-gewijzigd:${id}:${Math.floor(Date.now() / 7_200_000)}`)
    }
  }
}

/** Wie erop staat: nieuwen krijgen een aanbod (en een melding als de opdracht al aangeboden is), weggehaalden verdwijnen. */
export async function zetMensen(admin: Admin, id: string, personeelIds: string[], door: Door & { soort: 'team' }, gezien?: unknown) {
  const wo = await leesWo(admin, id)
  const huidig = await leesMensen(admin, id)
  // Enkel wie jij erbij zette of weghaalde: wie een collega intussen toevoegde, blijft erop.
  const wie = opNieuwste(personeelIds, gezien, huidig.map((h) => h.personeel_id))
  const nieuw = wie.filter((p) => !huidig.some((h) => h.personeel_id === p))
  const weg = huidig.filter((h) => !wie.includes(h.personeel_id))
  if (weg.some((w) => w.status === 'geaccepteerd')) {
    const { count, error } = await admin.from('werkopdracht_uren').select('id', { count: 'exact', head: true }).eq('werkopdracht_id', id).in('personeel_id', weg.map((w) => w.personeel_id)).is('verwijderd_op', null)
    if (error) throw new Error('De uren konden niet nagekeken worden. Er is niets aangepast, probeer opnieuw.')
    if (count) throw new Error('Wie al uren noteerde, haal je niet van de opdracht. Hun uren blijven bewaard.')
  }
  if (nieuw.length) {
    const { error } = await admin.from('werkopdracht_mensen').insert(nieuw.map((p) => ({ werkopdracht_id: id, personeel_id: p })))
    if (error) throw new Error(error.message)
  }
  if (weg.length) {
    const { error } = await admin.from('werkopdracht_mensen').delete().in('id', weg.map((w) => w.id))
    if (error) throw new Error(error.message)
  }
  // De wissel is al bewaard: zonder de namen zegt de tijdlijn "iemand".
  const info = await mensenInfo(admin, [...nieuw, ...weg.map((w) => w.personeel_id)]).catch((): Record<string, MensInfo> => ({}))
  if (nieuw.length) await event(admin, id, 'mensen', `Erbij: ${nieuw.map((p) => info[p]?.voornaam ?? 'iemand').join(', ')}.`, door)
  if (weg.length) await event(admin, id, 'mensen', `Eraf: ${weg.map((w) => info[w.personeel_id]?.voornaam ?? 'iemand').join(', ')}.`, door)
  if (nieuw.length && wo.status !== 'concept') await meldMedewerkers(admin, wo, nieuw, `Nieuwe opdracht: ${wo.titel}`, 'Bekijk de briefing en accepteer of weiger de opdracht.', `wo-aangeboden:${id}`)
  await herbereken(admin, id)
}

export async function aanbieden(admin: Admin, id: string, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status !== 'concept') throw new Error('Deze opdracht is al aangeboden.')
  const mensen = await leesMensen(admin, id)
  if (!mensen.length) throw new Error('Kies eerst wie deze opdracht krijgt.')
  await zetStatus(admin, wo, 'aangeboden', { aangeboden_op: nu() })
  await event(admin, id, 'aangeboden', 'Aangeboden aan de medewerker.', door)
  await meldMedewerkers(admin, wo, mensen.map((m) => m.personeel_id), `Nieuwe opdracht: ${wo.titel}`, 'Bekijk de briefing en accepteer of weiger de opdracht.', `wo-aangeboden:${id}`)
  await herbereken(admin, id)
}

/** Opgeleverd werk goedkeuren: de werkopdracht is afgerond. */
export async function goedkeuren(admin: Admin, id: string, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status !== 'opgeleverd') throw new Error('Enkel opgeleverd werk keur je goed.')
  const mensen = await leesMensen(admin, id)
  await zetStatus(admin, wo, 'afgerond', { afgerond_op: nu(), afgerond_door: door.naam })
  await event(admin, id, 'afgerond', 'Goedgekeurd: de opdracht is afgerond.', door)
  await meldMedewerkers(admin, wo, mensen.filter((m) => m.status === 'geaccepteerd').map((m) => m.personeel_id), `Goedgekeurd: ${wo.titel}`, 'Je opgeleverde werk is goedgekeurd. Dank je!')
  await rondProjectAf(admin, wo, door)
}

/** Terug naar de medewerker met wat er nog moet gebeuren. Een projectkaart die door deze opdracht afgerond werd, gaat terug. */
export async function terugsturen(admin: Admin, id: string, reden: unknown, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status !== 'opgeleverd' && wo.status !== 'afgerond') throw new Error('Enkel opgeleverd werk stuur je terug.')
  const r = typeof reden === 'string' ? reden.trim().slice(0, 2000) : ''
  if (r.length < 5) throw new Error('Zeg wat er nog moet gebeuren.')
  // Eerst alles lezen: lukt dat niet, dan veranderde er niets en stuur je gewoon nog eens terug.
  const mensen = await leesMensen(admin, id)
  const o = wo.opdracht_id && wo.project_vorige_status
    ? rijOfFout(await admin.from('opdrachten').select('status, status_bron').eq('id', wo.opdracht_id).maybeSingle()) as { status: string; status_bron: string | null } | null : null
  await zetStatus(admin, wo, 'bezig', { opgeleverd_op: null, afgerond_op: null, afgerond_door: null })
  const uitleg = await event(admin, id, 'terug', `Teruggestuurd: ${r}`, door)
  await meldMedewerkers(admin, wo, mensen.filter((m) => m.status === 'geaccepteerd').map((m) => m.personeel_id), `Nog werk aan: ${wo.titel}`, r)
  if (wo.opdracht_id && o && o.status === 'afgerond' && o.status_bron === 'werkopdracht') {
    const { error } = await admin.from('opdrachten').update({ status: wo.project_vorige_status, status_bron: 'werkopdracht', status_gewijzigd_op: nu(), afgerond_op: null, updated_at: nu() }).eq('id', wo.opdracht_id)
    if (error) throw new Error('De opdracht is teruggestuurd, maar de kaart in de Pipeline staat nog op Afgerond. Zet ze zelf terug.')
    await projectNotitie(admin, wo.opdracht_id, `Terug open: werkopdracht "${wo.titel}" werd teruggestuurd naar de medewerker.`)
  }
  if (!uitleg) throw new Error('De opdracht is teruggestuurd, maar je uitleg kon niet bewaard worden. Stuur ze nog eens als bericht.')
}

export async function annuleren(admin: Admin, id: string, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status === 'afgerond') throw new Error('Een afgeronde opdracht annuleer je niet meer.')
  const mensen = wo.status === 'concept' ? [] : await leesMensen(admin, id)
  await zetStatus(admin, wo, 'geannuleerd')
  await event(admin, id, 'geannuleerd', 'Geannuleerd.', door)
  if (wo.status !== 'concept') await meldMedewerkers(admin, wo, mensen.filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id), `Geannuleerd: ${wo.titel}`, 'Deze opdracht gaat niet door.')
}

export async function archiveer(admin: Admin, id: string, weg: boolean, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  await bewaard(admin.from('werkopdrachten').update({ verwijderd_op: weg ? nu() : null, updated_at: nu(), versie: wo.versie + 1 }).eq('id', id))
  await event(admin, id, 'archief', weg ? 'Naar het archief.' : 'Uit het archief teruggezet.', door)
}

// ── Schrijven: medewerker ────────────────────────────────────────────────────

/** Het antwoord van de medewerker, één keer (twee klikken = één regel en één melding). */
async function zetMijnStatus(admin: Admin, ik: MensRij, antwoord: { status: Persoon['status']; reden: string | null }): Promise<boolean> {
  const { data, error } = await admin.from('werkopdracht_mensen').update({ ...antwoord, beslist_op: nu() }).eq('id', ik.id).eq('status', 'aangeboden').select('id')
  if (error) throw new Error(error.message)
  if (data?.length) return true
  // Al hetzelfde antwoord = een tweede klik. Iets anders: niets bewaard, dus zeg dat ook.
  const nuStatus = (await leesMensen(admin, ik.werkopdracht_id)).find((m) => m.id === ik.id)?.status
  if (nuStatus !== antwoord.status) throw new Error('Iemand anders wijzigde deze opdracht net. Herlaad de pagina.')
  return false
}

export async function beslis(admin: Admin, id: string, keuze: 'accepteren' | 'weigeren', reden: unknown, door: Door & { soort: 'medewerker' }) {
  const { wo, ik } = await zichtbaarVoor(admin, id, door.personeelId)
  const fout = magBeslissen(wo, ik)
  if (fout) throw new Error(fout)
  if (keuze === 'weigeren') {
    const c = controleerWeigering(reden)
    if (!c.ok) throw new Error(c.fout)
    if (!(await zetMijnStatus(admin, ik, { status: 'geweigerd', reden: c.reden }))) return
    await event(admin, id, 'geweigerd', `${door.naam} weigerde: ${c.reden}`, door)
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} weigerde: ${wo.titel}`, tekst: c.reden, link: LINK_ADMIN(id) })
  } else {
    if (!(await zetMijnStatus(admin, ik, { status: 'geaccepteerd', reden: null }))) return
    await event(admin, id, 'geaccepteerd', `${door.naam} accepteerde de opdracht.`, door)
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} accepteerde: ${wo.titel}`, link: LINK_ADMIN(id) })
  }
  await herbereken(admin, id)
}

export async function opleveren(admin: Admin, id: string, notitie: unknown, door: Door & { soort: 'medewerker' }) {
  const { wo, ik } = await zichtbaarVoor(admin, id, door.personeelId)
  const fout = magOpleveren(wo, ik)
  if (fout) throw new Error(fout)
  const n = typeof notitie === 'string' && notitie.trim() ? notitie.trim().slice(0, 4000) : null
  await zetStatus(admin, wo, 'opgeleverd', { opgeleverd_op: nu(), opgeleverd_door: door.naam, oplever_notitie: n })
  await event(admin, id, 'opgeleverd', n ? `Opgeleverd door ${door.naam}: ${n}` : `Opgeleverd door ${door.naam}.`, door)
  await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `Opgeleverd: ${wo.titel}`, tekst: `${door.naam} leverde op.${n ? ` ${n}` : ''}`, link: LINK_ADMIN(id) })
  await rondProjectAf(admin, { ...wo, status: 'opgeleverd' }, door)
}

/** De projectkaart op Afgerond zodra elke werkopdracht van die kaart klaar is (instelling). */
async function rondProjectAf(admin: Admin, wo: WoRij, door: Door) {
  if (!wo.opdracht_id) return
  // Een gevolg van het opleveren: is de instelling even niet te lezen, dan blijft de kaart staan (goedkeuren kijkt opnieuw).
  const instelling = await instellingen(admin).then((i) => i.project_afronden, () => false)
  const { data } = await admin.from('werkopdrachten').select('id, status').eq('opdracht_id', wo.opdracht_id).is('verwijderd_op', null)
  const alle = ((data ?? []) as { id: string; status: WoStatus }[]).map((w) => (w.id === wo.id ? { ...w, status: wo.status } : w))
  if (!projectAfronden(alle, instelling)) return
  const { data: kaart } = await admin.from('opdrachten').select('status').eq('id', wo.opdracht_id).maybeSingle()
  const status = (kaart as { status?: string } | null)?.status
  if (!status || status === 'afgerond' || status === 'betaald' || status === 'geannuleerd' || status === 'geen_interesse') return
  // Eerst onthouden waar de kaart stond (Terugsturen zet ze daar terug), dan pas de kaart zelf.
  const { error: e1 } = await admin.from('werkopdrachten').update({ project_vorige_status: status }).eq('id', wo.id)
  const { error: e2 } = e1 ? { error: e1 } : await admin.from('opdrachten').update({ status: 'afgerond', status_bron: 'werkopdracht', status_gewijzigd_op: nu(), afgerond_op: nu(), updated_at: nu() }).eq('id', wo.opdracht_id)
  if (e2) { console.error('[werkopdracht:project]', e2.message); return }
  await projectNotitie(admin, wo.opdracht_id, `Afgerond: werkopdracht "${wo.titel}" is opgeleverd door ${door.naam}.`)
  await event(admin, wo.id, 'project', 'De projectkaart staat nu op Afgerond.', null)
}

async function projectNotitie(admin: Admin, opdrachtId: string, tekst: string) {
  await admin.from('opdracht_notities').insert({ opdracht_id: opdrachtId, soort: 'systeem', tekst: tekst.slice(0, 4000), auteur_naam: 'Werkopdrachten' })
}

// ── Fases ────────────────────────────────────────────────────────────────────

export async function fase(admin: Admin, woId: string, b: Record<string, unknown>, door: Door & { soort: 'team' }) {
  await leesWo(admin, woId)
  const actie = String(b.fase_actie ?? '')
  if (actie === 'nieuw') {
    const naam = typeof b.naam === 'string' ? b.naam.trim().slice(0, 120) : ''
    if (naam.length < 2) throw new Error('Geef de fase een naam.')
    const { count, error: telFout } = await admin.from('werkopdracht_fases').select('id', { count: 'exact', head: true }).eq('werkopdracht_id', woId)
    nietTeLezen(telFout) // anders stond de nieuwe fase vooraan
    await bewaard(admin.from('werkopdracht_fases').insert({ werkopdracht_id: woId, naam, volgorde: count ?? 0, deadline: typeof b.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.deadline) ? b.deadline : null }))
    await event(admin, woId, 'fase', `Fase erbij: ${naam}.`, door)
    return
  }
  const id = String(b.fase_id ?? '')
  const { data, error: leesFout } = await admin.from('werkopdracht_fases').select('id, naam, klaar_op').eq('id', id).eq('werkopdracht_id', woId).maybeSingle()
  nietTeLezen(leesFout)
  const f = data as { id: string; naam: string; klaar_op: string | null } | null
  if (!f) throw new Error('Fase niet gevonden.')
  if (actie === 'klaar') {
    const klaar = b.klaar !== false
    await bewaard(admin.from('werkopdracht_fases').update({ klaar_op: klaar ? nu() : null }).eq('id', id))
    await event(admin, woId, 'fase', klaar ? `Fase klaar: ${f.naam}.` : `Fase weer open: ${f.naam}.`, door)
  } else if (actie === 'wijzig') {
    const patch: Record<string, unknown> = {}
    if (typeof b.naam === 'string' && b.naam.trim().length >= 2) patch.naam = b.naam.trim().slice(0, 120)
    if ('deadline' in b) patch.deadline = typeof b.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.deadline) ? b.deadline : null
    if (typeof b.volgorde === 'number') patch.volgorde = Math.round(b.volgorde)
    await bewaard(admin.from('werkopdracht_fases').update(patch).eq('id', id))
  } else if (actie === 'verwijder') {
    await bewaard(admin.from('werkopdracht_fases').delete().eq('id', id))
    await event(admin, woId, 'fase', `Fase weg: ${f.naam} (de taken blijven).`, door)
  } else throw new Error('Onbekende actie.')
}

// ── Taken ────────────────────────────────────────────────────────────────────

export async function taak(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  const team = door.soort === 'team'
  let geaccepteerd = true
  if (!team) {
    const { wo, ik } = await zichtbaarVoor(admin, woId, door.personeelId)
    geaccepteerd = ik.status === 'geaccepteerd'
    if (wo.status === 'afgerond' || wo.status === 'geannuleerd') throw new Error('Deze opdracht is afgesloten.')
  } else await leesWo(admin, woId)
  const nakijken = !team && b.status === 'klaar' && (await instellingen(admin)).taken_nakijken
  const actie = String(b.taak_actie ?? '')
  if (actie === 'nieuw') {
    if (!team && !geaccepteerd) throw new Error('Accepteer de opdracht eerst.')
    const c = controleerTaak(b)
    if (!c.ok) throw new Error(c.fout)
    const personeel = team ? (typeof b.personeel_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.personeel_id) ? b.personeel_id : null) : door.personeelId
    const faseId = typeof b.fase_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.fase_id) ? b.fase_id : null
    const { ok: _ok, ...velden } = c
    void _ok
    const { data, error } = await admin.from('werkopdracht_taken').insert({ werkopdracht_id: woId, ...velden, personeel_id: personeel, fase_id: faseId, volgorde: Date.now() / 1000, gemaakt_door: door.naam }).select('id').single()
    if (error) throw new Error(error.message)
    await event(admin, woId, 'taak', `Taak erbij: ${c.titel}.`, door)
    return { id: (data as { id: string }).id }
  }
  const id = String(b.taak_id ?? '')
  const { data, error: leesFout } = await admin.from('werkopdracht_taken').select('id, titel, beschrijving, status, personeel_id, deadline, geschatte_min, fase_id').eq('id', id).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  const t = data as { id: string; titel: string; beschrijving: string | null; status: TaakStatus; personeel_id: string | null; deadline: string | null; geschatte_min: number | null; fase_id: string | null } | null
  if (!t) throw new Error('Taak niet gevonden.')
  if (actie === 'verplaats') {
    if (!isTaakStatus(b.status)) throw new Error('Onbekende kolom.')
    const naar = b.status
    const fout = magTaakVerplaatsen(t, naar, team ? { team: true } : { team: false, personeel_id: door.personeelId, geaccepteerd, nakijken })
    if (fout) throw new Error(fout)
    const patch: Record<string, unknown> = { status: naar, updated_at: nu(), klaar_op: naar === 'klaar' ? nu() : null }
    if (typeof b.volgorde === 'number') patch.volgorde = b.volgorde
    // Wie een taak zonder eigenaar oppakt, wordt de eigenaar.
    if (!team && !t.personeel_id && naar !== 'te_doen') patch.personeel_id = door.personeelId
    await bewaard(admin.from('werkopdracht_taken').update(patch).eq('id', id))
    if (naar !== t.status) {
      const label = { te_doen: 'Te doen', bezig: 'Bezig', ter_controle: 'Ter controle', klaar: 'Klaar' }[naar]
      await event(admin, woId, 'taak', `${t.titel} → ${label}.`, door)
      if (!team && naar === 'ter_controle') await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `Ter controle: ${t.titel}`, tekst: `${door.naam} vraagt om na te kijken.`, link: LINK_ADMIN(woId), sleutel: `wo-controle:${id}:${Date.now()}` })
    }
    return { id }
  }
  if (actie === 'wijzig') {
    if (!team && !geaccepteerd) throw new Error('Accepteer de opdracht eerst.')
    if (!team && t.personeel_id && t.personeel_id !== door.personeelId) throw new Error('Deze taak hoort bij een collega.')
    // Enkel wat je aanpaste komt mee; de rest blijft zoals de taak nu bewaard staat.
    const c = controleerTaak({ ...t, ...b })
    if (!c.ok) throw new Error(c.fout)
    const patch: Record<string, unknown> = { titel: c.titel, beschrijving: c.beschrijving, updated_at: nu() }
    if (team) {
      patch.deadline = c.deadline; patch.geschatte_min = c.geschatte_min
      if ('personeel_id' in b) patch.personeel_id = typeof b.personeel_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.personeel_id) ? b.personeel_id : null
      if ('fase_id' in b) patch.fase_id = typeof b.fase_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.fase_id) ? b.fase_id : null
    }
    await bewaard(admin.from('werkopdracht_taken').update(patch).eq('id', id))
    return { id }
  }
  if (actie === 'verwijder') {
    if (!team) throw new Error('Enkel het team haalt een taak weg.')
    await bewaard(admin.from('werkopdracht_taken').update({ verwijderd_op: nu() }).eq('id', id))
    await event(admin, woId, 'taak', `Taak weg: ${t.titel}.`, door)
    return { id }
  }
  throw new Error('Onbekende actie.')
}

// ── Uren ─────────────────────────────────────────────────────────────────────

export async function uren(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  const actie = String(b.uren_actie ?? 'noteer')
  if (actie === 'verwijder') {
    // Na de goedkeuring liggen de uren vast; het team kan nog altijd een foute regel weghalen.
    if (door.soort === 'medewerker' && (await zichtbaarVoor(admin, woId, door.personeelId)).wo.status === 'afgerond') throw new Error('Deze opdracht is afgesloten.')
    const { data, error: leesFout } = await admin.from('werkopdracht_uren').select('id, personeel_id, created_at').eq('id', String(b.uur_id ?? '')).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
    nietTeLezen(leesFout)
    const u = data as { id: string; personeel_id: string; created_at: string } | null
    if (!u) throw new Error('Niet gevonden.')
    if (door.soort === 'medewerker' && (u.personeel_id !== door.personeelId || Date.now() - Date.parse(u.created_at) > 7 * 86_400_000)) throw new Error('Enkel je eigen uren van de voorbije week haal je weg.')
    await bewaard(admin.from('werkopdracht_uren').update({ verwijderd_op: nu() }).eq('id', u.id))
    return
  }
  if (door.soort !== 'medewerker') throw new Error('Uren noteert de medewerker zelf.')
  const { wo, ik } = await zichtbaarVoor(admin, woId, door.personeelId)
  if (ik.status !== 'geaccepteerd') throw new Error('Accepteer de opdracht eerst.')
  if (wo.status === 'afgerond' || wo.status === 'geannuleerd') throw new Error('Deze opdracht is afgesloten.')
  const c = controleerUren(b, vandaag())
  if (!c.ok) throw new Error(c.fout)
  const taakId = typeof b.taak_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.taak_id) ? b.taak_id : null
  const { error } = await admin.from('werkopdracht_uren').insert({ werkopdracht_id: woId, taak_id: taakId, personeel_id: door.personeelId, datum: c.datum, minuten: c.minuten, wat: c.wat, door_naam: door.naam })
  if (error) throw new Error(error.message)
}

// ── Bestanden ────────────────────────────────────────────────────────────────

async function eisMagBestanden(admin: Admin, woId: string, personeelId: string) {
  const { wo, ik } = await zichtbaarVoor(admin, woId, personeelId)
  const fout = magBestanden(wo, ik)
  if (fout) throw new Error(fout)
}

export async function bestandLink(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  if (door.soort === 'medewerker') await eisMagBestanden(admin, woId, door.personeelId)
  else await leesWo(admin, woId)
  const fout = controleerBestand(b.naam, b.grootte)
  if (fout) throw new Error(fout)
  const pad = `${woId}/${crypto.randomUUID()}/${veiligeNaam(String(b.naam))}`
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
  return { pad, token: data.token, bucket: BUCKET }
}

export async function bestandBewaar(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  if (door.soort === 'medewerker') await eisMagBestanden(admin, woId, door.personeelId)
  const pad = typeof b.pad === 'string' && new RegExp(`^${woId}/[0-9a-f-]{36}/[^/]+$`, 'i').test(b.pad) ? b.pad : null
  if (!pad) throw new Error('Laad het bestand eerst op.')
  const map = pad.split('/').slice(0, 2).join('/')
  const { data: lijst } = await admin.storage.from(BUCKET).list(map, { limit: 5 })
  const bestand = (lijst ?? []).find((f) => `${map}/${f.name}` === pad)
  if (!bestand) throw new Error('Het bestand is niet (volledig) opgeladen. Probeer opnieuw.')
  const naam = typeof b.naam === 'string' && b.naam.trim() ? b.naam.trim().slice(0, 200) : pad.split('/').pop()!
  const { error } = await admin.from('werkopdracht_bestanden').insert({
    werkopdracht_id: woId, pad, naam, type: typeof b.type === 'string' ? b.type.slice(0, 120) : null,
    grootte: Number((bestand.metadata as { size?: number } | null)?.size ?? b.grootte) || null,
    van: door.soort, door_naam: door.naam, personeel_id: door.soort === 'medewerker' ? door.personeelId : null,
    intern: door.soort === 'team' && b.intern === true, bij_oplevering: b.bij_oplevering === true,
    taak_id: typeof b.taak_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.taak_id) ? b.taak_id : null,
    update_id: await eigenUpdate(admin, woId, b.update_id, door),
  })
  if (error) throw new Error(error.message)
  // Bestanden bij een update staan al in die update; geen aparte regel in de tijdlijn.
  if (!b.update_id) await event(admin, woId, 'bestand', `Bestand: ${naam}.`, door)
}

/** Een update van deze werkopdracht waar deze persoon iets aan mag hangen (de medewerker enkel aan de zijne). */
async function eigenUpdate(admin: Admin, woId: string, updateId: unknown, door: Door): Promise<string | null> {
  if (typeof updateId !== 'string' || !/^[0-9a-f-]{36}$/i.test(updateId)) return null
  const { data, error: dataLeesfout } = await admin.from('werkopdracht_updates').select('id, personeel_id, van').eq('id', updateId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(dataLeesfout)
  const u = data as { id: string; personeel_id: string | null; van: string } | null
  if (!u) throw new Error('Die update bestaat niet meer.')
  if (door.soort === 'medewerker' ? u.personeel_id !== door.personeelId : u.van !== 'team') throw new Error('Je voegt enkel bestanden toe aan je eigen update.')
  return u.id
}

export async function bestandUrl(admin: Admin, woId: string, bestandId: string, door: Door, download: boolean): Promise<string> {
  if (door.soort === 'medewerker') await zichtbaarVoor(admin, woId, door.personeelId)
  const { data, error: dataLeesfout } = await admin.from('werkopdracht_bestanden').select('pad, naam, intern').eq('id', bestandId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(dataLeesfout)
  const f = data as { pad: string; naam: string; intern: boolean } | null
  if (!f || (door.soort === 'medewerker' && f.intern)) throw new Error('Niet gevonden.')
  const { data: link, error } = await admin.storage.from(BUCKET).createSignedUrl(f.pad, 300, download ? { download: f.naam } : undefined)
  if (error && !isEchtWeg(error)) throw new Error(BESTAND_HAPERT)
  if (!link?.signedUrl) throw new Error('Niet gevonden.')
  return link.signedUrl
}

export async function bestandWeg(admin: Admin, woId: string, bestandId: string, door: Door) {
  if (door.soort === 'medewerker') await eisMagBestanden(admin, woId, door.personeelId)
  const { data, error: dataLeesfout } = await admin.from('werkopdracht_bestanden').select('id, naam, van, personeel_id').eq('id', bestandId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(dataLeesfout)
  const f = data as { id: string; naam: string; van: string; personeel_id: string | null } | null
  if (!f) throw new Error('Niet gevonden.')
  if (door.soort === 'medewerker' && f.personeel_id !== door.personeelId) throw new Error('Enkel je eigen bestanden haal je weg.')
  await bewaard(admin.from('werkopdracht_bestanden').update({ verwijderd_op: nu() }).eq('id', f.id))
  await event(admin, woId, 'bestand', `Bestand weg: ${f.naam}.`, door)
}

export async function bestandIntern(admin: Admin, woId: string, bestandId: string, intern: boolean) {
  await bewaard(admin.from('werkopdracht_bestanden').update({ intern }).eq('id', bestandId).eq('werkopdracht_id', woId).eq('van', 'team'))
}

// ── Links bij de briefing ────────────────────────────────────────────────────

export async function zetLinks(admin: Admin, woId: string, links: unknown, door: Door & { soort: 'team' }, gezien?: unknown) {
  const wo = await leesWo(admin, woId)
  // Enkel wat jij toevoegde of weghaalde: een link die een collega er intussen bij zette, blijft staan.
  const nieuw = controleerLinks(opNieuwste(controleerLinks(links), gezien, wo.links ?? []))
  const { error } = await admin.from('werkopdrachten').update({ links: nieuw, updated_at: nu(), versie: wo.versie + 1 }).eq('id', woId)
  if (error) throw new Error(error.message)
  const erbij = nieuw.filter((l) => !(wo.links ?? []).some((o) => o.url === l.url))
  if (erbij.length) {
    await event(admin, woId, 'link', `Link erbij: ${erbij.map((l) => l.titel ?? l.url).join(', ')}.`, door)
    if (WO_STATUS[wo.status].medewerkerZiet && wo.status !== 'afgerond') {
      const mensen = (await mensenOfNiemand(admin, woId)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id)
      await meldMedewerkers(admin, wo, mensen, `Nieuwe link bij ${wo.titel}`, erbij.map((l) => l.titel ?? l.url).join(', ').slice(0, 300), `wo-link:${woId}:${Math.floor(Date.now() / 7_200_000)}`)
    }
  }
}

// ── Updates: tussentijds werk, notities per fase, feedback ───────────────────

async function leesUpdate(admin: Admin, woId: string, updateId: unknown): Promise<UpdateRij> {
  if (typeof updateId !== 'string' || !/^[0-9a-f-]{36}$/i.test(updateId)) throw new Error('Update niet gevonden.')
  const { data, error: leesFout } = await admin.from('werkopdracht_updates').select(UPDATE_KOLOMMEN).eq('id', updateId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new Error('Update niet gevonden.')
  return data as unknown as UpdateRij
}

/**
 * Updates: de medewerker deelt tussentijds werk of een notitie (bij een fase),
 * met bestanden en links, en vraagt eventueel feedback. Het team antwoordt
 * (Goed zo, ga verder / Aanpassen) en beide kanten krijgen een melding.
 */
export async function update(admin: Admin, woId: string, b: Record<string, unknown>, door: Door): Promise<{ id: string }> {
  const actie = String(b.update_actie ?? '')
  let wo: WoRij
  if (door.soort === 'medewerker') {
    const z = await zichtbaarVoor(admin, woId, door.personeelId)
    if (z.ik.status !== 'geaccepteerd') throw new Error('Accepteer de opdracht eerst.')
    if (z.wo.status === 'afgerond' || z.wo.status === 'geannuleerd') throw new Error('Deze opdracht is afgesloten.')
    wo = z.wo
  } else wo = await leesWo(admin, woId)
  const mensenVoorMelding = async () => (await mensenOfNiemand(admin, woId)).filter((m) => m.status === 'geaccepteerd').map((m) => m.personeel_id)

  if (actie === 'nieuw') {
    if (wo.status === 'afgerond' || wo.status === 'geannuleerd') throw new Error('Deze opdracht is afgesloten.')
    const c = controleerUpdate(b)
    if (!c.ok) throw new Error(c.fout)
    let faseId: string | null = null
    if (typeof b.fase_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.fase_id)) {
      const f = rijOfFout(await admin.from('werkopdracht_fases').select('id').eq('id', b.fase_id).eq('werkopdracht_id', woId).maybeSingle())
      faseId = (f as { id: string } | null)?.id ?? null
    }
    const { data, error } = await admin.from('werkopdracht_updates').insert({
      werkopdracht_id: woId, fase_id: faseId, van: door.soort, personeel_id: door.soort === 'medewerker' ? door.personeelId : null,
      door_naam: door.naam, tekst: c.tekst, links: c.links, feedback: c.feedback ? 'gevraagd' : null,
    }).select('id').single()
    if (error) throw new Error(error.message)
    const id = (data as { id: string }).id
    const kort = (c.tekst ?? c.links.map((l) => l.titel ?? l.url).join(', ')).slice(0, 300)
    await event(admin, woId, 'update', `${c.feedback ? 'Feedback gevraagd' : 'Update'}${door.soort === 'medewerker' ? ` van ${door.naam}` : ''}: ${kort}`, door)
    if (door.soort === 'medewerker') {
      await meld(admin, c.feedback
        ? { personeel_id: null, event: 'werkopdracht_team', titel: `Feedback gevraagd: ${wo.titel}`, tekst: `${door.naam}: ${kort}`, link: LINK_ADMIN(woId), sleutel: `wo-feedback:${id}` }
        : { personeel_id: null, event: 'werkopdracht_team', titel: `Update van ${door.naam}: ${wo.titel}`, tekst: kort, link: LINK_ADMIN(woId), sleutel: `wo-update:${woId}:${Math.floor(Date.now() / 3_600_000)}` })
    } else if (WO_STATUS[wo.status].medewerkerZiet) {
      await meldMedewerkers(admin, wo, await mensenVoorMelding(), `Update over ${wo.titel}`, kort)
    }
    return { id }
  }

  const u = await leesUpdate(admin, woId, b.update_id)
  if (actie === 'reactie') {
    const c = controleerReactie(b, door.soort === 'team')
    if (!c.ok) throw new Error(c.fout)
    const r: Reactie = { van: door.soort, door_naam: door.naam, tekst: c.tekst, oordeel: c.oordeel, op: nu() }
    // Voorwaardelijk op wat we lazen: twee reacties tegelijk blijven allebei staan.
    let huidig = u
    for (let poging = 0; ; poging++) {
      const na = naReactie(huidig, { van: r.van, oordeel: r.oordeel ?? null })
      const { data, error } = await admin.from('werkopdracht_updates').update({ reacties: [...(huidig.reacties ?? []), r].slice(-100), feedback: na.feedback, oordeel: na.oordeel, updated_at: nu() }).eq('id', u.id).eq('updated_at', huidig.updated_at).select('id')
      if (error) throw new Error(error.message)
      if (data?.length) break
      if (poging >= 3) throw new Error('Reageren lukte net niet. Probeer het opnieuw.')
      huidig = await leesUpdate(admin, woId, u.id)
    }
    if (door.soort === 'team') {
      const naar = u.personeel_id ? [u.personeel_id] : await mensenVoorMelding()
      const kop = c.oordeel === 'goed' ? 'Goed zo, ga verder' : c.oordeel === 'aanpassen' ? 'Aanpassen' : 'Reactie'
      await event(admin, woId, 'feedback', `${kop}: ${c.tekst}`.slice(0, 600), door)
      await meldMedewerkers(admin, wo, naar, `${kop}: ${wo.titel}`, c.tekst.slice(0, 300))
    } else {
      await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} reageerde: ${wo.titel}`, tekst: c.tekst.slice(0, 300), link: LINK_ADMIN(woId) })
    }
    return { id: u.id }
  }
  if (actie === 'feedback') {
    // Feedback (opnieuw) vragen op een eigen update.
    if (door.soort !== 'medewerker' || u.personeel_id !== door.personeelId) throw new Error('Feedback vraag je op je eigen update.')
    await bewaard(admin.from('werkopdracht_updates').update({ feedback: 'gevraagd', updated_at: nu() }).eq('id', u.id))
    await event(admin, woId, 'update', `Feedback gevraagd door ${door.naam}.`, door)
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `Feedback gevraagd: ${wo.titel}`, tekst: `${door.naam}: ${(u.tekst ?? '').slice(0, 280)}`, link: LINK_ADMIN(woId), sleutel: `wo-feedback:${u.id}:${Date.now()}` })
    return { id: u.id }
  }
  if (actie === 'verwijder') {
    if (door.soort === 'medewerker' && u.personeel_id !== door.personeelId) throw new Error('Enkel je eigen updates haal je weg.')
    await bewaard(admin.from('werkopdracht_updates').update({ verwijderd_op: nu() }).eq('id', u.id))
    await event(admin, woId, 'update', 'Update weggehaald (de bestanden blijven bij Bestanden).', door)
    return { id: u.id }
  }
  throw new Error('Onbekende actie.')
}

// ── Berichten ────────────────────────────────────────────────────────────────

export async function bericht(admin: Admin, woId: string, tekst: unknown, door: Door, intern = false) {
  const t = typeof tekst === 'string' ? tekst.trim().slice(0, 4000) : ''
  if (t.length < 1) throw new Error('Schrijf een bericht.')
  let wo: WoRij
  if (door.soort === 'medewerker') wo = (await zichtbaarVoor(admin, woId, door.personeelId)).wo
  else wo = await leesWo(admin, woId)
  if (!(await event(admin, woId, intern && door.soort === 'team' ? 'intern' : 'bericht', t, door))) throw new Error('Je bericht kon niet bewaard worden. Probeer het opnieuw.')
  if (intern) return
  if (door.soort === 'team') {
    if (WO_STATUS[wo.status].medewerkerZiet) await meldMedewerkers(admin, wo, (await mensenOfNiemand(admin, woId)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id), `Bericht over ${wo.titel}`, t.slice(0, 300))
  } else {
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} over ${wo.titel}`, tekst: t.slice(0, 300), link: LINK_ADMIN(woId) })
  }
}

// ── Voor de projectkaart en het Command Center ───────────────────────────────

/** Werkopdrachten bij een projectkaart (voor het kaartvenster). */
export async function bijProject(admin: Admin, opdrachtId: string, vast: WoVast = null) {
  return (await overzicht(admin, { opdrachtId, vast })).werkopdrachten
}

/** Op te volgen: niet geaccepteerd na x dagen, opgeleverd en nog niet goedgekeurd, deadline voorbij, geweigerd. */
export async function opTeVolgen(admin: Admin, vast: WoVast = null): Promise<{ id: string; titel: string; reden: string; sinds: string | null; dringend: boolean }[]> {
  const dagen = (await instellingen(admin, true)).antwoord_dagen
  const [{ werkopdrachten }, { data: vragen }] = await Promise.all([
    overzicht(admin, { vast }),
    admin.from('werkopdracht_updates').select('werkopdracht_id, door_naam, created_at, updated_at').eq('feedback', 'gevraagd').is('verwijderd_op', null).order('updated_at', { ascending: true }).limit(200),
  ])
  const uit: { id: string; titel: string; reden: string; sinds: string | null; dringend: boolean }[] = []
  const nuMs = Date.now()
  // Feedback gevraagd: na een dag zonder antwoord dringend.
  const titelVan = new Map(werkopdrachten.map((w) => [w.id, w.titel]))
  const gezien = new Set<string>()
  for (const v of (vragen ?? []) as { werkopdracht_id: string; door_naam: string | null; updated_at: string }[]) {
    if (gezien.has(v.werkopdracht_id) || !titelVan.has(v.werkopdracht_id)) continue
    gezien.add(v.werkopdracht_id)
    uit.push({ id: v.werkopdracht_id, titel: titelVan.get(v.werkopdracht_id)!, reden: `${v.door_naam ?? 'De medewerker'} vraagt feedback op tussentijds werk`, sinds: v.updated_at, dringend: nuMs - Date.parse(v.updated_at) > 86_400_000 })
  }
  for (const w of werkopdrachten) {
    if (w.status === 'opgeleverd') uit.push({ id: w.id, titel: w.titel, reden: `Opgeleverd door ${w.opgeleverd_door ?? 'de medewerker'}: nakijken en goedkeuren`, sinds: w.opgeleverd_op, dringend: false })
    else if (w.status === 'geweigerd') uit.push({ id: w.id, titel: w.titel, reden: 'Geweigerd: geef de opdracht aan iemand anders', sinds: w.updated_at, dringend: true })
    else if (w.status === 'aangeboden' && w.aangeboden_op && nuMs - Date.parse(w.aangeboden_op) > dagen * 86_400_000) uit.push({ id: w.id, titel: w.titel, reden: 'Nog niet geaccepteerd', sinds: w.aangeboden_op, dringend: false })
    else if (w.status === 'bezig' && w.deadline_op && Date.parse(w.deadline_op) < nuMs) uit.push({ id: w.id, titel: w.titel, reden: 'Deadline voorbij, nog niet opgeleverd', sinds: w.deadline_op, dringend: true })
  }
  return uit
}

export { isWoStatus }
