import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Space, Map as AgMap, Lijst, DocKort, BestandKort, Item, Label, Persoon } from '@/lib/agenda/model'
import { dag } from '@/lib/meetings/model'
import { shootAlsItem, zichtVoorBedrijf, type ShootRij } from '@/lib/agenda/model'
import { persoonVanGebruiker } from '@/lib/agenda/personen-server'
import { klantenVanBedrijf } from '@/lib/bedrijven/afscherming-server'
import { meetingVanVast } from '@/lib/bedrijven/afscherming'
import { vastBedrijf } from '@/lib/team/rollen'
import { getStaffRow } from '@/lib/supabase/server'
import { magActie, rolVanStaff } from '@/lib/instellingen/model'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { lijstOfFout, nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'
import { bestandZichtbaar } from '@/lib/agenda/bijlagen'
import { stopBijLeesfout } from '@/lib/leesfout'
import { mappenOnder } from '@/lib/agenda/container-recht'

type Admin = SupabaseClient

/**
 * Wie ziet wat in de agenda.
 *  · Een space, map of lijst zonder leden ziet iedereen met toegang tot de agenda.
 *  · Met leden (privé in ClickUp, bv. "Zaakvoerders" of "Marco Privé") enkel die leden.
 *  · Met precies één lid is het iemands eigen agenda: die kan ze delen met
 *    collega's (ag_delen), dan zien zij ze ook.
 *  · Een privé-item zien de eigenaar, wie erop staat en wie de eigenaar het deelde.
 *  · Wie op een item staat of het maakte, ziet het altijd.
 * Admins krijgen hier geen uitzondering: privé blijft privé.
 * Wie aan één bedrijf vastzit (`vast`, 2 dec 2026) ziet daarbovenop enkel wat
 * van dat bedrijf is (zichtVoorBedrijf), plus wat van hem is.
 */

export type Kijker = { persoonId: string; userId: string; naam: string; isAdmin: boolean; vast?: string | null; /** Login en het adres in de agenda (kan verschillen). */ emails?: string[] }

export type Zicht = {
  ik: string
  gedeeldMet: Set<string> // eigenaars die hun agenda met mij delen
  spaces: Space[]; mappen: AgMap[]; lijsten: Lijst[]
  leden: Map<string, string[]> // `${soort}:${id}` → personen
  zichtbaar: { spaces: Set<string>; mappen: Set<string>; lijsten: Set<string> }
  /** Vast aan één bedrijf: enkel dat bedrijf. `volledig` = mappen waarvan alles van dat bedrijf is (de rest is enkel een mapje). */
  vast?: string | null
  volledig?: Set<string>
}

export async function kijkerVan(admin: Admin, p: { userId: string; naam: string | null; email: string; isAdmin: boolean }): Promise<Kijker | null> {
  const persoon = await persoonVanGebruiker(admin, p.userId)
  if (!persoon) return null
  let vast: string | null = null
  if (!p.isAdmin) {
    // Niet te lezen is niet hetzelfde als "geen beperking": dan liever een fout dan de agenda van het andere bedrijf.
    const staff = await getStaffRow(p.userId)
    if (!staff) throw new Error(NIET_GELEZEN)
    vast = vastBedrijf(staff.bedrijven ?? null)
  }
  return { persoonId: persoon.id, userId: p.userId, naam: persoon.naam || p.naam || p.email, isAdmin: p.isAdmin, vast, emails: [p.email, persoon.email].filter((e): e is string => !!e) }
}

const NIET_GELEZEN = 'De agenda kon niet gelezen worden. Probeer het opnieuw.'

/**
 * De kijker achter een agenda-abonnement (iCal). Daar is niemand ingelogd, dus kijken we zelf na of het
 * account nog bestaat, niet geblokkeerd is, de agenda nog mag zien en aan één bedrijf vastzit.
 * Null = geen toegang (meer). Lukt het lezen niet, dan een fout (nooit "geen toegang": agenda-apps
 * gooien het abonnement dan weg).
 */
export async function kijkerVanLink(admin: Admin, persoon: { id: string; naam: string; user_id: string | null }): Promise<Kijker | null> {
  const userId = persoon.user_id
  if (!userId) return null
  const [rol, st, au] = await Promise.all([
    admin.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
    admin.from('staff_members').select('active, verwijderd_at, permissions, rol, bedrijven').eq('auth_user_id', userId).maybeSingle(),
    admin.auth.admin.getUserById(userId),
  ])
  if (rol.error || st.error || (au.error && au.error.status !== 404)) throw new Error(NIET_GELEZEN)
  const user = au.data?.user as { banned_until?: string | null } | null
  if (!user || (user.banned_until && Date.parse(user.banned_until) > Date.now())) return null
  const k = { persoonId: persoon.id, userId, naam: persoon.naam }
  // isAdmin doet niets in de zichtbaarheid (privé blijft privé), enkel de beperking per bedrijf valt weg.
  if ((rol.data as { role?: string } | null)?.role === 'admin') return { ...k, isAdmin: true, vast: null }
  const staff = st.data as { active: boolean | null; verwijderd_at: string | null; permissions: string[] | null; rol: string | null; bedrijven: string[] | null } | null
  if (!staff || staff.active === false || staff.verwijderd_at) return null
  const { leesInstellingen } = await import('@/lib/instellingen/laden')
  if (!magActie(await leesInstellingen(), { rol: rolVanStaff(staff.rol), modules: staff.permissions ?? [] }, 'agenda', 'bekijken')) return null
  return { ...k, isAdmin: false, vast: vastBedrijf(staff.bedrijven) }
}

/** Mag deze kijker deze meeting zien (rij uit klant_meetings)? Enkel wie aan één bedrijf vastzit, is beperkt. */
export function meetingVanKijker(k: Pick<Kijker, 'vast' | 'userId' | 'emails'>, m: Parameters<typeof meetingVanVast>[2]): boolean {
  return meetingVanVast(k.vast, { id: k.userId }, m) || (k.emails ?? []).some((email) => meetingVanVast(k.vast, { id: k.userId, email }, m))
}

/** Vast aan één bedrijf: enkel de meetings van dat bedrijf, of waar hij zelf op staat (agenda en takenlijst als pdf). */
export function meetingsVoorKijker(k: Pick<Kijker, 'vast' | 'persoonId'>, meetings: Item[]): Item[] {
  return k.vast ? meetings.filter((m) => m.bedrijf === k.vast || m.toegewezen.includes(k.persoonId)) : meetings
}

const SPACE_VELDEN = 'id, naam, kleur, prive, volgorde, clickup_id, verantwoordelijke_id'
const MAP_VELDEN = 'id, space_id, parent_id, naam, kleur, client_id, prive, volgorde, clickup_id, bedrijf'
const LIJST_VELDEN = 'id, space_id, map_id, naam, kleur, client_id, prive, volgorde, clickup_id, statussen'

/** Met `metVerwijderd` ook wat in de prullenbak zit (met verwijderd_op), om terug te zetten. */
export async function laadZicht(admin: Admin, k: Kijker, opts: { metVerwijderd?: boolean } = {}): Promise<Zicht> {
  const extra = opts.metVerwijderd ? ', verwijderd_op, verwijderd_door' : ''
  const actief = <Q extends { is: (k: string, v: null) => Q }>(q: Q) => (opts.metVerwijderd ? q : q.is('verwijderd_op', null))
  const [sp, mp, lj, ledenRijen, dl] = await Promise.all([
    actief(admin.from('ag_spaces').select(SPACE_VELDEN + extra)).order('volgorde'),
    actief(admin.from('ag_mappen').select(MAP_VELDEN + extra)).order('volgorde'),
    actief(admin.from('ag_lijsten').select(LIJST_VELDEN + extra)).order('volgorde'),
    alleRijen<{ soort: string; doel_id: string; persoon_id: string }>((a, b) => admin.from('ag_leden').select('soort, doel_id, persoon_id').order('soort').order('doel_id').order('persoon_id').range(a, b)),
    admin.from('ag_delen').select('eigenaar_id').eq('kijker_id', k.persoonId),
  ])
  // Een halve lezing maakt privé mappen openbaar (zonder leden = iedereen): dan liever een fout.
  if ([sp, mp, lj, dl].some((r) => r.error)) throw new Error(NIET_GELEZEN)
  const leden = new Map<string, string[]>()
  for (const r of ledenRijen) {
    const s = `${r.soort}:${r.doel_id}`
    leden.set(s, [...(leden.get(s) ?? []), r.persoon_id])
  }
  const gedeeldMet = new Set(((dl.data ?? []) as { eigenaar_id: string }[]).map((x) => x.eigenaar_id))
  const z: Zicht = {
    ik: k.persoonId, gedeeldMet, leden,
    spaces: (sp.data ?? []) as unknown as Space[], mappen: (mp.data ?? []) as unknown as AgMap[], lijsten: (lj.data ?? []) as unknown as Lijst[],
    zichtbaar: { spaces: new Set(), mappen: new Set(), lijsten: new Set() },
  }
  const mag = (soort: string, { id, prive }: { id: string; prive: boolean }) => {
    const l = leden.get(`${soort}:${id}`) ?? []
    // Privé zonder leden hoort niet voor te komen: dan ziet niemand het, zeker niet iedereen.
    return (!l.length && !prive) || l.includes(k.persoonId) || (l.length === 1 && gedeeldMet.has(l[0]))
  }
  for (const s of z.spaces) if (mag('space', s)) z.zichtbaar.spaces.add(s.id)
  const mapPer = new Map(z.mappen.map((m) => [m.id, m]))
  const mapOk = (id: string, diepte = 0): boolean => {
    const m = mapPer.get(id)
    if (!m || diepte > 6 || !z.zichtbaar.spaces.has(m.space_id) || !mag('map', m)) return false
    return m.parent_id ? mapOk(m.parent_id, diepte + 1) : true
  }
  for (const m of z.mappen) if (mapOk(m.id)) z.zichtbaar.mappen.add(m.id)
  for (const l of z.lijsten) if (z.zichtbaar.spaces.has(l.space_id) && (!l.map_id || z.zichtbaar.mappen.has(l.map_id)) && mag('lijst', l)) z.zichtbaar.lijsten.add(l.id)
  if (k.vast) await beperkTotBedrijf(admin, z, k.vast)
  return z
}

/** Vast aan één bedrijf: enkel wat van dat bedrijf is (enkel voor die medewerkers, dus geen extra werk voor de rest). */
async function beperkTotBedrijf(admin: Admin, z: Zicht, vast: string) {
  const ander = vast === 'nextgensolutions' ? 'nextgenmedia' : 'nextgensolutions'
  const [mijn, andere, pipe] = await Promise.all([
    klantenVanBedrijf(vast as 'nextgensolutions'),
    klantenVanBedrijf(ander as 'nextgenmedia'),
    admin.from('sales_pipelines').select('ag_lijst_id').eq('key', vast).maybeSingle(),
  ])
  nietTeLezen(pipe.error)
  // Enkel klanten die alleen bij dit bedrijf klant zijn: een klantmap van een klant van beide bedrijven bevat ook werk van het andere.
  const klantBedrijf: Record<string, string> = {}
  for (const id of mijn) if (!andere.has(id)) klantBedrijf[id] = vast
  for (const id of andere) if (!mijn.has(id)) klantBedrijf[id] = ander
  const lijst = (pipe.data as { ag_lijst_id?: string | null } | null)?.ag_lijst_id
  const r = zichtVoorBedrijf({
    vast, ik: z.ik, mappen: z.mappen as never, lijsten: z.lijsten as never, zichtbaar: z.zichtbaar, leden: z.leden,
    klantBedrijf, bedrijfsLijsten: new Set(lijst ? [lijst] : []),
  })
  z.zichtbaar = { spaces: r.spaces, mappen: r.mappen, lijsten: r.lijsten }
  z.vast = vast
  z.volledig = r.volledig
}

/** Wie (persoon) heeft deze container voor zichzelf? (één lid = iemands eigen agenda) */
export function eigenaarVan(z: Zicht, soort: 'space' | 'map' | 'lijst', id: string): string | null {
  const l = z.leden.get(`${soort}:${id}`) ?? []
  return l.length === 1 ? l[0] : null
}

export type RuwItem = Omit<Item, 'bron' | 'toegewezen' | 'subtaken'> & { clickup_id: string | null; clickup_lijst_id: string | null; verwijderd_op?: string | null }

export function itemZichtbaar(i: Pick<RuwItem, 'lijst_id' | 'clickup_lijst_id' | 'prive' | 'eigenaar_id'>, toegewezen: string[], z: Zicht): boolean {
  if (toegewezen.includes(z.ik) || i.eigenaar_id === z.ik) return true
  if (i.prive && !(i.eigenaar_id && z.gedeeldMet.has(i.eigenaar_id))) return false
  if (i.lijst_id) return z.zichtbaar.lijsten.has(i.lijst_id)
  if (i.clickup_lijst_id) return false // lijst (nog) niet gekend: liever niet tonen
  return !z.vast // zonder lijst: niet voor wie aan één bedrijf vastzit
}

export function docZichtbaar(d: { space_id: string | null; map_id: string | null; lijst_id: string | null; prive: boolean; eigenaar_id: string | null; clickup_parent_id?: string | null; kijkers?: string[] | null }, z: Zicht): boolean {
  if (d.eigenaar_id === z.ik) return true
  // Privé: de eigenaar, wie in het doc zelf toegevoegd werd, en wie de eigenaar zijn agenda deelde.
  if (d.prive) return !!d.kijkers?.includes(z.ik) || (!!d.eigenaar_id && z.gedeeldMet.has(d.eigenaar_id))
  if (d.lijst_id) return z.zichtbaar.lijsten.has(d.lijst_id)
  // Vast aan één bedrijf: een doc in een map enkel als die map van dat bedrijf is (niet een mapje erboven), in een space nooit.
  if (z.vast) return !!d.map_id && !!z.volledig?.has(d.map_id)
  if (d.map_id) return z.zichtbaar.mappen.has(d.map_id)
  if (d.space_id) return z.zichtbaar.spaces.has(d.space_id)
  return !d.clickup_parent_id
}

type DocRij = Parameters<typeof docZichtbaar>[0]

/**
 * Een doc bij een taak: zolang het niet privé is, ziet wie de taak ziet het doc, ook als de taak
 * verhuisde of privé werd nadat het doc gemaakt was.
 */
export function docBijTaakZichtbaar(d: DocRij, z: Zicht, taakZichtbaar: boolean): boolean {
  if (d.eigenaar_id === z.ik) return true
  return d.prive ? docZichtbaar(d, z) : taakZichtbaar
}

/** De docs die de kijker mag openen. Een doc bij een taak volgt die taak, de rest de eigen plek. */
export async function zichtbareDocs<T extends DocRij & { item_id: string | null }>(admin: Admin, docs: T[], z: Zicht): Promise<T[]> {
  const ids = [...new Set(docs.filter((d) => d.item_id && !d.prive && d.eigenaar_id !== z.ik).map((d) => d.item_id as string))]
  const taken = new Set<string>()
  if (ids.length) {
    const [items, tw] = await Promise.all([
      rijenBijIds<Pick<RuwItem, 'id' | 'lijst_id' | 'clickup_lijst_id' | 'prive' | 'eigenaar_id'>>(ids, (s, a, b) => admin.from('ag_items').select('id, lijst_id, clickup_lijst_id, prive, eigenaar_id').in('id', s).order('id').range(a, b)),
      toegewezenVan(admin, ids),
    ])
    for (const i of items) if (itemZichtbaar(i, tw.get(i.id) ?? [], z)) taken.add(i.id)
  }
  return docs.filter((d) => (d.item_id ? docBijTaakZichtbaar(d, z, taken.has(d.item_id)) : docZichtbaar(d, z)))
}

/** Wie staat op deze items? Lukt het lezen niet, dan een fout. */
export async function toegewezenVan(admin: Admin, ids: string[]): Promise<Map<string, string[]>> {
  const per = new Map<string, string[]>()
  const rijen = await rijenBijIds<{ item_id: string; persoon_id: string }>(ids, (s, a, b) => admin.from('ag_toegewezen').select('item_id, persoon_id').in('item_id', s).order('item_id').order('persoon_id').range(a, b))
  for (const r of rijen) per.set(r.item_id, [...(per.get(r.item_id) ?? []), r.persoon_id])
  return per
}

/** Zit er in deze map of lijst (en alles eronder) een taak, doc of bestand dat niet van de kijker is? */
export async function werkVanAnderen(admin: Admin, z: Zicht, soort: 'map' | 'lijst', id: string): Promise<boolean> {
  const mappen = soort === 'map' ? [...mappenOnder(z, id)] : []
  const lijsten = soort === 'lijst' ? [id] : z.lijsten.filter((l) => l.map_id && mappen.includes(l.map_id)).map((l) => l.id)
  const plek = [lijsten.length ? `lijst_id.in.(${lijsten.join(',')})` : '', mappen.length ? `map_id.in.(${mappen.join(',')})` : ''].filter(Boolean).join(',')
  const nietVanMij = (kolom: string) => `${kolom}.is.null,${kolom}.neq.${z.ik}`
  const r = await Promise.all([
    ...(lijsten.length ? [admin.from('ag_items').select('id').in('lijst_id', lijsten).is('verwijderd_op', null).or(nietVanMij('eigenaar_id')).limit(1)] : []),
    admin.from('ag_docs').select('id').is('verwijderd_op', null).or(plek).or(nietVanMij('eigenaar_id')).limit(1),
    admin.from('ag_bestanden').select('id').is('verwijderd_op', null).or(plek).or(nietVanMij('persoon_id')).limit(1),
  ])
  if (r.some((x) => x.error)) throw new Error(NIET_GELEZEN)
  return r.some((x) => x.data?.length)
}

/** Bestanden in een space, map of lijst (5 dec 2026): regel in lib/agenda/bijlagen.ts. */
export { bestandZichtbaar }

export const BESTAND_VELDEN = 'id, naam, type, grootte, url, space_id, map_id, lijst_id, geupload_door, created_at'

export const ITEM_VELDEN = 'id, soort, titel, status, clickup_status, clickup_status_kleur, urgent, prioriteit, start_op, eind_op, deadline_op, heel_dag, lijst_id, parent_id, client_id, labels, kleur, locatie, meet_url, prive, eigenaar_id, afgerond_op, afgerond_door, clickup_url, clickup_id, clickup_lijst_id, updated_at, herhaling'

/** Items met hun toegewezenen en het aantal subtaken, enkel wat de kijker mag zien. */
export async function metToegewezen(admin: Admin, ruw: RuwItem[], z: Zicht, opts: { subtaken?: boolean; bijlagen?: boolean; bezet?: { start_op: string; eind_op: string; personen: string[] }[] } = {}): Promise<Item[]> {
  if (!ruw.length) return []
  const ids = ruw.map((r) => r.id)
  // Per 150 id's (de lijst gaat in de adresregel) en alle stukken tegelijk.
  const stukken: string[][] = []
  for (let i = 0; i < ids.length; i += 150) stukken.push(ids.slice(i, i + 150))
  // Bestanden, links en docs bij een taak: enkel geteld, voor het paperclipje (samen met de subtaken).
  const telBij = (tabel: 'ag_bijlagen' | 'ag_docs') => Promise.all(stukken.map((s) => admin.from(tabel).select('item_id').in('item_id', s).is('verwijderd_op', null).then((r) => (r.data ?? []) as { item_id: string }[])))
  const [twRijen, subRijen, bijRijen] = await Promise.all([
    // Niet gelezen is niet "niemand": wie erop staat bepaalt wat je ziet, en het taakvenster bewaart de hele lijst mensen.
    Promise.all(stukken.map((s) => admin.from('ag_toegewezen').select('item_id, persoon_id').in('item_id', s).then((r) => { if (r.error) throw new Error(NIET_GELEZEN); return (r.data ?? []) as { item_id: string; persoon_id: string }[] }))),
    opts.subtaken ? Promise.all(stukken.map((s) => admin.from('ag_items').select('parent_id').in('parent_id', s).is('verwijderd_op', null).then((r) => (r.data ?? []) as { parent_id: string }[]))) : Promise.resolve([]),
    opts.bijlagen ? Promise.all([telBij('ag_bijlagen'), telBij('ag_docs')]).then((x) => x.flat(2)).catch(() => [] as { item_id: string }[]) : Promise.resolve([] as { item_id: string }[]),
  ])
  const bij = new Map<string, number>()
  for (const r of bijRijen) bij.set(r.item_id, (bij.get(r.item_id) ?? 0) + 1)
  const tw = new Map<string, string[]>()
  for (const r of twRijen.flat()) tw.set(r.item_id, [...(tw.get(r.item_id) ?? []), r.persoon_id])
  const sub = new Map<string, number>()
  for (const r of subRijen.flat()) sub.set(r.parent_id, (sub.get(r.parent_id) ?? 0) + 1)
  // Teamagenda: wat je niet mag zien maar wel tijd inneemt, enkel als "Bezet" (geen titel, geen id).
  if (opts.bezet) {
    for (const r of ruw) {
      if (r.heel_dag || !r.start_op || !r.eind_op || r.status === 'klaar' || itemZichtbaar(r, tw.get(r.id) ?? [], z)) continue
      const personen = tw.get(r.id)?.length ? tw.get(r.id)! : r.eigenaar_id ? [r.eigenaar_id] : []
      if (personen.length) opts.bezet.push({ start_op: r.start_op, eind_op: r.eind_op, personen })
    }
  }
  return ruw
    .filter((r) => itemZichtbaar(r, tw.get(r.id) ?? [], z))
    .map((r) => {
      const { clickup_id: _c, clickup_lijst_id: _l, verwijderd_op: _v, ...rest } = r
      void _c; void _l; void _v
      return { ...rest, bron: 'ag' as const, beschrijving: (r as { beschrijving?: string | null }).beschrijving ?? null, velden: (r as { velden?: Record<string, unknown> | null }).velden ?? null, labels: r.labels ?? [], toegewezen: tw.get(r.id) ?? [], ...(opts.subtaken ? { subtaken: sub.get(r.id) ?? 0 } : {}), ...(bij.get(r.id) ? { bijlagen: bij.get(r.id) } : {}) }
    })
}

/** Meetings uit de Meeting Inplanner in dezelfde vorm (enkel voor wie de module Meetings mag zien). */
export async function meetingsInBereik(admin: Admin, van: string, tot: string, persoonVoorEmail: Map<string, string>): Promise<{ items: Item[]; clickupIds: Set<string>; perClickup: Map<string, string> }> {
  const basis = 'id, titel, beschrijving, starts_at, ends_at, status, client_id, klant_naam, meet_url, locatie, vorm, organisator_email, created_by_email, clickup_task_id, bron, updated_at, deelnemers, afgevinkt_op, afgevinkt_door, bedrijf'
  const lees = (velden: string) => admin.from('klant_meetings').select(velden).lt('starts_at', tot).gt('ends_at', van).neq('status', 'geannuleerd').limit(1000)
  // De lijst in de agenda (3 dec 2026); vóór de migratie bestaat die kolom nog niet: dan zonder.
  let { data, error } = await lees(`${basis}, ag_lijst_id`)
  if (error && /ag_lijst_id|column/i.test(error.message ?? '')) ({ data, error } = await lees(basis))
  // Niet gelezen is geen week zonder meetings.
  stopBijLeesfout({ error })
  const clickupIds = new Set<string>()
  const items: Item[] = []
  type Rij = { id: string; titel: string | null; beschrijving: string | null; starts_at: string; ends_at: string; status: string; client_id: string | null; klant_naam: string | null; meet_url: string | null; locatie: string | null; vorm: string | null; organisator_email: string | null; created_by_email?: string | null; clickup_task_id: string | null; bron: string | null; updated_at: string; deelnemers: unknown; afgevinkt_op?: string | null; afgevinkt_door?: string | null; bedrijf?: string | null; ag_lijst_id?: string | null }
  const rijen = (data ?? []) as unknown as Rij[]
  for (const m of rijen) {
    if (m.clickup_task_id) clickupIds.add(m.clickup_task_id)
    const toegewezen: string[] = []
    const org = m.organisator_email ? persoonVoorEmail.get(m.organisator_email.toLowerCase()) : null
    if (org) toegewezen.push(org)
    for (const d of Array.isArray(m.deelnemers) ? m.deelnemers as { email?: string }[] : []) {
      const p = d?.email ? persoonVoorEmail.get(String(d.email).toLowerCase()) : null
      if (p && !toegewezen.includes(p)) toegewezen.push(p)
    }
    // Wie de meeting inplande staat er ook op (11 dec 2026): zo staat ze in de eigen agenda, ook in die van een collega gepland.
    const planner = m.created_by_email ? persoonVoorEmail.get(m.created_by_email.toLowerCase()) : null
    if (planner && !toegewezen.includes(planner)) toegewezen.push(planner)
    items.push({
      id: m.id, bron: 'meeting', soort: 'meeting', titel: m.titel || (m.klant_naam ? `Meeting ${m.klant_naam}` : 'Meeting'), beschrijving: m.beschrijving,
      // Afgevinkt in de agenda (`afgevinkt_op`) of het dubbel in ClickUp is af (zie metMeetingStatus).
      status: m.afgevinkt_op ? 'klaar' : 'open', clickup_status: null, clickup_status_kleur: null, urgent: false, prioriteit: null,
      start_op: m.starts_at, eind_op: m.ends_at, deadline_op: null, heel_dag: false, lijst_id: m.ag_lijst_id ?? null, parent_id: null, client_id: m.client_id, labels: [], kleur: null,
      // Op locatie (of een oude meeting zonder vorm met een adres, geen link).
      locatie: m.vorm === 'locatie' || (!m.vorm && m.locatie && !/^https?:\/\//i.test(m.locatie)) ? m.locatie : null, meet_url: m.meet_url, prive: false, eigenaar_id: null, toegewezen, afgerond_op: m.afgevinkt_op ?? null, afgerond_door: m.afgevinkt_door ?? null,
      clickup_url: null, velden: m.bron === 'klantboeking' ? { Bron: 'Klantboeking' } : null, updated_at: m.updated_at, bedrijf: m.bedrijf ?? null,
    })
  }
  return { items, clickupIds, perClickup: new Map(rijen.filter((m) => m.clickup_task_id).map((m) => [m.clickup_task_id as string, m.id])) }
}

/** Shoots uit de Shoot planner in dezelfde vorm (enkel voor wie de Shoot planner mag zien). Openen gaat naar de planner. */
export async function shootsInBereik(admin: Admin, van: string, tot: string, perEmail: Map<string, string>, perGebruiker: Map<string, string>, opties: { streng?: boolean } = {}): Promise<Item[]> {
  const basis = 'id, client_id, titel, shoot_date, start_time, end_time, location, locaties, programma, status, betrokkenen, created_by, updated_at'
  const lees = (velden: string) => admin.from('shoot_briefings').select(velden)
    .gte('shoot_date', dag(van, 'Europe/Brussels')).lte('shoot_date', dag(tot, 'Europe/Brussels')).limit(500)
  // Vóór de migratie van 3 dec 2026 bestaan afgerond_* en wie_gekozen_op nog niet: dan zonder.
  let { data, error } = await lees(`${basis}, afgerond_op, afgerond_door, wie_gekozen_op, ag_lijst_id`)
  if (error && /column|afgerond_|wie_gekozen|ag_lijst/i.test(error.message ?? '')) ({ data, error } = await lees(`${basis}, afgerond_op, afgerond_door, wie_gekozen_op`))
  if (error && /column|afgerond_|wie_gekozen/i.test(error.message ?? '')) ({ data, error } = await lees(basis))
  if (error && opties.streng) throw new Error(error.message)
  if (error || !data?.length) return []
  const rijen = (data as unknown as ShootRij[]).filter((r) => r.status !== 'geannuleerd' && /^\d{4}-\d{2}-\d{2}$/.test(r.shoot_date ?? ''))
  const klantIds = [...new Set(rijen.map((r) => r.client_id).filter((x): x is string => !!x))]
  const { data: kl } = klantIds.length ? await admin.from('clients').select('id, company_name').in('id', klantIds) : { data: [] }
  const klant = new Map(((kl ?? []) as { id: string; company_name: string | null }[]).map((k) => [k.id, k.company_name ?? '']))
  return rijen.map((r) => shootAlsItem(r, r.client_id ? klant.get(r.client_id) ?? '' : '', perEmail, perGebruiker))
}

/**
 * Een meeting uit de Meeting Inplanner staat ook in ClickUp. Is dat dubbel daar
 * al af (Completed), dan is de meeting in de agenda ook af.
 */
export function metMeetingStatus(meetings: Item[], dubbels: Pick<RuwItem, 'clickup_id' | 'status' | 'afgerond_op' | 'afgerond_door'>[], perClickup: Map<string, string>): Item[] {
  const af = new Map<string, Pick<RuwItem, 'afgerond_op' | 'afgerond_door'>>()
  for (const d of dubbels) if (d.clickup_id && d.status === 'klaar' && perClickup.has(d.clickup_id)) af.set(perClickup.get(d.clickup_id)!, d)
  return meetings.map((m) => (m.status !== 'klaar' && af.has(m.id) ? { ...m, status: 'klaar' as const, afgerond_op: af.get(m.id)!.afgerond_op, afgerond_door: af.get(m.id)!.afgerond_door } : m))
}

export type BoomAntwoord = {
  spaces: Space[]; mappen: AgMap[]; lijsten: Lijst[]; docs: DocKort[]
  bestanden: BestandKort[]
  leden: Record<string, string[]>
}

/** De boom zoals de kijker hem mag zien (met de docs, zonder inhoud). */
export async function boomVoor(admin: Admin, z: Zicht): Promise<BoomAntwoord> {
  // Docs die bij een taak horen staan in die taak, niet in de boom. Bestanden tegelijk (vóór de migratie: geen).
  const [docs, best] = await Promise.all([
    admin.from('ag_docs').select('id, titel, space_id, map_id, lijst_id, prive, eigenaar_id, kijkers, clickup_parent_id, updated_at').is('verwijderd_op', null).is('item_id', null).order('titel').limit(5000),
    admin.from('ag_bestanden').select(BESTAND_VELDEN).is('verwijderd_op', null).order('naam').limit(5000),
  ])
  stopBijLeesfout(docs, best)
  const leden: Record<string, string[]> = {}
  for (const [k, v] of z.leden) {
    const [soort, id] = k.split(':')
    if ((soort === 'space' && z.zichtbaar.spaces.has(id)) || (soort === 'map' && z.zichtbaar.mappen.has(id)) || (soort === 'lijst' && z.zichtbaar.lijsten.has(id))) leden[k] = v
  }
  return {
    spaces: z.spaces.filter((s) => z.zichtbaar.spaces.has(s.id)),
    mappen: z.mappen.filter((m) => z.zichtbaar.mappen.has(m.id)),
    lijsten: z.lijsten.filter((l) => z.zichtbaar.lijsten.has(l.id)),
    docs: ((docs.data ?? []) as (DocKort & { eigenaar_id: string | null; clickup_parent_id: string | null; kijkers: string[] | null })[])
      .filter((d) => docZichtbaar(d, z))
      .map(({ eigenaar_id: _e, clickup_parent_id: _c, kijkers: _k, ...d }) => { void _e; void _c; void _k; return d }),
    bestanden: ((best.data ?? []) as unknown as BestandKort[]).filter((f) => bestandZichtbaar(f, z)),
    leden,
  }
}

export async function laadPersonen(admin: Admin): Promise<Persoon[]> {
  return await lijstOfFout(admin.from('ag_personen').select('id, user_id, naam, email, kleur, actief').order('naam')) as Persoon[]
}

export async function laadLabels(admin: Admin): Promise<Label[]> {
  return await lijstOfFout(admin.from('ag_labels').select('id, naam, kleur, volgorde').order('volgorde').order('naam')) as Label[]
}

/** Alle rijen van een vraag, per 1000 (de databank geeft er nooit meer per keer). */
export { alleRijen }

/** Alle items die een periode raken (met begin en einde, enkel een einde, enkel een begin of enkel een deadline). */
export async function itemsInBereik(admin: Admin, van: string, tot: string, extra = ''): Promise<RuwItem[]> {
  const V = `"${new Date(van).toISOString()}"`, T = `"${new Date(tot).toISOString()}"`
  return alleRijen<RuwItem>((a, b) => admin.from('ag_items').select(ITEM_VELDEN + extra).is('verwijderd_op', null)
    .or(`and(eind_op.gte.${V},start_op.lt.${T}),and(start_op.is.null,eind_op.gte.${V},eind_op.lt.${T}),and(eind_op.is.null,start_op.gte.${V},start_op.lt.${T}),and(start_op.is.null,eind_op.is.null,deadline_op.gte.${V},deadline_op.lt.${T})`)
    .order('id').range(a, b))
}
