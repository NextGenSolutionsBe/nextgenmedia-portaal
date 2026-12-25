import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { setterCostByMonth } from '@/lib/sales/setters'
import {
  mergeFiscalSettings, estimateCorporateTax, estimateSocialContribution,
  revenueForMonth, costForMonth, currentMRR, currentRecurringCost, remainingRecurringRevenue,
  type RevenueEntry, type CostEntry, type FiscalSettings,
} from '@/lib/finance'
import { billingDateFor, normalizeInvoiceStatus, recurringActiveInMonth, shiftYM, type RecurringInvoice } from '@/lib/invoices'
import { kantoorPerMaand } from '@/lib/kantoor/finance'
import { directeKostenPerJaar } from '@/lib/facturen/kosten-data'
import { alleRijen } from '@/lib/alle-rijen'

/**
 * Eén kost die bij een factuur gelogd is (onderaanneming, freelancer,
 * materiaal…). Telt mee in de kosten van de maand van die factuur — zo staat
 * dezelfde kost in Facturen (winst per factuur) én in Financiën (kosten per
 * maand), nooit dubbel.
 */
export type FactuurKostRegel = {
  maand: string            // 'YYYY-MM' — de factuurmaand
  invoice_id: string | null
  recurring_id: string | null
  client_id: string | null
  factuur: string | null   // omschrijving van de factuur
  omschrijving: string
  categorie: string | null
  leverancier: string | null
  bedrag: number           // excl. btw
}

/** Factuurregel zoals gebruikt voor de omzetberekening. */
export type InvoiceRow = {
  invoice_month: string | null      // 'YYYY-MM'
  amount_excl: number | null
  status: string | null             // te_factureren | gefactureerd | betaald | geannuleerd
  client_id: string | null
  service_slug: string | null
  /** client = onze omzet; setter_hours/setter_commission = onze kost. */
  kind?: string | null
  /** Voor de btw per maand (Financiële planning). */
  vat_pct?: number | null
  amount_incl?: number | null
  /** Voor de lijst per maand (Financiële planning). */
  id?: string | null
  description?: string | null
  extern_factuurnummer?: string | null
}

/** Eén factuur of maand van een reeks zoals ze in de omzet van een maand telt (Financiële planning). */
export type OmzetRegel = {
  maand: string            // 'YYYY-MM': de maand van de factuurdatum
  /** De maand van de reeks zelf (januari kan op 31 december gefactureerd worden). */
  reeksMaand?: string
  bron: 'invoice' | 'recurring'
  id: string               // factuur-id of reeks-id
  client_id: string | null
  omschrijving: string
  nummer: string | null
  bedrag: number           // excl. btw
  btw: number
  gefactureerd: boolean
}

/** Btw op een factuur: incl. − excl. als het incl.-bedrag gekend is, anders excl. × btw-%. */
export const btwVan = (excl: number, incl: number | null | undefined, pct: number | null | undefined): number => {
  const e = Number(excl) || 0
  if (incl !== null && incl !== undefined && Number.isFinite(Number(incl)) && Number(incl) !== 0) return Number(incl) - e
  return e * (Number(pct) || 0) / 100
}

/** Het bedrag waarmee een maand van een reeks gefactureerd is (bewaard op de maand zelf). */
export type MaandBedrag = { amount_excl: number | null; amount_incl: number | null; vat_pct: number | null; billing_date?: string | null }

