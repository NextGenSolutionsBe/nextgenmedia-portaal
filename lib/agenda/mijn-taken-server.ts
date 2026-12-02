import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { persoonVanGebruiker } from '@/lib/agenda/personen-server'
import type { Notif } from '@/lib/notifications'
import { GROEPEN, groepVan, type MijnTaak } from './mijn-taken'

export { nodigErbij } from './mijn-taken'
export type { MijnTaak } from './mijn-taken'

const TZ = 'Europe/Brussels'
const dagVan = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ })

type Admin = SupabaseClient

/**
 * Mijn taken (2 dec 2026): het dashboard van een medewerker op het Command Center.
 * Alle open taken waar hij op staat, gegroepeerd (te laat, vandaag, deze week,
 * later, zonder datum), met waar ze vandaan komen (project, voorstel) en wat hij
 * nog nodig heeft. Wie op een taak staat, ziet ze altijd (zelfde regel als de
 * agenda), dus geen verdere zichtbaarheidscontrole.
 */

type Rij = { id: string; titel: string; deadline_op: string | null; start_op: string | null; eind_op: string | null; urgent: boolean; lijst_id: string | null; bron_ref: string | null; velden: Record<string, unknown> | null; gemaakt_door: string | null }

export async function mijnTaken(admin: Admin, userId: string, nu: Date = new Date()): Promise<MijnTaak[]> {
  const persoon = await persoonVanGebruiker(admin, userId)
  if (!persoon) return []
  const { data: tw } = await admin.from('ag_toegewezen').select('item_id').eq('persoon_id', persoon.id).limit(3000)
  const ids = [...new Set(((tw ?? []) as { item_id: string }[]).map((t) => t.item_id))]
  if (!ids.length) return []
  const stukken: string[][] = []
  for (let i = 0; i < ids.length; i += 150) stukken.push(ids.slice(i, i + 150))
  const rijen = (await Promise.all(stukken.map((s) => admin.from('ag_items')
    .select('id, titel, deadline_op, start_op, eind_op, urgent, lijst_id, bron_ref, velden, gemaakt_door')
    .in('id', s).is('verwijderd_op', null).eq('status', 'open').eq('soort', 'taak')
    .then((r) => (r.data ?? []) as Rij[])))).flat()
  if (!rijen.length) return []

  const lijstIds = [...new Set(rijen.map((r) => r.lijst_id).filter(Boolean))] as string[]
  const kaartIds = [...new Set(rijen.map((r) => /^project:([0-9a-f-]{36}):/i.exec(r.bron_ref ?? '')?.[1]).filter(Boolean))] as string[]
  const [lj, kaarten] = await Promise.all([
    lijstIds.length ? admin.from('ag_lijsten').select('id, naam, map_id').in('id', lijstIds) : Promise.resolve({ data: [] }),
    kaartIds.length ? admin.from('uitvoering_kaarten').select('id, bedrijf, klant_naam, titel').in('id', kaartIds) : Promise.resolve({ data: [] }),
  ])
  const lijsten = (lj.data ?? []) as { id: string; naam: string; map_id: string | null }[]
  const mapIds = [...new Set(lijsten.map((l) => l.map_id).filter(Boolean))] as string[]
  const { data: mp } = mapIds.length ? await admin.from('ag_mappen').select('id, naam').in('id', mapIds) : { data: [] }
  const mapNaam = new Map(((mp ?? []) as { id: string; naam: string }[]).map((m) => [m.id, m.naam]))
  const lijstPer = new Map(lijsten.map((l) => [l.id, l]))
  const kaartPer = new Map(((kaarten.data ?? []) as { id: string; bedrijf: string; klant_naam: string | null; titel: string }[]).map((k) => [k.id, k]))
  const vandaag = dagVan(nu.toISOString())

  return rijen.map((r) => {
    const l = r.lijst_id ? lijstPer.get(r.lijst_id) : null
    const kaartId = /^project:([0-9a-f-]{36}):/i.exec(r.bron_ref ?? '')?.[1]
    const opdrachtId = /^voorstel:([0-9a-f-]{36}):/i.exec(r.bron_ref ?? '')?.[1]
    const kaart = kaartId ? kaartPer.get(kaartId) : null
    const link = kaart
      ? { href: `/admin/projecten/${kaart.bedrijf === 'nextgensolutions' ? 'solutions' : 'media'}?kaart=${kaart.id}`, label: `Project: ${kaart.klant_naam || kaart.titel}` }
      : opdrachtId ? { href: `/admin/opdrachten?opdracht=${opdrachtId}`, label: 'Voorstel in de Pipeline' } : null
    const n = r.velden?.nodig as { tekst?: unknown; op?: unknown } | undefined
    return {
      id: r.id, titel: r.titel,
      wanneer: r.deadline_op ?? r.eind_op ?? r.start_op ?? null,
      soortDatum: r.deadline_op ? 'deadline' : (r.eind_op || r.start_op) ? 'gepland' : null,
      groep: groepVan(r, vandaag, nu),
      urgent: !!r.urgent,
      pad: l ? [l.map_id ? mapNaam.get(l.map_id) : null, l.naam].filter(Boolean).join(' › ') : '',
      link,
      van: r.gemaakt_door && r.gemaakt_door !== persoon.naam && r.gemaakt_door !== 'De app' ? r.gemaakt_door : null,
      nodig: n && typeof n.tekst === 'string' ? { tekst: n.tekst, op: typeof n.op === 'string' ? n.op : '' } : null,
    } satisfies MijnTaak
  }).sort((a, b) => GROEPEN.findIndex((g) => g.key === a.groep) - GROEPEN.findIndex((g) => g.key === b.groep) || (a.wanneer ?? '9').localeCompare(b.wanneer ?? '9'))
}

