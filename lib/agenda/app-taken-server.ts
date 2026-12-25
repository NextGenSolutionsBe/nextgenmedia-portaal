import 'server-only'
import { zoneNaarIso } from '@/lib/meetings/model'
import { zorgVoorPersonen } from '@/lib/agenda/personen-server'
import { naamSleutel } from '@/lib/agenda/model'
import { vulDocAan, type DocNode } from '@/lib/agenda/doc-opmaak'
import { nieuweBeschrijving } from '@/lib/agenda/eigen-tekst'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

/**
 * Taken die de app zelf maakt (versie 3, 28 nov 2026: ClickUp is weg). Elke
 * plek die vroeger een ClickUp-taak maakte (Taken op het Command Center,
 * Projecten, tegentekenen, Aanvragen, de opvolging van Solutions, werkblokken,
 * verkoopafspraken) maakt nu een gewone taak in de Agenda van de app.
 *
 * - Eén terugverwijzing per taak (`ag_items.bron_ref`, uniek): dezelfde bron
 *   maakt nooit een tweede taak.
 * - De lijst komt uit `sales_pipelines.ag_lijst_id` (per bedrijf) of, voor
 *   aanvragen, de lijst "Aanvragen". Zonder lijst: de lijst met de naam van
 *   het bedrijf in de map van dat bedrijf.
 * - Wie de taak doet = een persoon uit de agenda (`ag_personen`), op account,
 *   e-mail of naam. Nooit gegokt: niemand gevonden = niemand toegewezen.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; auth?: any }

const nu = () => new Date().toISOString()
/** Weigert de databank een wijziging, dan een fout: wie ze vroeg, meldt anders dat het gelukt is. */
const gelukt = ({ error }: { error?: { message: string } | null }) => { if (error) throw new Error(error.message) }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type AppPersoon = { id: string; naam: string; email: string | null; user_id: string | null }

/**
 * Alle actieve personen van de agenda (zaakvoerders en medewerkers met een account). Lukt het lezen niet, dan een fout:
 * met "er is niemand" kwam een nieuwe taak bij niemand te staan.
 */
export async function appPersonen(admin: Admin): Promise<AppPersoon[]> {
  const r = await admin.from('ag_personen').select('id, naam, email, user_id, actief').eq('actief', true)
  try { stopBijLeesfout(r) } catch { throw new Error('De personen konden niet gelezen worden. Probeer het opnieuw.') }
  let rijen = (r.data ?? []) as (AppPersoon & { actief: boolean })[]
  if (!rijen.some((p) => p.user_id)) {
    // Nog niemand gekoppeld aan een account (eerste keer): de personen aanvullen.
    try { rijen = (await zorgVoorPersonen(admin as never)).filter((p) => p.actief) as typeof rijen } catch { /* laat zoals het is */ }
  }
  return rijen.filter((p) => p.user_id).map((p) => ({ id: p.id, naam: p.naam, email: p.email, user_id: p.user_id })).sort((a, b) => a.naam.localeCompare(b.naam))
}

/** De persoon voor een account, e-mail of naam. Bij twijfel (twee met dezelfde voornaam): niemand. */
export function kiesPersoon(personen: AppPersoon[], wie: { userId?: string | null; email?: string | null; naam?: string | null; id?: string | null }): string | null {
  if (wie.id && personen.some((p) => p.id === wie.id)) return wie.id
  if (wie.userId) { const p = personen.find((x) => x.user_id === wie.userId); if (p) return p.id }
  const email = (wie.email ?? '').trim().toLowerCase()
  if (email) { const p = personen.find((x) => (x.email ?? '').toLowerCase() === email); if (p) return p.id }
  const naam = naamSleutel(wie.naam ?? '')
  if (!naam) return null
  const exact = personen.filter((p) => naamSleutel(p.naam) === naam)
  if (exact.length === 1) return exact[0].id
  // Voornaam vóór de sleutel (naamSleutel haalt de spaties weg): "Marco" vindt "Marco Castermans".
  const voornaamVan = (s: string | null | undefined) => naamSleutel((s ?? '').trim().split(/\s+/)[0] ?? '')
  const voornaam = voornaamVan(wie.naam)
  const opVoornaam = voornaam ? personen.filter((p) => voornaamVan(p.naam) === voornaam) : []
  return opVoornaam.length === 1 ? opVoornaam[0].id : null
}