export type FinanceCore = {
  settings: FiscalSettings
  entries: RevenueEntry[]
  costs: CostEntry[]
  invoices: InvoiceRow[]
  clientMap: Map<string, string>
  year: number
  // omzet = FEITELIJKE omzet uit facturen (excl. btw, geannuleerde niet meegeteld).
  // omzetRec/omzetOne blijven de oude prognose-uitsplitsing (legacy-pagina's).
  monthly: { mi: number; omzet: number; omzetInvoiced: number; omzetOpen: number; omzetRec: number; omzetOne: number; kostenManual: number; btwInvoiced: number; btwOpen: number }[]
  omzetFY: number; omzetInvoicedFY: number; omzetOpenFY: number; omzetRecFY: number; omzetOneFY: number
  kostenManualFY: number; ebitdaFY: number
  /** Kost van de appointment setters (uren + commissie), per maand en per jaar. */
  setterPerMonth: number[]; setterCostFY: number
  /** Kosten die bij facturen gelogd zijn (Facturen → Kosten en winst), per maand en per jaar. Zitten in kostenManual. */
  factuurKostPerMonth: number[]; factuurKostFY: number; factuurKostRegels: FactuurKostRegel[]
  /** Elke factuur en maand van een reeks die in de omzet telt, per maand (zelfde regels als de bedragen). */
  omzetRegels: OmzetRegel[]
  /** Omzet en kosten uit de samenwerkingen in het Kantoor, per maand en per jaar. */
  kantoorOmzetPerMonth: number[]; kantoorOmzetFY: number
  kantoorKostPerMonth: number[]; kantoorKostFY: number
  jaarloon: number; socialAnnual: number; socialPerQuarter: number
  socialAsCostFY: number; socialPerMonth: number
  winstFY: number; taxFY: number; netFY: number
  mrr: number; recurringCostNow: number; remainingRecurring: number
}

