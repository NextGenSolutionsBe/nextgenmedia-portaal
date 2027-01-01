// Pure helpers voor het facturenpaneel (client-safe).

import { dagBrussel } from '@/lib/personeel/tijd'

// Betaald/onbetaald bestaat niet meer in deze module — enkel verstuur-opvolging.
export const INVOICE_STATUSES = ['te_versturen', 'verstuurd', 'geannuleerd', 'gecrediteerd'] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  te_versturen: 'Te versturen',
  verstuurd: 'Verstuurd',
  geannuleerd: 'Geannuleerd',
  gecrediteerd: 'Gecrediteerd',
}
// Grijs = nog te versturen (geen foutstatus), groen = verstuurd, rood = geannuleerd/gecrediteerd — overal dezelfde kleuren.
export const INVOICE_STATUS_CLS: Record<string, string> = {
  te_versturen: 'bg-gray-100 text-gray-700',
  verstuurd: 'bg-green-100 text-green-800',
  geannuleerd: 'bg-red-100 text-red-700',
  gecrediteerd: 'bg-red-100 text-red-700',
}

/** Zet oude statuswaarden om naar het nieuwe model (backward-compatible). */
export function normalizeInvoiceStatus(s: string | null | undefined): InvoiceStatus {
  switch (s) {
    case 'verstuurd': case 'gefactureerd': case 'betaald': return 'verstuurd'
    case 'geannuleerd': return 'geannuleerd'
    case 'gecrediteerd': return 'gecrediteerd'
    default: return 'te_versturen' // te_factureren / onbekend / null
  }
}

export const DEFAULT_VAT = 21

/** Het bewaarde btw-tarief: 0% (verlegd, buiten de EU) is een echt tarief, enkel leeg of onzin wordt de standaard. */
export function btwOfStandaard(v: unknown, standaard = DEFAULT_VAT): number {
  if (v === null || v === undefined || v === '') return standaard
  const n = Number(v)
  return Number.isFinite(n) ? n : standaard
}

/** De betaaltermijn in dagen: 0 (contant) is een echte termijn, enkel leeg of onzin wordt de standaard. */
export function termijnOfStandaard(v: unknown, standaard = 30): number {
  if (v === null || v === undefined || v === '') return standaard
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : standaard
}

/**
 * Bestaat deze factuur nog? Geannuleerd of gecrediteerd niet, behalve als ze samengevoegd is:
 * dan staat ze op geannuleerd, maar haar bedrag zit in de factuur waar ze in zit.
 */
export function factuurBestaat(f: { status?: string | null; gebundeld_in?: string | null; cancelled_at?: string | null }): boolean {
  if (f.gebundeld_in) return true
  return !f.cancelled_at && f.status !== 'geannuleerd' && f.status !== 'gecrediteerd'
}

/** Bedrag incl. btw, op 2 decimalen. */
export function inclFromExcl(excl: number, vatPct: number): number {
  return Math.round(excl * (1 + vatPct / 100) * 100) / 100
}

const MONTHS_NL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']