export type LijstSoort = 'nextgenmedia' | 'nextgensolutions' | 'algemeen' | 'aanvragen'

/**
 * De lijst in de agenda waar taken van dit soort komen; null = niets gevonden. Lukt het lezen niet, dan een fout:
 * anders komt de taak in een andere lijst, of zonder lijst en dan ziet iedereen ze.
 */
export async function lijstVoor(admin: Admin, soort: LijstSoort): Promise<string | null> {
  if (soort === 'aanvragen') {
    const data = rijOfFout<{ id: string }[] | null>(await admin.from('ag_lijsten').select('id').ilike('naam', 'aanvragen').is('verwijderd_op', null).limit(1))
    if (data?.[0]?.id) return data[0].id
    return lijstVoor(admin, 'nextgenmedia')
  }
  const merk = soort === 'algemeen' ? 'nextgenmedia' : soort
  const pipe = rijOfFout<{ ag_lijst_id?: string | null } | null>(await admin.from('sales_pipelines').select('ag_lijst_id').eq('key', merk).maybeSingle())
  const ingesteld = pipe?.ag_lijst_id ?? null
  if (ingesteld) {
    const l = rijOfFout<{ id: string } | null>(await admin.from('ag_lijsten').select('id').eq('id', ingesteld).is('verwijderd_op', null).maybeSingle())
    if (l?.id) return l.id
  }
  // Terugval: de lijst met de naam van het bedrijf in de map van dat bedrijf, anders de eerste lijst daar.
  const naam = merk === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'
  const mappen = rijOfFout<{ id: string }[] | null>(await admin.from('ag_mappen').select('id').ilike('naam', naam).is('verwijderd_op', null).limit(1))
  const mapId = mappen?.[0]?.id
  if (!mapId) return null
  const l = rijOfFout<{ id: string; naam: string }[] | null>(await admin.from('ag_lijsten').select('id, naam').eq('map_id', mapId).is('verwijderd_op', null).order('volgorde')) ?? []
  return (l.find((x) => x.naam.toLowerCase() === naam.toLowerCase()) ?? l.find((x) => !/contentkalender/i.test(x.naam)) ?? l[0])?.id ?? null
}

export type NieuweAppTaak = {
  /** Unieke terugverwijzing, bv. `teamtaak:<id>`. Dezelfde ref = dezelfde taak. */
  bron_ref: string
  titel: string
  beschrijving?: string | null
  /** Dag (JJJJ-MM-DD): deadline om 17:00 Belgische tijd. */
  deadline?: string | null
  /** Of een exact moment (ISO), bv. een meeting: dan staat de taak op dat uur. */
  start_op?: string | null
  eind_op?: string | null
  soort?: 'taak' | 'meeting'
  lijst: LijstSoort | { id: string }
  /** Personen (ag_personen.id); leeg = niemand. */
  toegewezen?: string[]
  client_id?: string | null
  gemaakt_door?: string | null
  locatie?: string | null
  meet_url?: string | null
  /** Enkel voor wie erop staat (bv. akkoorden op uitgaven van de vennoten). */
  prive?: boolean
  /** Uur van de deadline (standaard 17:00). */
  deadline_uur?: string
  /** Extra velden die meteen mee bewaard worden (`ag_items.velden`). */
  velden?: Record<string, unknown>
}

export const deadlineVan = (dag: string, uur = '17:00') => zoneNaarIso(dag, /^\d{2}:\d{2}$/.test(uur) ? uur : '17:00')