export function computeCore(
  entries: RevenueEntry[], costs: CostEntry[], settings: FiscalSettings, year: number,
  clientMap: Map<string, string>, invoices: InvoiceRow[] = [],
  recurring: RecurringInvoice[] = [], recurringStatus: Map<string, string> = new Map(),
  /** Kost van de appointment setters per maand, in euro. */
  setterPerMonth: number[] = [],
  /** Omzet en kosten uit het Kantoor per maand, in euro. */
  kantoor: { omzet: number[]; kosten: number[] } = { omzet: [], kosten: [] },
  /** Kosten gelogd bij facturen (onderaanneming, materiaal…), per regel. */
  factuurKostRegels: FactuurKostRegel[] = [],
  /** Per 'reeks|maand': wat er echt gefactureerd is. Kost de reeks later meer of minder, dan blijft een oude maand zoals ze was. */
  maandBedrag: Map<string, MaandBedrag> = new Map(),
): FinanceCore {
  // Kosten bij facturen tellen mee in de maand van de factuur.
  const factuurKostPerMonth = Array.from({ length: 12 }, () => 0)
  for (const r of factuurKostRegels) {
    if (r.maand.slice(0, 4) !== String(year)) continue
    const mi = Number(r.maand.slice(5, 7)) - 1
    if (mi >= 0 && mi < 12) factuurKostPerMonth[mi] += r.bedrag
  }
  const factuurKostFY = factuurKostPerMonth.reduce((s, v) => s + v, 0)
  // Een maand van een reeks telt in de maand van haar factuurdatum, zoals in Facturen: januari die op 31 december
  // gefactureerd wordt, is omzet van december.
  const venster = Array.from({ length: 14 }, (_, k) => shiftYM(`${year}-01`, k - 1))
  const metRij = new Map<string, string[]>()
  for (const s of maandBedrag.keys()) { const [id, m] = s.split('|'); metRij.set(id, [...(metRij.get(id) ?? []), m]) }
  const reeksIn = new Map<string, { r: RecurringInvoice; rm: string }[]>()
  for (const r of recurring) for (const rm of new Set([...venster, ...(metRij.get(r.id) ?? [])])) {
    const key = (maandBedrag.get(`${r.id}|${rm}`)?.billing_date ?? billingDateFor(rm, r.invoice_day)).slice(0, 7)
    if (key.startsWith(`${year}-`)) reeksIn.set(key, [...(reeksIn.get(key) ?? []), { r, rm }])
  }
  // Omzet komt uit FACTUREN — losse facturen ÉN terugkerende facturen.
  // Geannuleerde tellen niet mee; bedragen excl. btw (= omzet).
  const omzetRegels: OmzetRegel[] = []
  const invMonth = (mi: number) => {
    const key = `${year}-${String(mi + 1).padStart(2, '0')}`
    let invoiced = 0, open = 0, btwInvoiced = 0, btwOpen = 0
    const add = (amount: number, rawStatus: string | null | undefined, btw = 0, regel?: Omit<OmzetRegel, 'maand' | 'bedrag' | 'btw' | 'gefactureerd'>) => {
      const s = normalizeInvoiceStatus(rawStatus)
      if (s === 'geannuleerd') return
      if (s === 'verstuurd') { invoiced += amount; btwInvoiced += btw }
      else { open += amount; btwOpen += btw }
      if (regel) omzetRegels.push({ ...regel, maand: key, bedrag: amount, btw, gefactureerd: s === 'verstuurd' })
    }
    for (const i of invoices) {
      if ((i.invoice_month ?? '') !== key) continue
      // ALLEEN klantfacturen zijn omzet. Een setter factureert ONS; die staat
      // in dezelfde tabel en zou hier anders als inkomsten meetellen.
      if ((i.kind ?? 'client') !== 'client') continue
      add(Number(i.amount_excl ?? 0), i.status, btwVan(Number(i.amount_excl ?? 0), i.amount_incl, i.vat_pct),
        i.id ? { bron: 'invoice', id: i.id, client_id: i.client_id, omschrijving: i.description ?? '', nummer: i.extern_factuurnummer ?? null } : undefined)
    }
    for (const { r, rm } of reeksIn.get(key) ?? []) {
      const st = recurringStatus.get(`${r.id}|${rm}`) ?? 'te_versturen'
      // Wat al gefactureerd is, blijft omzet, ook als de reeks later korter of later begint.
      if (!recurringActiveInMonth(r, rm) && normalizeInvoiceStatus(st) !== 'verstuurd') continue
      if (st === 'eigen_item') continue   // telt al via de factuur van die maand
      // Het eigen bedrag van die maand (gefactureerd, of enkel voor die maand aangepast), zoals in Facturen.
      const eigen = maandBedrag.get(`${r.id}|${rm}`)
      const v = eigen && eigen.amount_excl !== null ? { excl: Number(eigen.amount_excl), incl: eigen.amount_incl, pct: eigen.vat_pct ?? r.vat_pct } : { excl: Number(r.amount_excl ?? 0), incl: r.amount_incl, pct: r.vat_pct }
      add(v.excl, st, btwVan(v.excl, v.incl, v.pct),
        { bron: 'recurring', id: r.id, reeksMaand: rm, client_id: r.client_id, omschrijving: r.description ?? '', nummer: null })
    }
    return { invoiced, open, total: invoiced + open, btwInvoiced, btwOpen }
  }

  const monthly = Array.from({ length: 12 }, (_, mi) => {
    const r = revenueForMonth(entries, year, mi)   // legacy prognose-uitsplitsing
    const inv = invMonth(mi)
    // Samenwerkingen uit het Kantoor tellen mee vanaf de maand waarin ze
    // afgerond zijn. Ze staan NIET in cost_entries/invoices — ze worden
    // afgeleid (lib/kantoor/finance.ts), zodat ze nooit dubbel tellen en een
    // gewijzigde opdracht meteen doorwerkt.
    const kOmzet = Number(kantoor.omzet[mi] ?? 0)
    const kKost = Number(kantoor.kosten[mi] ?? 0)
    return {
      mi,
      omzet: inv.total + kOmzet,
      omzetInvoiced: inv.invoiced + kOmzet,
      omzetOpen: inv.open,
      omzetRec: r.recurring, omzetOne: r.one_time,
      // Ingevoerde kosten + Kantoor + kosten gelogd bij facturen: samen de
      // bedrijfskosten van die maand (winst = omzet − kosten).
      kostenManual: costForMonth(costs, year, mi) + kKost + factuurKostPerMonth[mi],
      btwInvoiced: inv.btwInvoiced, btwOpen: inv.btwOpen,
    }
  })
  const omzetFY = monthly.reduce((s, m) => s + m.omzet, 0)
  const omzetInvoicedFY = monthly.reduce((s, m) => s + m.omzetInvoiced, 0)
  const omzetOpenFY = monthly.reduce((s, m) => s + m.omzetOpen, 0)
  const omzetRecFY = monthly.reduce((s, m) => s + m.omzetRec, 0)
  const omzetOneFY = monthly.reduce((s, m) => s + m.omzetOne, 0)
  const kostenManualFY = monthly.reduce((s, m) => s + m.kostenManual, 0)
  const kantoorOmzetPerMonth = Array.from({ length: 12 }, (_, mi) => Number(kantoor.omzet[mi] ?? 0))
  const kantoorKostPerMonth = Array.from({ length: 12 }, (_, mi) => Number(kantoor.kosten[mi] ?? 0))
  const kantoorOmzetFY = kantoorOmzetPerMonth.reduce((s, v) => s + v, 0)
  const kantoorKostFY = kantoorKostPerMonth.reduce((s, v) => s + v, 0)

  // Setterkost telt mee als gewone bedrijfskost. Bewust apart bijgehouden en
  // niet in kostenManual gemengd: die staat voor de handmatig ingevoerde
  // kostenposten, en dit wordt automatisch berekend uit gewerkte uren en
  // toegekende commissies.
  //
  // Deze bedragen komen uit dezelfde bron als de setterfacturen (uren en
  // commissie). Ze worden hier ÉÉN keer als kost geteld; de facturen zelf staan
  // bewust buiten de omzet- én kostenberekening, anders telde alles dubbel.
  const setters = Array.from({ length: 12 }, (_, mi) => Number(setterPerMonth[mi] ?? 0))
  const setterCostFY = setters.reduce((s, v) => s + v, 0)

  const ebitdaFY = omzetFY - kostenManualFY - setterCostFY

  const jaarloon = Number(settings.salary_gross_monthly) * Number(settings.salary_months)
  const social = estimateSocialContribution(jaarloon, settings)
  const socialAsCostFY = settings.include_social_as_cost ? social.annual : 0
  const socialPerMonth = socialAsCostFY / 12

  const winstFY = ebitdaFY - socialAsCostFY
  const taxFY = estimateCorporateTax(winstFY, settings)
  const netFY = winstFY - taxFY

  return {
    settings, entries, costs, invoices, clientMap, year, monthly,
    omzetFY, omzetInvoicedFY, omzetOpenFY, omzetRecFY, omzetOneFY, kostenManualFY, ebitdaFY,
    setterPerMonth: setters, setterCostFY,
    factuurKostPerMonth, factuurKostFY, factuurKostRegels: factuurKostRegels.filter((r) => r.maand.slice(0, 4) === String(year)),
    omzetRegels,
    kantoorOmzetPerMonth, kantoorOmzetFY, kantoorKostPerMonth, kantoorKostFY,
    jaarloon, socialAnnual: social.annual, socialPerQuarter: social.perQuarter,
    socialAsCostFY, socialPerMonth, winstFY, taxFY, netFY,
    mrr: currentMRR(entries), recurringCostNow: currentRecurringCost(costs),
    remainingRecurring: remainingRecurringRevenue(entries),
  }
}

