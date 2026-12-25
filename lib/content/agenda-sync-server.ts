import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { waitUntil } from '@vercel/functions'
import { buildTaskTitle } from '@/lib/clickup'
import { zoneNaarIso, dag as dagVan } from '@/lib/agenda/model'
import { appPersonen, kiesPersoon } from '@/lib/agenda/app-taken-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { rijOfFout } from '@/lib/leesfout'
import {
  GEEN_CONTENTKALENDER, contentRef, kiesContentLijst, planContentSync,
  type AgendaTaakStand, type ContentVoorAgenda,
} from '@/lib/content/agenda-sync'

type Admin = SupabaseClient
const nu = () => new Date().toISOString()
const vandaagBE = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export type ContentLijst = { ok: true; lijstId: string; pad: string } | { ok: false; fout: string }

/** Agenda → klant → contentkalender. Bestaat ze niet: de fout, nooit iets aanmaken. Niet te lezen is niet "bestaat niet": dan stopt het. */
export async function contentkalenderVan(admin: Admin, clientId: string): Promise<ContentLijst> {
  const top = rijOfFout(await admin.from('ag_mappen').select('id, parent_id, naam').eq('client_id', clientId).is('verwijderd_op', null))
  const hoofd = (top ?? []) as { id: string; parent_id: string | null; naam: string }[]
  if (!hoofd.length) return { ok: false, fout: GEEN_CONTENTKALENDER }
  const sub = rijOfFout(await admin.from('ag_mappen').select('id, parent_id, naam').in('parent_id', hoofd.map((m) => m.id)).is('verwijderd_op', null))
  const mappen = [...hoofd, ...((sub ?? []) as typeof hoofd)]
  const lijsten = rijOfFout(await admin.from('ag_lijsten').select('id, map_id, naam, volgorde').in('map_id', mappen.map((m) => m.id)).is('verwijderd_op', null))
  const l = kiesContentLijst(mappen, (lijsten ?? []) as { id: string; map_id: string | null; naam: string; volgorde: number | null }[])
  if (!l) return { ok: false, fout: GEEN_CONTENTKALENDER }
  return { ok: true, lijstId: l.id, pad: `Agenda → ${hoofd[0].naam} → ${l.naam}` }
}

export type ContentSyncUit = { ok: true; pad: string; nieuw: number; bijgewerkt: number; ongewijzigd: number; overgenomen: number } | { ok: false; fout: string }