/** 'YYYY-MM' → 'juni 2026' */
export function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS_NL[(m - 1) % 12]} ${y}`
}

export function thisMonthYM(d = new Date()): string {
  return dagBrussel(d).slice(0, 7)
}

export function shiftYM(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Laatste kalenderdag van een maand → 'YYYY-MM-DD' (standaard facturatiedatum). */
export function lastDayOfMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, m, 0) // dag 0 van volgende maand = laatste dag huidige
  return `${y}-${String(m).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Factuurdag voor recurring facturen: dag 1, dag 15, laatste dag van de maand, of de
// laatste dag van de maand ervoor (21 dec 2026, op vraag: wat op de 1ste stond, staat op
// de laatste dag van de maand ervoor; de maand van januari wordt zo op 31 december gefactureerd).
export const INVOICE_DAYS = ['first', 'mid', 'last', 'prev_last'] as const
export type InvoiceDay = (typeof INVOICE_DAYS)[number]
export const INVOICE_DAY_LABEL: Record<string, string> = {
  first: 'Dag 1', mid: 'Dag 15', last: 'Laatste dag van de maand', prev_last: 'Laatste dag van de maand ervoor',
}

/** Facturatiedatum 'YYYY-MM-DD' voor een maand op basis van de gekozen factuurdag. */
export function billingDateFor(ym: string, day: string | null | undefined): string {
  if (day === 'first') return `${ym}-01`
  if (day === 'mid') return `${ym}-15`
  if (day === 'prev_last') return lastDayOfMonth(shiftYM(ym, -1))
  return lastDayOfMonth(ym)
}

/**
 * De maanden van reeksen die in dit jaar tellen, met de maand waarin: die van hun factuurdatum, zoals in Facturen
 * (januari kan op 31 december gefactureerd worden). `bewaard` = de maanden met een eigen rij, en dus een eigen datum.
 */
export function reeksMaandenVanJaar<R extends { id: string; invoice_day?: string | null }>(
  reeksen: R[], bewaard: { recurring_id: string; month: string; billing_date?: string | null }[], jaar: number,
): { r: R; maand: string; telt: string }[] {
  const eigen = new Map<string, Map<string, string | null>>()
  for (const m of bewaard) eigen.set(m.recurring_id, (eigen.get(m.recurring_id) ?? new Map()).set(m.month, m.billing_date ?? null))
  const venster = Array.from({ length: 14 }, (_, k) => shiftYM(`${jaar}-01`, k - 1))
  return reeksen.flatMap((r) => {
    const datums = eigen.get(r.id)
    return [...new Set([...venster, ...(datums?.keys() ?? [])])].map((maand) => ({ r, maand, telt: (datums?.get(maand) ?? billingDateFor(maand, r.invoice_day)).slice(0, 7) }))
  }).filter((x) => x.telt.startsWith(`${jaar}-`))
}

// ── Omzet → maandbedragen ────────────────────────────────────────────────────
export type RevenueEntry = {
  id: string
  client_id: string | null
  service_slug: string | null
  type: string                 // 'recurring' | 'one_time'
  title: string | null
  amount_per_month: number | null
  start_month: string | null   // date
  end_month: string | null     // date
  amount: number | null
  transaction_month: string | null
}

export type ExpandedRevenue = {
  revenue_id: string
  client_id: string | null
  service_slug: string | null
  amount_excl: number
  type: string
  title: string | null
  start_month?: string | null   // enkel bij recurring (YYYY-MM)
  end_month?: string | null     // enkel bij recurring (YYYY-MM)
}

// ── Recurring facturen → maand ───────────────────────────────────────────────
export type RecurringInvoice = {
  id: string; client_id: string | null; service_slug: string | null
  start_month: string; end_month: string | null
  description: string | null; amount_excl: number; vat_pct: number; amount_incl: number
  active: boolean; revenue_id: string | null; invoice_day?: string | null
}

/** Is een recurring factuur actief in maand 'YYYY-MM'? */
export function recurringActiveInMonth(r: RecurringInvoice, month: string): boolean {
  if (!r.active) return false
  const start = (r.start_month ?? '').slice(0, 7)
  const end = r.end_month ? r.end_month.slice(0, 7) : null
  if (!start) return false
  return start <= month && (!end || month <= end)
}

/**
 * Een maand die al gefactureerd is, met het bedrag op de maand zelf. Die blijft bestaan (en meetellen)
 * als de start of het einde van de reeks later verschuift. Een maand met een eigen factuur telt via die factuur.
 */
export function maandIsGefactureerd(rij: { status?: string | null; invoice_id?: string | null; verwijderd_op?: string | null } | null | undefined): boolean {
  return !!rij && !rij.invoice_id && !rij.verwijderd_op && normalizeInvoiceStatus(rij.status) === 'verstuurd'
}

const ym = (date: string | null) => (date ? date.slice(0, 7) : null)

/** Omzet (excl. btw) per omzetrecord voor een bepaalde maand 'YYYY-MM'. */
export function expandRevenueForMonth(entries: RevenueEntry[], month: string): ExpandedRevenue[] {
  const out: ExpandedRevenue[] = []
  for (const e of entries) {
    if (e.type === 'recurring') {
      const start = ym(e.start_month)
      const end = ym(e.end_month)
      if (!start) continue
      if (start <= month && (!end || month <= end)) {
        out.push({ revenue_id: e.id, client_id: e.client_id, service_slug: e.service_slug, amount_excl: Number(e.amount_per_month) || 0, type: 'recurring', title: e.title, start_month: start, end_month: end })
      }
    } else {
      if (ym(e.transaction_month) === month) {
        out.push({ revenue_id: e.id, client_id: e.client_id, service_slug: e.service_slug, amount_excl: Number(e.amount) || 0, type: 'one_time', title: e.title })
      }
    }
  }
  return out
}