export async function loadCore(year: number): Promise<FinanceCore> {
  const admin = createAdminSupabaseClient()
  // Per 1000 gelezen, en een leesfout is een fout: een half boekjaar toont verkeerde cijfers.
  type MaandRij = { recurring_id: string; month: string; status: string; invoice_id: string | null; verwijderd_op: string | null } & MaandBedrag
  const [entries, clients, costs, { data: fiscalRow }, invoices, recurring, recMonths] = await Promise.all([
    alleRijen<RevenueEntry>((a, b) => admin.from('revenue_entries').select('*').order('created_at', { ascending: false }).order('id').range(a, b)).catch(() => [] as RevenueEntry[]),
    // ALLE klanten (ook gearchiveerde) zodat de klantnaam bij een prognose altijd
    // getoond wordt — anders lijkt een correct gekoppelde prognose "ontkoppeld".
    alleRijen<{ id: string; company_name: string }>((a, b) => admin.from('clients').select('id, company_name').order('id').range(a, b)),
    alleRijen<CostEntry>((a, b) => admin.from('cost_entries').select('*').order('created_at', { ascending: false }).order('id').range(a, b)),
    admin.from('fiscal_settings').select('*').eq('year', year).maybeSingle(),
    // Omzetbron: losse facturen van dit boekjaar…
    alleRijen<InvoiceRow>((a, b) => admin.from('invoices').select('id, description, extern_factuurnummer, invoice_month, amount_excl, vat_pct, amount_incl, status, client_id, service_slug, kind').like('invoice_month', `${year}-%`).order('id').range(a, b)),
    // …plus terugkerende facturen (met hun per-maand status).
    alleRijen<RecurringInvoice>((a, b) => admin.from('recurring_invoices').select('*').order('id').range(a, b)),
    // Ook de maand ervoor en erna, en wat met de hand naar dit jaar verzet is: de factuurdatum bepaalt de maand.
    alleRijen<MaandRij>((a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, billing_date, status, invoice_id, verwijderd_op, amount_excl, vat_pct, amount_incl')
      .or(`and(month.gte.${year - 1}-12,month.lte.${year + 1}-01),and(billing_date.gte.${year}-01-01,billing_date.lte.${year}-12-31)`).order('id').range(a, b)),
  ])
  const settings = mergeFiscalSettings(year, fiscalRow)
  const clientMap = new Map(clients.map((c) => [c.id, c.company_name]))
  const recStatus = new Map(
    recMonths
      // Eigen item voor die maand → telt als factuur; verwijderde maand → telt niet.
      .map((m) => [`${m.recurring_id}|${m.month}`, m.verwijderd_op ? 'geannuleerd' : m.invoice_id ? 'eigen_item' : m.status] as const),
  )
  const maandBedrag = new Map(recMonths.map((m) => [`${m.recurring_id}|${m.month}`, { amount_excl: m.amount_excl, amount_incl: m.amount_incl, vat_pct: m.vat_pct, billing_date: m.billing_date }] as const))
  // Kost van de appointment setters. Faalt dit (bv. tabellen nog niet
  // aangemaakt), dan tonen we de financiën gewoon zonder die post in plaats van
  // het hele dashboard te laten stuklopen.
  let setterPerMonth: number[] = []
  try { setterPerMonth = await setterCostByMonth(year) } catch { setterPerMonth = [] }
  // Zelfde principe: haperen de kantoortabellen, dan tonen we de financiën
  // gewoon zonder die bijdrage.
  let kantoor = { omzet: [] as number[], kosten: [] as number[] }
  try { kantoor = await kantoorPerMaand(year) } catch { /* laat leeg */ }
  // Kosten die bij facturen gelogd zijn. Haperen die tabellen, dan tonen we de
  // financiën zonder die post in plaats van het dashboard te laten stuklopen.
  const factuurKostRegels: FactuurKostRegel[] = []
  try {
    const dk = await directeKostenPerJaar(admin, year)
    for (const f of dk.facturen) {
      if (f.berekend.geannuleerd) continue
      const maand = f.kop.invoice_month ?? ''
      for (const k of f.kosten) {
        if (k.status !== 'actief' || k.kostprijs_excl === null) continue
        factuurKostRegels.push({
          maand, invoice_id: f.kop.ref.invoice_id ?? null, recurring_id: f.kop.ref.recurring_id ?? null, client_id: f.kop.client_id,
          factuur: f.kop.omschrijving, omschrijving: k.omschrijving, categorie: k.categorie, leverancier: k.leverancier, bedrag: Number(k.kostprijs_excl),
        })
      }
    }
  } catch { /* laat leeg */ }

  return computeCore(
    entries, costs, settings, year, clientMap, invoices, recurring, recStatus,
    setterPerMonth, kantoor, factuurKostRegels, maandBedrag,
  )
}

// Periode → maandindexen (0-based, inclusief)
export function periodRange(period: 'month' | 'quarter' | 'fy', quarter: number, month: number): [number, number] {
  if (period === 'month') return [month - 1, month - 1]
  if (period === 'quarter') return [(quarter - 1) * 3, (quarter - 1) * 3 + 2]
  return [0, 11]
}

export function readPeriodParams(sp: Record<string, string>) {
  const now = new Date()
  const year = Number(sp.fy) || now.getFullYear()
  const period = (['month', 'quarter', 'fy'].includes(sp.period) ? sp.period : 'fy') as 'month' | 'quarter' | 'fy'
  const quarter = Math.min(4, Math.max(1, Number(sp.q) || (Math.floor(now.getMonth() / 3) + 1)))
  const month = Math.min(12, Math.max(1, Number(sp.mo) || (now.getMonth() + 1)))
  return { year, period, quarter, month }
}

export const MONTHS = ['Jan', 'Feb', 'Mrt', 'Apr', 'Mei', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec']
export const PERIOD_LABEL: Record<string, string> = { month: 'Maand', quarter: 'Kwartaal', fy: 'Boekjaar' }