/**
 * Belletje (2 dec 2026): een nieuwe taak voor jou die iemand anders je gaf (de
 * voorbije 3 dagen, nog open), en wat iemand nog nodig heeft voor een taak die jij
 * maakte (de voorbije 14 dagen, nog open). Zo hoort de medewerker het meteen en
 * ziet wie de taak gaf wat er ontbreekt.
 */
export async function takenMeldingenVoor(admin: Admin, userId: string, nu: Date = new Date()): Promise<Notif[]> {
  const persoon = await persoonVanGebruiker(admin, userId)
  if (!persoon) return []
  const sinds3 = new Date(nu.getTime() - 3 * 86_400_000).toISOString()
  const sinds14 = new Date(nu.getTime() - 14 * 86_400_000).toISOString()
  const [tw, nodigR] = await Promise.all([
    admin.from('ag_toegewezen').select('item_id').eq('persoon_id', persoon.id).limit(3000),
    admin.from('ag_items').select('id, titel, velden, gemaakt_door, updated_at').eq('status', 'open').is('verwijderd_op', null)
      .not('velden->nodig', 'is', null).gte('updated_at', sinds14).limit(200),
  ])
  const ids = ((tw.data ?? []) as { item_id: string }[]).map((t) => t.item_id)
  const nieuw: Notif[] = []
  if (ids.length) {
    const stukken: string[][] = []
    for (let i = 0; i < ids.length; i += 150) stukken.push(ids.slice(i, i + 150))
    const rijen = (await Promise.all(stukken.map((s) => admin.from('ag_items').select('id, titel, gemaakt_door, created_at')
      .in('id', s).eq('status', 'open').is('verwijderd_op', null).is('clickup_id', null).gte('created_at', sinds3)
      .then((r) => (r.data ?? []) as { id: string; titel: string; gemaakt_door: string | null; created_at: string }[])))).flat()
    for (const r of rijen) {
      if (!r.gemaakt_door || r.gemaakt_door === persoon.naam) continue
      const van = r.gemaakt_door === 'De app' ? null : r.gemaakt_door.split(' ')[0]
      nieuw.push({ id: `nieuwe-taak:${r.id}`, kind: 'agenda', priority: 'med', title: van ? `Nieuwe taak van ${van}: ${r.titel}` : `Nieuwe taak voor jou: ${r.titel}`, date: r.created_at.slice(0, 10), href: `/admin/agenda?item=${r.id}` })
    }
  }
  const nodig: Notif[] = []
  for (const r of (nodigR.error ? [] : (nodigR.data ?? [])) as { id: string; titel: string; velden: Record<string, unknown> | null; gemaakt_door: string | null; updated_at: string }[]) {
    const n = r.velden?.nodig as { tekst?: string; door?: string; op?: string } | undefined
    if (!n?.tekst || r.gemaakt_door !== persoon.naam || n.door === persoon.naam) continue
    nodig.push({ id: `taak-nodig:${r.id}:${n.op ?? ''}`, kind: 'agenda', priority: 'high', title: `${(n.door ?? 'Iemand').split(' ')[0]} heeft iets nodig voor "${r.titel}": ${n.tekst.slice(0, 120)}`, date: (n.op ?? r.updated_at).slice(0, 10), href: `/admin/agenda?item=${r.id}` })
  }
  return [...nodig, ...nieuw]
}
