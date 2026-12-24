import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { loadCore } from '@/lib/finance-data'
import { costActive, toMonthly, type CostEntry } from '@/lib/finance'
import { leesFiscaal } from '@/lib/fiscaal/server'
import { afsluitdata, BV_OPRICHTING } from '@/lib/fiscaal/model'
import { leesActorNamen } from '@/lib/actor-namen'
import { leesPlan, bewaarbaar, boekjaarVan, type MaandBasis, type PlanInstellingen } from './model'

/**
 * Databanklaag van de financiële planning. Alles komt uit wat er al is:
 * de facturen en Kosten via loadCore (zelfde cijfers als Financiën), de
 * instellingen van Boekhouding & Fiscaal voor het boekjaar van de BV, en de
 * planning zelf (lonen, doel) in app_settings.financiele_planning.
 */

const SLEUTEL = 'financiele_planning'

export type KostCategorie = { categorie: string; terugkerend: number; eenmalig: number }

export type PlanBasis = {
  jaar: number
  basis: MaandBasis[]
  instellingen: PlanInstellingen
  /** Welk boekjaar van de BV dit kalenderjaar is (0 = vóór de oprichting). */
  boekjaarNr: number
  /** Aantal boekjaren tussen dat van de inbreng (de oprichting) en dit jaar. */
  vvprNaInbreng: number
  costs: CostEntry[]
  door: Record<string, string>
  kostenPerCategorie: KostCategorie[]
  vandaag: string
}

const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

export async function laadPlanning(jaar: number): Promise<PlanBasis> {
  const admin = createAdminSupabaseClient()
  const [core, { data: rij }, fiscaal] = await Promise.all([
    loadCore(jaar),
    admin.from('app_settings').select('value').eq('key', SLEUTEL).maybeSingle(),
    leesFiscaal(admin).catch(() => null),
  ])
  const instellingen = leesPlan(rij?.value)
  const afsluit = fiscaal ? afsluitdata(fiscaal, jaar + 1) : []
  const boekjaarNr = afsluit.length ? boekjaarVan(jaar, afsluit, BV_OPRICHTING) : Math.max(0, jaar - Number(BV_OPRICHTING.slice(0, 4)) + 1)
  const vvprNaInbreng = Math.max(0, boekjaarNr - 1)

  const costs = core.costs
  const basis: MaandBasis[] = core.monthly.map((m) => {
    let vaste = 0, eenmalig = 0, btwAftrekbaar = 0
    for (const c of costs) {
      let bedrag = 0
      if (c.type === 'recurring' && costActive(c, jaar, m.mi)) { bedrag = toMonthly(Number(c.amount_excl), c.billing_frequency); vaste += bedrag }
      if (c.type === 'one_time' && c.cost_date) { const d = new Date(c.cost_date); if (d.getFullYear() === jaar && d.getMonth() === m.mi) { bedrag = Number(c.amount_excl); eenmalig += bedrag } }
      btwAftrekbaar += bedrag * (Number(c.vat_pct) || 0) / 100
    }
    return {
      maand: `${jaar}-${String(m.mi + 1).padStart(2, '0')}`,
      omzetGefactureerd: m.omzetInvoiced, omzetTeFactureren: m.omzetOpen,
      btwGefactureerd: m.btwInvoiced, btwTeFactureren: m.btwOpen,
      interneKosten: core.factuurKostPerMonth[m.mi] ?? 0,
      vasteKosten: vaste, eenmaligeKosten: eenmalig,
      andereKosten: (core.kantoorKostPerMonth[m.mi] ?? 0) + (core.setterPerMonth[m.mi] ?? 0),
      btwAftrekbaar,
    }
  })

  // Kosten per categorie over het jaar: wat we vast betalen en wat eenmalig was.
  const perCat = new Map<string, KostCategorie>()
  const tel = (cat: string, soort: 'terugkerend' | 'eenmalig', v: number) => {
    if (!(v > 0)) return
    const k = perCat.get(cat) ?? { categorie: cat, terugkerend: 0, eenmalig: 0 }
    k[soort] += v; perCat.set(cat, k)
  }
  for (const c of costs) {
    for (let mi = 0; mi < 12; mi++) {
      if (c.type === 'recurring' && costActive(c, jaar, mi)) tel(c.category || 'Overig', 'terugkerend', toMonthly(Number(c.amount_excl), c.billing_frequency))
    }
    if (c.type === 'one_time' && c.cost_date && new Date(c.cost_date).getFullYear() === jaar) tel(c.category || 'Overig', 'eenmalig', Number(c.amount_excl))
  }
  tel('Interne kosten bij facturen', 'eenmalig', core.factuurKostFY)
  tel('Kantoor', 'terugkerend', core.kantoorKostFY)
  tel('Appointment setters', 'eenmalig', core.setterCostFY)

  const makers = costs.map((x) => ({ id: x.id, u: (x as { created_by?: string | null }).created_by ?? null }))
  const namen = await leesActorNamen(admin, makers.map((m) => m.u)).catch(() => ({} as Record<string, { kort: string }>))
  const door = Object.fromEntries(makers.filter((m) => m.u && namen[m.u!]).map((m) => [m.id, namen[m.u!].kort]))

  return {
    jaar, basis, instellingen, boekjaarNr, vvprNaInbreng, costs, door,
    kostenPerCategorie: Array.from(perCat.values()).sort((a, b) => (b.terugkerend + b.eenmalig) - (a.terugkerend + a.eenmalig)),
    vandaag: vandaagBrussel(),
  }
}

export async function bewaarPlanning(ruw: unknown): Promise<PlanInstellingen> {
  const admin = createAdminSupabaseClient()
  const waarde = bewaarbaar(leesPlan(ruw))
  const { error } = await admin.from('app_settings').upsert({ key: SLEUTEL, value: waarde, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return waarde
}