/** Bestaat er al een taak met deze ref? Dan die (niet verwijderd). Lukt het lezen niet, dan een fout: "er is er geen" gaf een tweede. */
export async function appTaakMetRef(admin: Admin, ref: string): Promise<{ id: string; status: string; afgerond_op: string | null } | null> {
  return rijOfFout<{ id: string; status: string; afgerond_op: string | null } | null>(
    await admin.from('ag_items').select('id, status, afgerond_op').eq('bron_ref', ref).is('verwijderd_op', null).maybeSingle()) ?? null
}

/** Een nieuwe taak in de agenda (of de bestaande met dezelfde ref). Geeft het id terug. */
export async function maakAppTaak(admin: Admin, t: NieuweAppTaak): Promise<string> {
  const al = await appTaakMetRef(admin, t.bron_ref)
  if (al) return al.id
  const lijst_id = typeof t.lijst === 'object' ? t.lijst.id : await lijstVoor(admin, t.lijst)
  const rij: Record<string, unknown> = {
    titel: t.titel.trim().slice(0, 300) || 'Taak', beschrijving: t.beschrijving?.trim() || null,
    soort: t.soort ?? 'taak', status: 'open', lijst_id, client_id: t.client_id && UUID.test(t.client_id) ? t.client_id : null,
    deadline_op: t.deadline ? deadlineVan(t.deadline, t.deadline_uur) : null,
    start_op: t.start_op ?? null, eind_op: t.eind_op ?? null, heel_dag: false, labels: [],
    locatie: t.locatie ?? null, meet_url: t.meet_url ?? null,
    eigenaar_id: t.toegewezen?.[0] ?? null, gemaakt_door: t.gemaakt_door ?? 'De app', in_app_gewijzigd_op: nu(),
    bron_ref: t.bron_ref,
    ...(t.prive ? { prive: true } : {}),
    ...(t.velden ? { velden: t.velden } : {}),
  }
  let { data, error } = await admin.from('ag_items').insert(rij).select('id').single()
  if (error && /duplicate|unique|23505/i.test(error.message ?? '')) {
    const dubbel = await appTaakMetRef(admin, t.bron_ref)
    if (dubbel) return dubbel.id
  } else if (error && /bron_ref/.test(error.message ?? '')) {
    // Vóór de migratie (zonder bron_ref): toch maken, dan zonder terugverwijzing. Niet na een dubbel: ook die melding noemt bron_ref.
    const { bron_ref: _r, ...zonder } = rij
    void _r
    ;({ data, error } = await admin.from('ag_items').insert(zonder).select('id').single())
  }
  if (error || !data) throw new Error(error?.message ?? 'De taak kon niet in de agenda gezet worden.')
  const id = (data as { id: string }).id
  if (t.toegewezen?.length) {
    const zet = () => zetAppToegewezen(admin, id, t.toegewezen!)
    try { await zet().catch(zet) } catch (e) {
      // Met niemand erop staat ze in niemands agenda, en dezelfde ref geeft ze altijd zo terug. Ze gaat dus weer weg (prullenbak)
      // en wie ze vroeg, krijgt de fout. Zonder haar ref, want een weggehaalde taak met die ref maakt de app niet opnieuw.
      const { error: blijft } = await admin.from('ag_items').update({ bron_ref: null, verwijderd_op: nu(), verwijderd_door: 'De app (toewijzen mislukt)', in_app_gewijzigd_op: nu() }).eq('id', id)
      if (!blijft) throw e
      // Ook dat lukte niet: de taak staat er dus, en een fout zou een tweede geven.
      console.error('[agenda:toewijzen]', e instanceof Error ? e.message : e)
    }
  }
  return id
}

