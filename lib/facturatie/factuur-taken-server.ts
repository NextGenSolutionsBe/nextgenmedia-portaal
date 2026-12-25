import 'server-only'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { laadMomenten } from './planner'
import { vandaagBrussel } from './planner-model'
import { appPersonen, kiesPersoon, maakAppTaak, notitieBijAppTaak, deadlineVan } from '@/lib/agenda/app-taken-server'
import { nieuweBeschrijving } from '@/lib/agenda/eigen-tekst'
import { alleRijen } from '@/lib/alle-rijen'
import { BRON_PREFIX, SLOT, venster, groepeer, beslis, vasteId, taakTitel, taakBeschrijving, afdrukVan, leesRef, type Bestaand, type Groep } from './factuur-taken'

/**
 * Facturen → Agenda: per dag waarop iets te factureren staat één taak voor wie
 * de facturen verstuurt. Loopt na elke wijziging in Facturen (op de
 * achtergrond) en als vangnet in de planner. Regels in factuur-taken.ts.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const nu = () => new Date().toISOString()
const DOOR = 'De app'
/** Hoogstens zoveel taken aanmaken of bijwerken per ronde (de rest volgt de volgende keer). */
const MAX_PER_RONDE = 60

type Rij = Bestaand & { bron_ref: string; titel: string; beschrijving: string | null; deadline_op: string | null; updated_at: string; verwijderd_op: string | null }