/** De contentkalender van één klant naar de agenda (vanaf vandaag). */
export async function syncContentNaarAgenda(admin: Admin, clientId: string): Promise<ContentSyncUit> {
  const lijst = await contentkalenderVan(admin, clientId)
  if (!lijst.ok) return lijst
  const vandaag = vandaagBE()
  const { data: rijen, error } = await admin.from('social_content_items')
    .select('id, title, content_type, platform, platforms, status, planned_date, clickup_task_id')
    .eq('client_id', clientId).gte('planned_date', vandaag).order('planned_date')
  if (error) return { ok: false, fout: error.message }
  const items: ContentVoorAgenda[] = ((rijen ?? []) as { id: string; title: string | null; content_type: string | null; platform: string | null; platforms: string[] | null; status: string; planned_date: string; clickup_task_id: string | null }[])
    .map((r) => ({
      id: r.id,
      titel: buildTaskTitle({ content_type: r.content_type ?? 'post', title: r.title ?? '', platforms: r.platforms?.length ? r.platforms : r.platform ? [r.platform] : [] }) || 'Content',
      dag: String(r.planned_date).slice(0, 10),
      gepubliceerd: r.status === 'published',
      clickup_task_id: r.clickup_task_id,
    }))
  if (!items.length) return { ok: true, pad: lijst.pad, nieuw: 0, bijgewerkt: 0, ongewijzigd: 0, overgenomen: 0 }

  // Bestaande taken: met onze ref, of van de oude ClickUp-koppeling (zelfde taaknummer).
  const refs = items.map((i) => contentRef(i.id))
  const cu = items.map((i) => i.clickup_task_id).filter((x): x is string => !!x)
  const velden = 'id, bron_ref, clickup_id, status, start_op, eind_op, velden'
  // Lukt het opzoeken niet, dan stoppen: anders lijkt elke post nieuw en komt er een tweede taak. De planner probeert opnieuw.
  type Taak = AgendaTaakStand & { verwijderd_op?: string | null }
  let bestaand: Taak[]
  try {
    bestaand = (await Promise.all([
      rijenBijIds<Taak>(refs, (blok, a, b) => admin.from('ag_items').select(`${velden}, verwijderd_op`).in('bron_ref', blok).order('id').range(a, b)),
      rijenBijIds<Taak>(cu, (blok, a, b) => admin.from('ag_items').select(velden).in('clickup_id', blok).is('verwijderd_op', null).order('id').range(a, b)),
    ])).flat()
  } catch (e) { return { ok: false, fout: e instanceof Error ? e.message : 'Fout' } }
  const taken = new Map<string, AgendaTaakStand>(bestaand.filter((t) => !t.verwijderd_op).map((t) => [t.id, t]))
  // Deed iemand de taak van een post naar de prullenbak, dan maakt de app ze niet opnieuw.
  const weggehaald = new Set(bestaand.filter((t) => t.verwijderd_op).map((t) => t.bron_ref))

  const stappen = planContentSync(items, [...taken.values()], vandaag).filter((s) => s.soort !== 'nieuw' || !weggehaald.has(contentRef(s.item.id)))
  const inst = await leesInstellingen(true)
  const persoon = kiesPersoon(await appPersonen(admin), { naam: inst.organisatie.planning_persoon || 'Chiara' })
  const { data: klant } = await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle()
  const klantNaam = (klant as { company_name?: string } | null)?.company_name ?? 'de klant'
  /** De planningspersoon op de taak; false = niet gelukt. */
  const wijsToe = async (id: string) => !(await admin.from('ag_toegewezen').upsert({ item_id: id, persoon_id: persoon }, { onConflict: 'item_id,persoon_id', ignoreDuplicates: true })).error

  const tel = { nieuw: 0, bijgewerkt: 0, ongewijzigd: 0, overgenomen: 0 }
  for (const s of stappen) {
    if (s.soort === 'ongewijzigd') {
      if (s.overnemen) { await admin.from('ag_items').update({ bron_ref: contentRef(s.item.id) }).eq('id', s.taak.id); tel.overgenomen++ }
      else tel.ongewijzigd++
      continue
    }
    if (s.soort === 'nieuw') {
      const rij = {
        titel: s.item.titel.slice(0, 300), soort: 'taak', status: s.item.gepubliceerd ? 'klaar' : 'open',
        ...(s.item.gepubliceerd ? { afgerond_op: nu(), afgerond_door: 'Contentkalender' } : {}),
        lijst_id: lijst.lijstId, client_id: clientId, heel_dag: true, start_op: null, eind_op: zoneNaarIso(s.item.dag, '04:00'),
        labels: [], eigenaar_id: persoon, gemaakt_door: 'Contentkalender', in_app_gewijzigd_op: nu(),
        beschrijving: `Uit de contentkalender van ${klantNaam}.`, bron_ref: contentRef(s.item.id), velden: {},
      }
      const { data, error: e } = await admin.from('ag_items').insert(rij).select('id').single()
      if (e || !data) continue // bv. tegelijk aangemaakt (unieke ref): de volgende ronde ziet ze
      const id = (data as { id: string }).id
      // Pas "bij" als er iemand op staat: zonder deze stand maakt de volgende ronde de taak af, anders bleef ze van niemand.
      if (persoon && await wijsToe(id)) await admin.from('ag_items').update({ velden: { content_sync: s.hash } }).eq('id', id)
      tel.nieuw++
      continue
    }
    // Bijwerken: titel, dag (uren blijven als de taak een uur had) en afvinken bij publiceren.
    const patch: Record<string, unknown> = {
      titel: s.item.titel.slice(0, 300), velden: { ...(s.taak.velden ?? {}), content_sync: s.hash }, updated_at: nu(),
      ...(s.overnemen ? { bron_ref: contentRef(s.item.id) } : {}),
      ...(s.afvinken ? { status: 'klaar', afgerond_op: nu(), afgerond_door: 'Contentkalender' } : {}),
    }
    // Onze eigen taak zonder stand: bij het aanmaken kwam er nog niemand op, dus nu alsnog.
    if (persoon && !s.overnemen && !s.taak.velden?.content_sync) {
      if (!(await wijsToe(s.taak.id))) continue
      patch.eigenaar_id = persoon
    }
    const verschuif = (iso: string | null) => iso ? zoneNaarIso(s.item.dag, new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))) : null
    const huidigeDag = s.taak.start_op ? dagVan(s.taak.start_op) : s.taak.eind_op ? dagVan(s.taak.eind_op) : null
    if (huidigeDag !== s.item.dag) {
      if (s.taak.start_op) { patch.start_op = verschuif(s.taak.start_op); patch.eind_op = verschuif(s.taak.eind_op) }
      else patch.eind_op = zoneNaarIso(s.item.dag, '04:00')
    }
    await admin.from('ag_items').update(patch).eq('id', s.taak.id)
    if (s.overnemen) tel.overgenomen++
    else tel.bijgewerkt++
  }
  return { ok: true, pad: lijst.pad, ...tel }
}

/** Alle klanten met geplande content (de planner, elke paar minuten). Een klant zonder lijst slaat over. */
export async function syncAlleContentkalenders(admin: Admin, budgetMs = 20_000): Promise<{ klanten: number; fouten: { clientId: string; fout: string }[] }> {
  const start = Date.now()
  const rijen = await alleRijen<{ client_id: string | null }>((a, b) => admin.from('social_content_items').select('client_id').gte('planned_date', vandaagBE()).order('id').range(a, b))
  const ids = [...new Set(rijen.map((r) => r.client_id).filter((x): x is string => !!x))]
  const fouten: { clientId: string; fout: string }[] = []
  let klanten = 0
  for (const id of ids) {
    if (Date.now() - start > budgetMs) break
    try {
      const r = await syncContentNaarAgenda(admin, id)
      if (!r.ok) fouten.push({ clientId: id, fout: r.fout })
      else klanten++
    } catch (e) { fouten.push({ clientId: id, fout: e instanceof Error ? e.message : 'Fout' }) }
  }
  return { klanten, fouten }
}

/** Na een wijziging aan de contentkalender: na het antwoord, stil (de planner pakt het anders op). */
export function naContentWijziging(admin: Admin, clientId: string | null | undefined): void {
  if (!clientId) return
  waitUntil(syncContentNaarAgenda(admin, clientId).then(() => undefined, (e) => { console.error('[content-agenda]', e) }))
}
