import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { loadCore, type FactuurKostRegel, type OmzetRegel, type FinanceCore } from '@/lib/finance-data'
import type { CostEntry } from '@/lib/finance'
import { leesFiscaal, bewaarInstellingen } from '@/lib/fiscaal/server'
import { boekjaren, leesInstellingen, aanslagjaarVan, vennootschapsbijdrageDag, vennootschapsbijdrageVrijAangevraagd, BV_OPRICHTING, type Boekjaar, type Instellingen } from '@/lib/fiscaal/model'
import { leesActorNamen } from '@/lib/actor-namen'
import { paramsVoor } from './belgie'
import { leesPlan, bewaarbaar, type MaandBasis, type PlanInstellingen, type Vbijdrage } from './model'
import { kostenVanMaand } from './detail'

/**
 * Databanklaag van de financiële planning. Alles komt uit wat er al is: de
 * facturen en Kosten via loadCore (zelfde cijfers als Financiën), het boekjaar
 * van de BV uit Boekhouding & Fiscaal (één plek), en de planning zelf (lonen,
 * doel) in app_settings.financiele_planning.
 *
 * Een boekjaar loopt over twee kalenderjaren (1 okt 2026 tot 30 sep 2027 =
 * boekjaar 2027): we laden die jaren tegelijk en nemen de maanden die erin vallen.
 */

const SLEUTEL = 'financiele_planning'

export type BoekjaarKort = { nr: number; label: number; start: string; einde: string }

export type PlanBasis = {
  /** Het boekjaar, genoemd naar het jaar waarin het afsluit. */
  jaar: number
  boekjaar: Boekjaar
  boekjaren: BoekjaarKort[]
  aanslagjaar: number
  basis: MaandBasis[]
  instellingen: PlanInstellingen
  /** Welk boekjaar van de BV dit is (1 = het eerste). */
  boekjaarNr: number
  /** Aantal boekjaren tussen dat van de inbreng (het eerste) en dit. */
  vvprNaInbreng: number
  costs: CostEntry[]
  door: Record<string, string>
  vandaag: string
  /** De opbouw: elke factuur, kost bij een factuur, Kantoor en setters per maand. */
  omzetRegels: OmzetRegel[]
  factuurKosten: FactuurKostRegel[]
  kantoorOmzet: Record<string, number>
  kantoorKost: Record<string, number>
  setters: Record<string, number>
  klanten: Record<string, string>
  vbijdragen: Vbijdrage[]
}

const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

/** De boekjaren die de planning toont: vanaf het eerste tot drie jaar vooruit (minstens vier). */
export function planningBoekjaren(inst: Instellingen, vandaag: string): Boekjaar[] {
  const ditJaar = Number(vandaag.slice(0, 4))
  const alle = boekjaren(inst, ditJaar + 5)
  const tot = alle.filter((b) => b.label <= ditJaar + 3)
  return tot.length >= 4 ? tot : alle.slice(0, Math.max(4, tot.length))
}