/** Wie de taak doet (vervangt wie er stond). Eerst erbij, dan pas eraf: na een fout staat er nooit niemand meer op. */
export async function zetAppToegewezen(admin: Admin, itemId: string, personen: string[]): Promise<void> {
  const ids = [...new Set(personen.filter((p) => UUID.test(p)))]
  const { data, error } = await admin.from('ag_toegewezen').select('persoon_id').eq('item_id', itemId)
  if (error) throw new Error(error.message)
  const erop = ((data ?? []) as { persoon_id: string }[]).map((r) => r.persoon_id)
  const bij = ids.filter((p) => !erop.includes(p)), af = erop.filter((p) => !ids.includes(p))
  if (bij.length) {
    const r = await admin.from('ag_toegewezen').insert(bij.map((p) => ({ item_id: itemId, persoon_id: p })))
    if (r.error) throw new Error(r.error.message)
  }
  if (af.length) gelukt(await admin.from('ag_toegewezen').delete().eq('item_id', itemId).in('persoon_id', af))
  gelukt(await admin.from('ag_items').update({ eigenaar_id: ids[0] ?? null, in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', itemId))
}

/** Afvinken (status klaar). Al klaar = niets. */
export async function sluitAppTaak(admin: Admin, itemId: string, door?: string | null): Promise<void> {
  gelukt(await admin.from('ag_items').update({ status: 'klaar', afgerond_op: nu(), afgerond_door: door ?? 'De app', in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', itemId).neq('status', 'klaar'))
}

/** Terug open, ook waar de taak bij hoort. */
export async function heropenAppTaak(admin: Admin, itemId: string): Promise<void> {
  gelukt(await admin.from('ag_items').update({ status: 'open', afgerond_op: null, afgerond_door: null, in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', itemId))
  await heropenKoppeling(admin, itemId)
}

/** De rij op de pipelinekaart, bij de deal of in Taken weer open: het bord en Op te volgen lezen enkel rijen zonder afgerond_op. */
export async function heropenKoppeling(admin: Admin, itemId: string): Promise<void> {
  const open = { afgerond_op: null, clickup_status: 'open', clickup_status_type: 'open', status_gelezen_op: nu(), updated_at: nu() }
  const uit = await Promise.all(['opdracht_taken', 'ngs_deal_taken', 'team_taken'].map((t) => admin.from(t).update(open).eq('ag_item_id', itemId)))
  for (const { error } of uit) if (error) console.error('[agenda:heropenen]', error.message)
}

/** Een regel onderaan de beschrijving (bv. een statuswijziging van een aanvraag). Geeft terug of ze er staat. */
export async function notitieBijAppTaak(admin: Admin, itemId: string, tekst: string): Promise<boolean> {
  const { data, error } = await admin.from('ag_items').select('beschrijving, beschrijving_json').eq('id', itemId).maybeSingle()
  // Lukt het lezen niet, dan niets schrijven: anders zou de hele beschrijving één regel worden.
  if (error || !data) return false
  const rij = data as { beschrijving?: string | null; beschrijving_json?: unknown }
  const oud = (rij.beschrijving ?? '').trimEnd()
  const datum = new Date().toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })
  const nieuw = `${oud ? `${oud}\n\n` : ''}${datum}: ${tekst.trim()}`.slice(0, 20000)
  // De opmaak blijft: de nieuwe regel komt onderaan (zoals bij Dag afsluiten).
  const json = vulDocAan(rij.beschrijving_json as DocNode | null, oud, nieuw)
  const { error: fout } = await admin.from('ag_items').update({ beschrijving: nieuw, beschrijving_json: json, in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', itemId)
  return !fout
}

/**
 * Datums, titel of beschrijving van een bestaande taak bijwerken (bv. een verplaatste afspraak).
 * Wat iemand zelf in de beschrijving typte, blijft eronder staan: `velden.app_tekst` is de laatste
 * tekst van de app (geef ze ook mee aan maakAppTaak). Lukt het lezen niet, dan een fout en verandert er niets.
 */
export async function werkAppTaakBij(admin: Admin, itemId: string, v: Partial<Pick<NieuweAppTaak, 'titel' | 'beschrijving' | 'start_op' | 'eind_op' | 'deadline' | 'locatie' | 'meet_url'>>): Promise<void> {
  const patch: Record<string, unknown> = { in_app_gewijzigd_op: nu(), updated_at: nu() }
  if (v.titel !== undefined) patch.titel = v.titel.trim().slice(0, 300) || 'Taak'
  if (v.beschrijving !== undefined) {
    const { data, error } = await admin.from('ag_items').select('beschrijving, velden').eq('id', itemId).maybeSingle()
    if (error) throw new Error(error.message)
    const oud = data as { beschrijving: string | null; velden: Record<string, unknown> | null } | null
    const app_tekst = v.beschrijving?.trim() ?? ''
    // Geen vaste laatste regel hier: die eindigt op een webadres, en daar maakt de editor een link van.
    Object.assign(patch, nieuweBeschrijving(app_tekst, oud?.beschrijving, null, oud?.velden?.app_tekst as string | undefined), { velden: { ...(oud?.velden ?? {}), app_tekst } })
  }
  if (v.start_op !== undefined) patch.start_op = v.start_op
  if (v.eind_op !== undefined) patch.eind_op = v.eind_op
  if (v.deadline !== undefined) patch.deadline_op = v.deadline ? deadlineVan(v.deadline) : null
  if (v.locatie !== undefined) patch.locatie = v.locatie
  if (v.meet_url !== undefined) patch.meet_url = v.meet_url
  gelukt(await admin.from('ag_items').update(patch).eq('id', itemId))
}

/** Naar de prullenbak van de agenda (terug te zetten). */
export async function verwijderAppTaak(admin: Admin, itemId: string, door?: string | null): Promise<void> {
  gelukt(await admin.from('ag_items').update({ verwijderd_op: nu(), verwijderd_door: door ?? 'De app', in_app_gewijzigd_op: nu() }).eq('id', itemId).is('verwijderd_op', null))
}

export type AppTaakStand = { id: string; klaar: boolean; weg: boolean; deadline: string | null; wie: { id: string; naam: string }[]; url: string }

/** Hoe de taken er nu bij staan in de agenda (status, wie, deadline). Eén vraag voor allemaal. */
export async function appTaakStanden(admin: Admin, ids: string[]): Promise<Map<string, AppTaakStand>> {
  const uniek = [...new Set(ids.filter((i) => UUID.test(i)))]
  const uit = new Map<string, AppTaakStand>()
  if (!uniek.length) return uit
  const [items, toeg] = await Promise.all([
    admin.from('ag_items').select('id, status, afgerond_op, verwijderd_op, deadline_op').in('id', uniek),
    admin.from('ag_toegewezen').select('item_id, ag_personen ( id, naam )').in('item_id', uniek),
  ])
  // De stand komt ook op de rij bij het project: niet gelezen is niet "niemand staat erop".
  stopBijLeesfout(items, toeg)
  const wie = new Map<string, { id: string; naam: string }[]>()
  for (const r of (toeg.data ?? []) as { item_id: string; ag_personen: { id: string; naam: string } | { id: string; naam: string }[] | null }[]) {
    const p = Array.isArray(r.ag_personen) ? r.ag_personen[0] : r.ag_personen
    if (p) wie.set(r.item_id, [...(wie.get(r.item_id) ?? []), p])
  }
  for (const i of (items.data ?? []) as { id: string; status: string; afgerond_op: string | null; verwijderd_op: string | null; deadline_op: string | null }[]) {
    uit.set(i.id, {
      id: i.id, klaar: i.status === 'klaar' || !!i.afgerond_op, weg: !!i.verwijderd_op,
      deadline: i.deadline_op ? new Date(i.deadline_op).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }) : null,
      wie: wie.get(i.id) ?? [], url: `/admin/agenda?item=${i.id}`,
    })
  }
  return uit
}

/** De link naar een taak in de agenda. */
export const appTaakUrl = (itemId: string) => `/admin/agenda?item=${itemId}`