export async function syncFactuurTaken(admin: Admin): Promise<{ gemaakt: number; bijgewerkt: number; afgevinkt: number; heropend: number }> {
  const telling = { gemaakt: 0, bijgewerkt: 0, afgevinkt: 0, heropend: 0 }
  const vandaag = vandaagBrussel()

  const rijen = await alleRijen<Rij>((a, b) => admin.from('ag_items')
    .select('id, bron_ref, status, afgerond_door, velden, titel, beschrijving, deadline_op, updated_at, verwijderd_op')
    .like('bron_ref', `${BRON_PREFIX}%`).order('id').range(a, b))
  const bestaand = new Map<string, Rij>()
  /** Wat er in een taak stond die iemand naar de prullenbak deed. */
  const weggehaald = new Map<string, Set<string>>()
  let oudsteOpen: string | null = null
  for (const r of rijen) {
    const ref = leesRef(r.bron_ref)
    if (!ref) continue
    if (r.verwijderd_op) { weggehaald.set(r.bron_ref, new Set([...(weggehaald.get(r.bron_ref) ?? []), ...(r.velden?.facturen?.open ?? [])])); continue }
    bestaand.set(r.bron_ref, r)
    if (r.status !== 'klaar' && (!oudsteOpen || ref.datum < oudsteOpen)) oudsteOpen = ref.datum
  }

  const { van, tot } = venster(vandaag, oudsteOpen)
  const [{ momenten }, personen] = await Promise.all([laadMomenten(admin, van, tot, vandaag, { streng: true }), appPersonen(admin).catch(() => [])])
  // Zonder personen hoort elke factuur bij niemand, en dan zou de app de taken van nu afvinken. De volgende ronde leest opnieuw.
  if (!personen.length) return telling
  const perNaam = new Map<string, string | null>()
  const persoonVan = (naam: string | null) => {
    const k = (naam ?? '').trim()
    if (!perNaam.has(k)) perNaam.set(k, k ? kiesPersoon(personen, { naam: k }) : null)
    return perNaam.get(k) ?? null
  }
  const groepen = groepeer(momenten, persoonVan)

  // Alle refs: elke groep, en elke bestaande taak binnen het venster (die kan leeg geworden zijn).
  const refs = new Set<string>(groepen.keys())
  for (const [ref] of bestaand) { const d = leesRef(ref)?.datum; if (d && d >= van && d <= tot) refs.add(ref) }

  let werk = 0
  for (const ref of [...refs].sort()) {
    if (werk >= MAX_PER_RONDE) break
    const g: Groep | null = groepen.get(ref) ?? null
    const b = bestaand.get(ref) ?? null
    const actie = beslis(g, b, weggehaald.get(ref))
    if (actie.soort === 'niets') continue
    werk++
    const vorige = b?.velden?.facturen?.tekst ?? ''
    const tekst = g ? taakBeschrijving(g) : vorige
    const velden = (extra: Record<string, unknown> | null) => ({ ...(extra ?? {}), facturen: { open: g?.open.map(vasteId) ?? [], afdruk: g ? afdrukVan(g) : '', tekst } })

    if (actie.soort === 'maak' && g) {
      const id = await maakAppTaak(admin, {
        bron_ref: ref, titel: taakTitel(g), beschrijving: tekst, deadline: g.datum,
        lijst: 'algemeen', toegewezen: g.persoonId ? [g.persoonId] : [], gemaakt_door: DOOR,
      }).catch((e) => { console.warn('[factuur-taken]', ref, e instanceof Error ? e.message : e); return null })
      if (!id) continue // de volgende ronde maakt ze, de andere dagen gaan door
      await admin.from('ag_items').update({ velden: velden(null) }).eq('id', id)
      telling.gemaakt++
      continue
    }
    if (!b) continue
    // Enkel als de taak nog is zoals ze gelezen werd: typte iemand er intussen iets bij (Dag afsluiten,
    // Nog nodig), dan volgt ze de volgende ronde, met die tekst erbij.
    const bewaar = async (patch: Record<string, unknown>) => {
      const { data } = await admin.from('ag_items').update({ ...patch, in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', b.id).eq('updated_at', b.updated_at).select('id')
      return !!data?.length
    }

    if (actie.soort === 'sluit_leeg') {
      if (!(await bewaar({ status: 'klaar', afgerond_op: nu(), afgerond_door: DOOR, velden: velden(b.velden as Record<string, unknown> | null) }))) continue
      await notitieBijAppTaak(admin, b.id, 'Op deze dag staat niets meer te factureren (verzet of weggehaald in Facturen).')
      telling.afgevinkt++
      continue
    }

    if (actie.soort === 'werk_bij' && g) {
      const patch: Record<string, unknown> = {
        titel: actie.sluit ? b.titel : taakTitel(g),
        ...nieuweBeschrijving(tekst, b.beschrijving, SLOT, vorige),
        velden: velden(b.velden as Record<string, unknown> | null),
      }
      // De dag volgt de factuurdatum; enkel als de taak nog geen deadline had (iemand kan ze in de agenda verzet hebben).
      if (!b.deadline_op) patch.deadline_op = deadlineVan(g.datum)
      if (actie.sluit) { patch.status = 'klaar'; patch.afgerond_op = nu(); patch.afgerond_door = DOOR }
      if (actie.heropen) { patch.status = 'open'; patch.afgerond_op = null; patch.afgerond_door = null }
      if (!(await bewaar(patch))) continue
      if (actie.heropen && actie.reden) await notitieBijAppTaak(admin, b.id, actie.reden)
      if (actie.sluit) telling.afgevinkt++
      else if (actie.heropen) telling.heropend++
      else telling.bijgewerkt++
    }
  }
  return telling
}

// ── Na een wijziging in Facturen ─────────────────────────────────────────────
// Eén ronde tegelijk per serverinstantie; komt er intussen nog een wijziging,
// dan volgt er nog één ronde na de lopende (nooit tien na elkaar).
let bezig: Promise<void> | null = null
let nogEens = false

function ronde(): Promise<void> {
  if (bezig) { nogEens = true; return bezig }
  bezig = (async () => {
    try {
      do {
        nogEens = false
        await syncFactuurTaken(createAdminSupabaseClient()).catch((e) => console.error('[factuur-taken]', e))
      } while (nogEens)
    } finally { bezig = null }
  })()
  return bezig
}

/** Op de achtergrond, na het antwoord: de taken in de agenda volgen Facturen. */
export function naFactuurWijziging(): void {
  try { waitUntil(ronde()) } catch { void ronde() }
}

/** Een route-handler die na een geslaagde schrijfactie de agenda laat volgen. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function metFactuurTaken<A extends any[]>(handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    const res = await handler(...args)
    if (res.ok) naFactuurWijziging()
    return res
  }
}