export async function laadPlanning(gevraagd: number | null): Promise<PlanBasis> {
  const admin = createAdminSupabaseClient()
  const vandaag = vandaagBrussel()
  const [{ data: rij }, fiscaal] = await Promise.all([
    admin.from('app_settings').select('value').eq('key', SLEUTEL).maybeSingle(),
    leesFiscaal(admin).catch(() => leesInstellingen({})),
  ])
  const lijst = planningBoekjaren(fiscaal, vandaag)
  const boekjaar = lijst.find((b) => b.label === gevraagd)
    ?? lijst.find((b) => b.start <= vandaag && vandaag <= b.einde)
    ?? lijst.find((b) => b.start > vandaag)
    ?? lijst[0]
  const jaren = Array.from(new Set(boekjaar.maanden.map((m) => Number(m.slice(0, 4)))))
  const cores = await Promise.all(jaren.map((j) => loadCore(j)))
  const coreVan = (maand: string): FinanceCore => cores[jaren.indexOf(Number(maand.slice(0, 4)))]

  const instellingen = leesPlan(rij?.value)
  const costs = cores[0].costs
  const inMaanden = (m: string) => boekjaar.maanden.includes(m)

  const kantoorOmzet: Record<string, number> = {}, kantoorKost: Record<string, number> = {}, setters: Record<string, number> = {}
  const basis: MaandBasis[] = boekjaar.maanden.map((maand) => {
    const core = coreVan(maand)
    const mi = Number(maand.slice(5, 7)) - 1
    const m = core.monthly[mi]
    const k = kostenVanMaand(costs, maand)
    kantoorOmzet[maand] = core.kantoorOmzetPerMonth[mi] ?? 0
    kantoorKost[maand] = core.kantoorKostPerMonth[mi] ?? 0
    setters[maand] = core.setterPerMonth[mi] ?? 0
    return {
      maand,
      omzetGefactureerd: m.omzetInvoiced, omzetTeFactureren: m.omzetOpen,
      btwGefactureerd: m.btwInvoiced, btwTeFactureren: m.btwOpen,
      interneKosten: core.factuurKostPerMonth[mi] ?? 0,
      vasteKosten: k.vast, eenmaligeKosten: k.eenmalig,
      andereKosten: kantoorKost[maand] + setters[maand],
      btwAftrekbaar: k.btw,
    }
  })

  const omzetRegels = cores.flatMap((c) => c.omzetRegels).filter((r) => inMaanden(r.maand))
  const factuurKosten = cores.flatMap((c) => c.factuurKostRegels).filter((r) => inMaanden(r.maand))
  const klanten: Record<string, string> = {}
  for (const r of [...omzetRegels, ...factuurKosten]) {
    if (r.client_id && !klanten[r.client_id]) klanten[r.client_id] = cores[0].clientMap.get(r.client_id) ?? ''
  }

  // Vennootschapsbijdrage: elk bijdragejaar waarvan de vervaldag in het boekjaar valt.
  const oprJaar = Number(BV_OPRICHTING.slice(0, 4))
  const vbijdragen: Vbijdrage[] = []
  for (let j = oprJaar; j <= Number(boekjaar.einde.slice(0, 4)); j++) {
    const dag = vennootschapsbijdrageDag(j)
    if (dag >= boekjaar.start && dag <= boekjaar.einde) vbijdragen.push({ jaar: j, dag, bedrag: paramsVoor(j).vennootschapsbijdrage, vrijAangevraagd: vennootschapsbijdrageVrijAangevraagd(j) })
  }

  const makers = costs.map((x) => ({ id: x.id, u: (x as { created_by?: string | null }).created_by ?? null }))
  const namen = await leesActorNamen(admin, makers.map((m) => m.u)).catch(() => ({} as Record<string, { kort: string }>))
  const door = Object.fromEntries(makers.filter((m) => m.u && namen[m.u!]).map((m) => [m.id, namen[m.u!].kort]))

  return {
    jaar: boekjaar.label, boekjaar,
    boekjaren: lijst.map((b) => ({ nr: b.nr, label: b.label, start: b.start, einde: b.einde })),
    aanslagjaar: aanslagjaarVan(boekjaar.einde),
    basis, instellingen, boekjaarNr: boekjaar.nr, vvprNaInbreng: Math.max(0, boekjaar.nr - 1),
    costs, door, vandaag,
    omzetRegels, factuurKosten, kantoorOmzet, kantoorKost, setters, klanten, vbijdragen,
  }
}

export async function bewaarPlanning(ruw: unknown): Promise<PlanInstellingen> {
  const admin = createAdminSupabaseClient()
  const waarde = bewaarbaar(leesPlan(ruw))
  const { error } = await admin.from('app_settings').upsert({ key: SLEUTEL, value: waarde, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return waarde
}

/**
 * Het boekjaar aanpassen vanuit de planning: het staat in Boekhouding & Fiscaal
 * (één plek), dus ook de fiscale taken volgen.
 */
export async function bewaarBoekjaar(b: { eerste_start: unknown; eerste_einde: unknown; einde: unknown }): Promise<Instellingen> {
  const admin = createAdminSupabaseClient()
  const huidig = await leesFiscaal(admin)
  const dag = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  const md = (v: unknown) => (typeof v === 'string' && /^\d{2}-\d{2}$/.test(v) ? v : null)
  const start = dag(b.eerste_start), einde = dag(b.eerste_einde)
  if (start && einde && start >= einde) throw new Error('Het eerste boekjaar moet beginnen vóór het afsluit.')
  return bewaarInstellingen(admin, {
    ...huidig,
    bv: { ...huidig.bv, eerste_boekjaar_start: start, eerste_boekjaar_einde: einde, boekjaar_einde: md(b.einde) ?? huidig.bv.boekjaar_einde },
  })
}
