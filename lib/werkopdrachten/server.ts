import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { meld } from '@/lib/personeel/server'
import { leesWerking } from '@/lib/werking/instellingen'
import {
  WO_STATUS, statusUitMensen, magBeslissen, controleerWeigering, magOpleveren, projectAfronden, magTaakVerplaatsen,
  controleerTaak, controleerWerkopdracht, controleerUren, controleerBestand, veiligeNaam, isTaakStatus, voorMedewerker, isWoStatus,
  type WoStatus, type Persoon, type TaakStatus,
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
/** De instellingen van Werking → Werkopdrachten. */
async function instellingen(admin: Admin) {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  return leesWerking((data as { value?: unknown } | null)?.value).werkopdrachten
}

export type Door = { soort: 'team'; naam: string; userId: string } | { soort: 'medewerker'; naam: string; personeelId: string }

const WO_KOLOMMEN = 'id, titel, client_id, opdracht_id, contract_id, bedrijf, status, prioriteit, briefing, briefing_json, doel, deliverables, werkwijze, start_op, deadline_op, geschatte_uren, verantwoordelijke, interne_notitie, aangemaakt_door, aangeboden_op, opgeleverd_op, opgeleverd_door, oplever_notitie, afgerond_op, afgerond_door, project_vorige_status, verwijderd_op, versie, created_at, updated_at'
export type WoRij = {
  id: string; titel: string; client_id: string | null; opdracht_id: string | null; contract_id: string | null; bedrijf: string | null
  status: WoStatus; prioriteit: string; briefing: string | null; briefing_json: unknown; doel: string | null; deliverables: string | null; werkwijze: string | null
  start_op: string | null; deadline_op: string | null; geschatte_uren: number | null; verantwoordelijke: string | null; interne_notitie: string | null
  aangemaakt_door: string | null; aangeboden_op: string | null; opgeleverd_op: string | null; opgeleverd_door: string | null; oplever_notitie: string | null
  afgerond_op: string | null; afgerond_door: string | null; project_vorige_status: string | null; verwijderd_op: string | null; versie: number; created_at: string; updated_at: string
}
type MensRij = { id: string; werkopdracht_id: string; personeel_id: string; status: Persoon['status']; reden: string | null; beslist_op: string | null }
type TaakRij = { id: string; werkopdracht_id: string; fase_id: string | null; titel: string; beschrijving: string | null; status: TaakStatus; personeel_id: string | null; deadline: string | null; geschatte_min: number | null; volgorde: number; klaar_op: string | null; gemaakt_door: string | null; created_at: string }
type FaseRij = { id: string; werkopdracht_id: string; naam: string; volgorde: number; deadline: string | null; klaar_op: string | null }
type BestandRij = { id: string; werkopdracht_id: string; taak_id: string | null; naam: string; pad: string; type: string | null; grootte: number | null; van: 'team' | 'medewerker'; door_naam: string | null; personeel_id: string | null; intern: boolean; bij_oplevering: boolean; created_at: string }
type UurRij = { id: string; werkopdracht_id: string; taak_id: string | null; personeel_id: string; datum: string; minuten: number; wat: string; door_naam: string | null; created_at: string }
type EventRij = { id: string; werkopdracht_id: string; soort: string; tekst: string; van: 'team' | 'medewerker' | 'systeem'; door_naam: string | null; personeel_id: string | null; created_at: string }

export type MensInfo = { id: string; voornaam: string; achternaam: string | null; functie: string | null; foto: string | null }

async function mensenInfo(admin: Admin, ids: string[]): Promise<Record<string, MensInfo>> {
  const uniek = [...new Set(ids.filter(Boolean))]
  if (!uniek.length) return {}
  const { data } = await admin.from('personeel').select('id, voornaam, achternaam, functie, profielfoto_pad').in('id', uniek)
  const rijen = (data ?? []) as { id: string; voornaam: string; achternaam: string | null; functie: string | null; profielfoto_pad: string | null }[]
  const metFoto = rijen.filter((r) => r.profielfoto_pad)
  const links = metFoto.length ? (await admin.storage.from('personeel').createSignedUrls(metFoto.map((r) => r.profielfoto_pad!), 6 * 3600)).data ?? [] : []
  const foto = new Map(metFoto.map((r, i) => [r.id, links[i]?.signedUrl ?? null]))
  return Object.fromEntries(rijen.map((r) => [r.id, { id: r.id, voornaam: r.voornaam, achternaam: r.achternaam, functie: r.functie, foto: foto.get(r.id) ?? null }]))
}

/** Medewerkers die een opdracht kunnen krijgen: actief, met een login. */
export async function kiesbareMedewerkers(admin: Admin): Promise<MensInfo[]> {
  const { data } = await admin.from('personeel').select('id').eq('actief', true).not('auth_user_id', 'is', null)
  const info = await mensenInfo(admin, ((data ?? []) as { id: string }[]).map((r) => r.id))
  return Object.values(info).sort((a, b) => a.voornaam.localeCompare(b.voornaam))
}

async function event(admin: Admin, woId: string, soort: string, tekst: string, door: Door | null) {
  await admin.from('werkopdracht_events').insert({
    werkopdracht_id: woId, soort, tekst: tekst.slice(0, 4000),
    van: door ? door.soort : 'systeem', door_naam: door?.naam ?? null, personeel_id: door?.soort === 'medewerker' ? door.personeelId : null,
  })
}

async function leesWo(admin: Admin, id: string): Promise<WoRij> {
  const { data, error } = await admin.from('werkopdrachten').select(WO_KOLOMMEN).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Werkopdracht niet gevonden.')
  return data as unknown as WoRij
}
async function leesMensen(admin: Admin, woId: string): Promise<MensRij[]> {
  const { data } = await admin.from('werkopdracht_mensen').select('id, werkopdracht_id, personeel_id, status, reden, beslist_op').eq('werkopdracht_id', woId)
  return (data ?? []) as MensRij[]
}
async function zetStatus(admin: Admin, wo: WoRij, status: WoStatus, extra: Record<string, unknown> = {}) {
  const { error } = await admin.from('werkopdrachten').update({ status, ...extra, updated_at: nu(), versie: wo.versie + 1 }).eq('id', wo.id)
  if (error) throw new Error(error.message)
}
/** Status opnieuw afleiden uit de mensen (na een akkoord, weigering of een wijziging van wie erop staat). */
async function herbereken(admin: Admin, woId: string) {
  const wo = await leesWo(admin, woId)
  const s = statusUitMensen(wo.status, await leesMensen(admin, woId))
  if (s !== wo.status) await zetStatus(admin, wo, s)
}

// ── Lezen ────────────────────────────────────────────────────────────────────

export type WoOverzicht = WoRij & {
  klant: string | null; project: string | null
  mensen: (MensRij & { info: MensInfo | null })[]
  taken: number; klaar: number; teLaatTaken: number; minuten: number
}

export async function overzicht(admin: Admin, opties: { archief?: boolean; opdrachtId?: string; clientId?: string } = {}): Promise<{ werkopdrachten: WoOverzicht[]; medewerkers: MensInfo[]; urenPerPersoon: Record<string, { week: number; maand: number }> }> {
  let q = admin.from('werkopdrachten').select(WO_KOLOMMEN).order('deadline_op', { ascending: true, nullsFirst: false }).limit(500)
  q = opties.archief ? q.not('verwijderd_op', 'is', null) : q.is('verwijderd_op', null)
  if (opties.opdrachtId) q = q.eq('opdracht_id', opties.opdrachtId)
  if (opties.clientId) q = q.eq('client_id', opties.clientId)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const wos = (data ?? []) as unknown as WoRij[]
  const ids = wos.map((w) => w.id)
  const leeg = { data: [] as never[] }
  const maandBegin = `${vandaag().slice(0, 7)}-01`
  const [mensen, taken, uren, klanten, projecten, medewerkers, urenPersoon] = await Promise.all([
    ids.length ? admin.from('werkopdracht_mensen').select('id, werkopdracht_id, personeel_id, status, reden, beslist_op').in('werkopdracht_id', ids) : leeg,
    ids.length ? admin.from('werkopdracht_taken').select('werkopdracht_id, status, deadline').in('werkopdracht_id', ids).is('verwijderd_op', null) : leeg,
    ids.length ? admin.from('werkopdracht_uren').select('werkopdracht_id, minuten').in('werkopdracht_id', ids).is('verwijderd_op', null) : leeg,
    admin.from('clients').select('id, company_name').in('id', [...new Set(wos.map((w) => w.client_id).filter(Boolean) as string[])].concat(['00000000-0000-0000-0000-000000000000'])),
    admin.from('opdrachten').select('id, titel').in('id', [...new Set(wos.map((w) => w.opdracht_id).filter(Boolean) as string[])].concat(['00000000-0000-0000-0000-000000000000'])),
    kiesbareMedewerkers(admin),
    admin.from('werkopdracht_uren').select('personeel_id, minuten, datum').gte('datum', maandBegin < weekBegin() ? maandBegin : weekBegin()).is('verwijderd_op', null),
  ])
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
  fases: FaseRij[]; taken: TaakRij[]; bestanden: BestandRij[]; uren: UurRij[]; events: EventRij[]
  medewerkers: MensInfo[]
}

export async function detail(admin: Admin, id: string): Promise<WoDetail> {
  const wo = await leesWo(admin, id)
  const [mensen, fases, taken, bestanden, uren, events, klant, project, contract, medewerkers] = await Promise.all([
    leesMensen(admin, id),
    admin.from('werkopdracht_fases').select('id, werkopdracht_id, naam, volgorde, deadline, klaar_op').eq('werkopdracht_id', id).order('volgorde'),
    admin.from('werkopdracht_taken').select('id, werkopdracht_id, fase_id, titel, beschrijving, status, personeel_id, deadline, geschatte_min, volgorde, klaar_op, gemaakt_door, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('volgorde').order('created_at'),
    admin.from('werkopdracht_bestanden').select('id, werkopdracht_id, taak_id, naam, pad, type, grootte, van, door_naam, personeel_id, intern, bij_oplevering, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('created_at', { ascending: false }),
    admin.from('werkopdracht_uren').select('id, werkopdracht_id, taak_id, personeel_id, datum, minuten, wat, door_naam, created_at').eq('werkopdracht_id', id).is('verwijderd_op', null).order('datum', { ascending: false }).order('created_at', { ascending: false }),
    admin.from('werkopdracht_events').select('id, werkopdracht_id, soort, tekst, van, door_naam, personeel_id, created_at').eq('werkopdracht_id', id).order('created_at', { ascending: false }).limit(300),
    wo.client_id ? admin.from('clients').select('company_name').eq('id', wo.client_id).maybeSingle() : Promise.resolve({ data: null }),
    wo.opdracht_id ? admin.from('opdrachten').select('id, titel, status').eq('id', wo.opdracht_id).maybeSingle() : Promise.resolve({ data: null }),
    wo.contract_id ? admin.from('contracts').select('id, title, status, signed_at').eq('id', wo.contract_id).maybeSingle() : Promise.resolve({ data: null }),
    kiesbareMedewerkers(admin),
  ])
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
  const { data: mijn } = await admin.from('werkopdracht_mensen').select('werkopdracht_id, status').eq('personeel_id', personeelId)
  const ids = ((mijn ?? []) as { werkopdracht_id: string; status: string }[]).map((m) => m.werkopdracht_id)
  if (!ids.length) return { opdrachten: [] }
  const { werkopdrachten } = await overzicht(admin)
  const mijnStatus = new Map(((mijn ?? []) as { werkopdracht_id: string; status: string }[]).map((m) => [m.werkopdracht_id, m.status]))
  return {
    opdrachten: werkopdrachten
      .filter((w) => ids.includes(w.id) && WO_STATUS[w.status].medewerkerZiet)
      .map((w) => ({ ...voorMedewerker({ ...w, interne_notitie: undefined, project_vorige_status: undefined }), mijnStatus: mijnStatus.get(w.id) ?? 'aangeboden', mensen: w.mensen.map((m) => ({ personeel_id: m.personeel_id, status: m.status, info: m.info })) })),
  }
}

export async function voorMedewerkerDetail(admin: Admin, woId: string, personeelId: string) {
  await zichtbaarVoor(admin, woId, personeelId)
  const d = await detail(admin, woId)
  const instelling = await instellingen(admin)
  const { interne_notitie: _i, project_vorige_status: _p, ...wo } = d.wo
  void _i; void _p
  return {
    wo: voorMedewerker(wo),
    klant: d.klant,
    mensen: d.mensen.map((m) => ({ personeel_id: m.personeel_id, status: m.status, info: m.info })),
    ik: d.mensen.find((m) => m.personeel_id === personeelId)!,
    fases: d.fases, taken: d.taken,
    bestanden: d.bestanden.filter((b) => !b.intern),
    uren: d.uren.filter((u) => u.personeel_id === personeelId),
    totaalMinuten: d.uren.reduce((s, u) => s + u.minuten, 0),
    events: d.events.filter((e) => e.soort !== 'intern'),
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
    const { data } = await admin.from('opdrachten').select('client_id, bedrijf').eq('id', c.w.opdracht_id).maybeSingle()
    const o = data as { client_id: string | null; bedrijf: string | null } | null
    if (!o) throw new Error('Die projectkaart bestaat niet meer.')
    clientId = clientId ?? o.client_id; bedrijf = bedrijf ?? o.bedrijf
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
  if (personen.length) await admin.from('werkopdracht_mensen').insert(personen.map((p) => ({ werkopdracht_id: id, personeel_id: p })))
  // Fases en taken meteen mee (uit het venster Nieuwe werkopdracht).
  const fases = Array.isArray(invoer.fases) ? (invoer.fases as { naam?: unknown; deadline?: unknown }[]).filter((f) => typeof f?.naam === 'string' && String(f.naam).trim()) : []
  if (fases.length) await admin.from('werkopdracht_fases').insert(fases.slice(0, 30).map((f, i) => ({ werkopdracht_id: id, naam: String(f.naam).trim().slice(0, 120), volgorde: i, deadline: typeof f.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.deadline) ? f.deadline : null })))
  await event(admin, id, 'aangemaakt', aanbieden ? 'Werkopdracht aangemaakt en aangeboden.' : 'Werkopdracht aangemaakt als concept.', door)
  if (aanbieden) await meldMedewerkers(admin, { id, titel: c.w.titel }, personen, `Nieuwe opdracht: ${c.w.titel}`, 'Bekijk de briefing en accepteer of weiger de opdracht.', `wo-aangeboden:${id}`)
  return { id }
}

export async function wijzig(admin: Admin, id: string, invoer: Record<string, unknown>, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (typeof invoer.versie === 'number' && invoer.versie !== wo.versie) throw Object.assign(new Error('Iemand anders paste deze opdracht intussen aan. Herlaad de pagina.'), { status: 409 })
  const c = controleerWerkopdracht({ ...wo, ...invoer })
  if (!c.ok) throw new Error(c.fout)
  const patch: Record<string, unknown> = { ...c.w }
  if ('interne_notitie' in invoer) patch.interne_notitie = typeof invoer.interne_notitie === 'string' && invoer.interne_notitie.trim() ? invoer.interne_notitie.trim().slice(0, 4000) : null
  if ('verantwoordelijke' in invoer) patch.verantwoordelijke = typeof invoer.verantwoordelijke === 'string' ? invoer.verantwoordelijke.slice(0, 60) : null
  const { error } = await admin.from('werkopdrachten').update({ ...patch, updated_at: nu(), versie: wo.versie + 1 }).eq('id', id).eq('versie', wo.versie)
  if (error) throw new Error(error.message)
  const gewijzigd: string[] = []
  if (c.w.deadline_op !== wo.deadline_op) gewijzigd.push('de deadline')
  if (c.w.briefing !== wo.briefing || JSON.stringify(c.w.briefing_json) !== JSON.stringify(wo.briefing_json)) gewijzigd.push('de briefing')
  if (gewijzigd.length) {
    // De briefing bewaart vanzelf tijdens het typen: één regel in de tijdlijn per half uur, één melding per twee uur.
    const { data: laatste } = await admin.from('werkopdracht_events').select('created_at').eq('werkopdracht_id', id).eq('soort', 'gewijzigd').order('created_at', { ascending: false }).limit(1).maybeSingle()
    const recent = !!laatste && Date.now() - Date.parse((laatste as { created_at: string }).created_at) < 30 * 60_000
    if (!recent) await event(admin, id, 'gewijzigd', `Aangepast: ${gewijzigd.join(' en ')}.`, door)
    if (WO_STATUS[wo.status].medewerkerZiet && wo.status !== 'afgerond') {
      const mensen = (await leesMensen(admin, id)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id)
      await meldMedewerkers(admin, wo, mensen, `Aangepast: ${wo.titel}`, `We pasten ${gewijzigd.join(' en ')} aan.`, `wo-gewijzigd:${id}:${Math.floor(Date.now() / 7_200_000)}`)
    }
  }
}

/** Wie erop staat: nieuwen krijgen een aanbod (en een melding als de opdracht al aangeboden is), weggehaalden verdwijnen. */
export async function zetMensen(admin: Admin, id: string, personeelIds: string[], door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  const huidig = await leesMensen(admin, id)
  const nieuw = personeelIds.filter((p) => !huidig.some((h) => h.personeel_id === p))
  const weg = huidig.filter((h) => !personeelIds.includes(h.personeel_id))
  if (weg.some((w) => w.status === 'geaccepteerd')) {
    const { count } = await admin.from('werkopdracht_uren').select('id', { count: 'exact', head: true }).eq('werkopdracht_id', id).in('personeel_id', weg.map((w) => w.personeel_id)).is('verwijderd_op', null)
    if (count) throw new Error('Wie al uren noteerde, haal je niet van de opdracht. Hun uren blijven bewaard.')
  }
  if (weg.length) await admin.from('werkopdracht_mensen').delete().in('id', weg.map((w) => w.id))
  if (nieuw.length) await admin.from('werkopdracht_mensen').insert(nieuw.map((p) => ({ werkopdracht_id: id, personeel_id: p })))
  const info = await mensenInfo(admin, [...nieuw, ...weg.map((w) => w.personeel_id)])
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
  await zetStatus(admin, wo, 'afgerond', { afgerond_op: nu(), afgerond_door: door.naam })
  await event(admin, id, 'afgerond', 'Goedgekeurd: de opdracht is afgerond.', door)
  await meldMedewerkers(admin, wo, (await leesMensen(admin, id)).filter((m) => m.status === 'geaccepteerd').map((m) => m.personeel_id), `Goedgekeurd: ${wo.titel}`, 'Je opgeleverde werk is goedgekeurd. Dank je!')
  await rondProjectAf(admin, wo, door)
}

/** Terug naar de medewerker met wat er nog moet gebeuren. Een projectkaart die door deze opdracht afgerond werd, gaat terug. */
export async function terugsturen(admin: Admin, id: string, reden: unknown, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status !== 'opgeleverd' && wo.status !== 'afgerond') throw new Error('Enkel opgeleverd werk stuur je terug.')
  const r = typeof reden === 'string' ? reden.trim().slice(0, 2000) : ''
  if (r.length < 5) throw new Error('Zeg wat er nog moet gebeuren.')
  await zetStatus(admin, wo, 'bezig', { opgeleverd_op: null, afgerond_op: null, afgerond_door: null })
  await event(admin, id, 'terug', `Teruggestuurd: ${r}`, door)
  await meldMedewerkers(admin, wo, (await leesMensen(admin, id)).filter((m) => m.status === 'geaccepteerd').map((m) => m.personeel_id), `Nog werk aan: ${wo.titel}`, r)
  if (wo.opdracht_id && wo.project_vorige_status) {
    const { data } = await admin.from('opdrachten').select('status, status_bron').eq('id', wo.opdracht_id).maybeSingle()
    const o = data as { status: string; status_bron: string | null } | null
    if (o && o.status === 'afgerond' && o.status_bron === 'werkopdracht') {
      await admin.from('opdrachten').update({ status: wo.project_vorige_status, status_bron: 'werkopdracht', status_gewijzigd_op: nu(), afgerond_op: null, updated_at: nu() }).eq('id', wo.opdracht_id)
      await projectNotitie(admin, wo.opdracht_id, `Terug open: werkopdracht "${wo.titel}" werd teruggestuurd naar de medewerker.`)
    }
  }
}

export async function annuleren(admin: Admin, id: string, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  if (wo.status === 'afgerond') throw new Error('Een afgeronde opdracht annuleer je niet meer.')
  await zetStatus(admin, wo, 'geannuleerd')
  await event(admin, id, 'geannuleerd', 'Geannuleerd.', door)
  if (wo.status !== 'concept') await meldMedewerkers(admin, wo, (await leesMensen(admin, id)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id), `Geannuleerd: ${wo.titel}`, 'Deze opdracht gaat niet door.')
}

export async function archiveer(admin: Admin, id: string, weg: boolean, door: Door & { soort: 'team' }) {
  const wo = await leesWo(admin, id)
  await admin.from('werkopdrachten').update({ verwijderd_op: weg ? nu() : null, updated_at: nu(), versie: wo.versie + 1 }).eq('id', id)
  await event(admin, id, 'archief', weg ? 'Naar het archief.' : 'Uit het archief teruggezet.', door)
}

// ── Schrijven: medewerker ────────────────────────────────────────────────────

export async function beslis(admin: Admin, id: string, keuze: 'accepteren' | 'weigeren', reden: unknown, door: Door & { soort: 'medewerker' }) {
  const { wo, ik } = await zichtbaarVoor(admin, id, door.personeelId)
  const fout = magBeslissen(wo, ik)
  if (fout) throw new Error(fout)
  if (keuze === 'weigeren') {
    const c = controleerWeigering(reden)
    if (!c.ok) throw new Error(c.fout)
    await admin.from('werkopdracht_mensen').update({ status: 'geweigerd', reden: c.reden, beslist_op: nu() }).eq('id', ik.id).eq('status', 'aangeboden')
    await event(admin, id, 'geweigerd', `${door.naam} weigerde: ${c.reden}`, door)
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} weigerde: ${wo.titel}`, tekst: c.reden, link: LINK_ADMIN(id) })
  } else {
    await admin.from('werkopdracht_mensen').update({ status: 'geaccepteerd', reden: null, beslist_op: nu() }).eq('id', ik.id).eq('status', 'aangeboden')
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
  const instelling = (await instellingen(admin)).project_afronden
  const { data } = await admin.from('werkopdrachten').select('id, status').eq('opdracht_id', wo.opdracht_id).is('verwijderd_op', null)
  const alle = ((data ?? []) as { id: string; status: WoStatus }[]).map((w) => (w.id === wo.id ? { ...w, status: wo.status } : w))
  if (!projectAfronden(alle, instelling)) return
  const { data: kaart } = await admin.from('opdrachten').select('status').eq('id', wo.opdracht_id).maybeSingle()
  const status = (kaart as { status?: string } | null)?.status
  if (!status || status === 'afgerond' || status === 'betaald' || status === 'geannuleerd' || status === 'geen_interesse') return
  await admin.from('opdrachten').update({ status: 'afgerond', status_bron: 'werkopdracht', status_gewijzigd_op: nu(), afgerond_op: nu(), updated_at: nu() }).eq('id', wo.opdracht_id)
  await admin.from('werkopdrachten').update({ project_vorige_status: status }).eq('id', wo.id)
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
    const { count } = await admin.from('werkopdracht_fases').select('id', { count: 'exact', head: true }).eq('werkopdracht_id', woId)
    await admin.from('werkopdracht_fases').insert({ werkopdracht_id: woId, naam, volgorde: count ?? 0, deadline: typeof b.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.deadline) ? b.deadline : null })
    await event(admin, woId, 'fase', `Fase erbij: ${naam}.`, door)
    return
  }
  const id = String(b.fase_id ?? '')
  const { data } = await admin.from('werkopdracht_fases').select('id, naam, klaar_op').eq('id', id).eq('werkopdracht_id', woId).maybeSingle()
  const f = data as { id: string; naam: string; klaar_op: string | null } | null
  if (!f) throw new Error('Fase niet gevonden.')
  if (actie === 'klaar') {
    const klaar = b.klaar !== false
    await admin.from('werkopdracht_fases').update({ klaar_op: klaar ? nu() : null }).eq('id', id)
    await event(admin, woId, 'fase', klaar ? `Fase klaar: ${f.naam}.` : `Fase weer open: ${f.naam}.`, door)
  } else if (actie === 'wijzig') {
    const patch: Record<string, unknown> = {}
    if (typeof b.naam === 'string' && b.naam.trim().length >= 2) patch.naam = b.naam.trim().slice(0, 120)
    if ('deadline' in b) patch.deadline = typeof b.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.deadline) ? b.deadline : null
    if (typeof b.volgorde === 'number') patch.volgorde = Math.round(b.volgorde)
    await admin.from('werkopdracht_fases').update(patch).eq('id', id)
  } else if (actie === 'verwijder') {
    await admin.from('werkopdracht_fases').delete().eq('id', id)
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
  const nakijken = !team && (await instellingen(admin)).taken_nakijken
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
  const { data } = await admin.from('werkopdracht_taken').select('id, titel, status, personeel_id, deadline, fase_id').eq('id', id).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  const t = data as { id: string; titel: string; status: TaakStatus; personeel_id: string | null; deadline: string | null; fase_id: string | null } | null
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
    await admin.from('werkopdracht_taken').update(patch).eq('id', id)
    if (naar !== t.status) {
      const label = { te_doen: 'Te doen', bezig: 'Bezig', ter_controle: 'Ter controle', klaar: 'Klaar' }[naar]
      await event(admin, woId, 'taak', `${t.titel} → ${label}.`, door)
      if (!team && naar === 'ter_controle') await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `Ter controle: ${t.titel}`, tekst: `${door.naam} vraagt om na te kijken.`, link: LINK_ADMIN(woId), sleutel: `wo-controle:${id}:${Date.now()}` })
    }
    return { id }
  }
  if (actie === 'wijzig') {
    if (!team && t.personeel_id && t.personeel_id !== door.personeelId) throw new Error('Deze taak hoort bij een collega.')
    const c = controleerTaak({ titel: b.titel ?? t.titel, beschrijving: b.beschrijving, deadline: 'deadline' in b ? b.deadline : t.deadline, geschatte_min: b.geschatte_min })
    if (!c.ok) throw new Error(c.fout)
    const patch: Record<string, unknown> = { titel: c.titel, beschrijving: c.beschrijving, updated_at: nu() }
    if (team) {
      patch.deadline = c.deadline; patch.geschatte_min = c.geschatte_min
      if ('personeel_id' in b) patch.personeel_id = typeof b.personeel_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.personeel_id) ? b.personeel_id : null
      if ('fase_id' in b) patch.fase_id = typeof b.fase_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.fase_id) ? b.fase_id : null
    }
    await admin.from('werkopdracht_taken').update(patch).eq('id', id)
    return { id }
  }
  if (actie === 'verwijder') {
    if (!team) throw new Error('Enkel het team haalt een taak weg.')
    await admin.from('werkopdracht_taken').update({ verwijderd_op: nu() }).eq('id', id)
    await event(admin, woId, 'taak', `Taak weg: ${t.titel}.`, door)
    return { id }
  }
  throw new Error('Onbekende actie.')
}

// ── Uren ─────────────────────────────────────────────────────────────────────

export async function uren(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  const actie = String(b.uren_actie ?? 'noteer')
  if (actie === 'verwijder') {
    const { data } = await admin.from('werkopdracht_uren').select('id, personeel_id, created_at').eq('id', String(b.uur_id ?? '')).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
    const u = data as { id: string; personeel_id: string; created_at: string } | null
    if (!u) throw new Error('Niet gevonden.')
    if (door.soort === 'medewerker' && (u.personeel_id !== door.personeelId || Date.now() - Date.parse(u.created_at) > 7 * 86_400_000)) throw new Error('Enkel je eigen uren van de voorbije week haal je weg.')
    await admin.from('werkopdracht_uren').update({ verwijderd_op: nu() }).eq('id', u.id)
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

export async function bestandLink(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  if (door.soort === 'medewerker') {
    const { ik } = await zichtbaarVoor(admin, woId, door.personeelId)
    if (ik.status !== 'geaccepteerd') throw new Error('Accepteer de opdracht eerst.')
  } else await leesWo(admin, woId)
  const fout = controleerBestand(b.naam, b.grootte)
  if (fout) throw new Error(fout)
  const pad = `${woId}/${crypto.randomUUID()}/${veiligeNaam(String(b.naam))}`
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
  return { pad, token: data.token, bucket: BUCKET }
}

export async function bestandBewaar(admin: Admin, woId: string, b: Record<string, unknown>, door: Door) {
  if (door.soort === 'medewerker') await zichtbaarVoor(admin, woId, door.personeelId)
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
  })
  if (error) throw new Error(error.message)
  await event(admin, woId, 'bestand', `Bestand: ${naam}.`, door)
}

export async function bestandUrl(admin: Admin, woId: string, bestandId: string, door: Door, download: boolean): Promise<string> {
  if (door.soort === 'medewerker') await zichtbaarVoor(admin, woId, door.personeelId)
  const { data } = await admin.from('werkopdracht_bestanden').select('pad, naam, intern').eq('id', bestandId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  const f = data as { pad: string; naam: string; intern: boolean } | null
  if (!f || (door.soort === 'medewerker' && f.intern)) throw new Error('Niet gevonden.')
  const { data: link } = await admin.storage.from(BUCKET).createSignedUrl(f.pad, 300, download ? { download: f.naam } : undefined)
  if (!link?.signedUrl) throw new Error('Niet gevonden.')
  return link.signedUrl
}

export async function bestandWeg(admin: Admin, woId: string, bestandId: string, door: Door) {
  const { data } = await admin.from('werkopdracht_bestanden').select('id, naam, van, personeel_id').eq('id', bestandId).eq('werkopdracht_id', woId).is('verwijderd_op', null).maybeSingle()
  const f = data as { id: string; naam: string; van: string; personeel_id: string | null } | null
  if (!f) throw new Error('Niet gevonden.')
  if (door.soort === 'medewerker' && f.personeel_id !== door.personeelId) throw new Error('Enkel je eigen bestanden haal je weg.')
  await admin.from('werkopdracht_bestanden').update({ verwijderd_op: nu() }).eq('id', f.id)
  await event(admin, woId, 'bestand', `Bestand weg: ${f.naam}.`, door)
}

export async function bestandIntern(admin: Admin, woId: string, bestandId: string, intern: boolean) {
  await admin.from('werkopdracht_bestanden').update({ intern }).eq('id', bestandId).eq('werkopdracht_id', woId).eq('van', 'team')
}

// ── Berichten ────────────────────────────────────────────────────────────────

export async function bericht(admin: Admin, woId: string, tekst: unknown, door: Door, intern = false) {
  const t = typeof tekst === 'string' ? tekst.trim().slice(0, 4000) : ''
  if (t.length < 1) throw new Error('Schrijf een bericht.')
  let wo: WoRij
  if (door.soort === 'medewerker') wo = (await zichtbaarVoor(admin, woId, door.personeelId)).wo
  else wo = await leesWo(admin, woId)
  await event(admin, woId, intern && door.soort === 'team' ? 'intern' : 'bericht', t, door)
  if (intern) return
  if (door.soort === 'team') {
    if (WO_STATUS[wo.status].medewerkerZiet) await meldMedewerkers(admin, wo, (await leesMensen(admin, woId)).filter((m) => m.status !== 'geweigerd').map((m) => m.personeel_id), `Bericht over ${wo.titel}`, t.slice(0, 300))
  } else {
    await meld(admin, { personeel_id: null, event: 'werkopdracht_team', titel: `${door.naam} over ${wo.titel}`, tekst: t.slice(0, 300), link: LINK_ADMIN(woId) })
  }
}

// ── Voor de projectkaart en het Command Center ───────────────────────────────

/** Werkopdrachten bij een projectkaart (voor het kaartvenster). */
export async function bijProject(admin: Admin, opdrachtId: string) {
  return (await overzicht(admin, { opdrachtId })).werkopdrachten
}

/** Op te volgen: niet geaccepteerd na x dagen, opgeleverd en nog niet goedgekeurd, deadline voorbij, geweigerd. */
export async function opTeVolgen(admin: Admin): Promise<{ id: string; titel: string; reden: string; sinds: string | null; dringend: boolean }[]> {
  const dagen = (await instellingen(admin)).antwoord_dagen
  const { werkopdrachten } = await overzicht(admin)
  const uit: { id: string; titel: string; reden: string; sinds: string | null; dringend: boolean }[] = []
  const nuMs = Date.now()
  for (const w of werkopdrachten) {
    if (w.status === 'opgeleverd') uit.push({ id: w.id, titel: w.titel, reden: `Opgeleverd door ${w.opgeleverd_door ?? 'de medewerker'}: nakijken en goedkeuren`, sinds: w.opgeleverd_op, dringend: false })
    else if (w.status === 'geweigerd') uit.push({ id: w.id, titel: w.titel, reden: 'Geweigerd: geef de opdracht aan iemand anders', sinds: w.updated_at, dringend: true })
    else if (w.status === 'aangeboden' && w.aangeboden_op && nuMs - Date.parse(w.aangeboden_op) > dagen * 86_400_000) uit.push({ id: w.id, titel: w.titel, reden: 'Nog niet geaccepteerd', sinds: w.aangeboden_op, dringend: false })
    else if (w.status === 'bezig' && w.deadline_op && Date.parse(w.deadline_op) < nuMs) uit.push({ id: w.id, titel: w.titel, reden: 'Deadline voorbij, nog niet opgeleverd', sinds: w.deadline_op, dringend: true })
  }
  return uit
}

export { isWoStatus }
