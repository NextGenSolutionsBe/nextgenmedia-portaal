// De maanden van een maandreeks (Facturen → Terugkerend) voor Gefactureerd en Werkvoorraad.
// Een maand zonder eigen factuur staat enkel bij de reeks, niet in `invoices`: ze komt hier als
// een gewone factuurrij uit, zodat ze gewoon mee opgeteld wordt.

import { bouwFeiten, type RuweMaand, type RuweReeks } from '@/lib/omzet/analyse'
import { billingDateFor, normalizeInvoiceStatus, shiftYM } from '@/lib/invoices'

export type Reeks = RuweReeks & { invoice_day?: string | null }
export type FactuurRij = { invoice_date: string; amount_excl: number; bedrijf: string | null; kind: null }

const jm = (v: string | null | undefined) => (v && /^\d{4}-\d{2}/.test(v) ? v.slice(0, 7) : null)

/** Maanden die al vertrokken: dezelfde regel als de Omzetrapportage (bouwFeiten), zodat beide schermen hetzelfde zeggen. */
export function gefactureerdeMaanden(reeksen: Reeks[], maanden: RuweMaand[]): FactuurRij[] {
  const dag = new Map(reeksen.map((r) => [r.id, r.invoice_day]))
  const metDatum = maanden.map((m) => ({ ...m, billing_date: m.billing_date ?? billingDateFor(m.month.slice(0, 7), dag.get(m.recurring_id)) }))
  return bouwFeiten([], [], reeksen, metDatum).map((f) => ({ invoice_date: f.datum, amount_excl: f.bedrag / 100, bedrijf: f.bedrijf ?? null, kind: null }))
}

/**
 * Maanden die nog te factureren zijn, van de start tot het einde van de reeks. Een reeks zonder
 * einde telt een jaar vooruit, zoals een contract zonder looptijd. Weggehaald of geannuleerd telt
 * niet, en een maand met een eigen factuur telt via die factuur.
 */
export function openMaanden(reeksen: Reeks[], maanden: RuweMaand[], dezeMaand: string): FactuurRij[] {
  const rijVan = new Map(maanden.map((m) => [`${m.recurring_id}:${m.month.slice(0, 7)}`, m]))
  const uit: FactuurRij[] = []
  for (const r of reeksen) {
    const start = jm(r.start_month)
    if (!r.active || r.deleted_at || !start) continue
    const eind = jm(r.end_month) ?? shiftYM(dezeMaand, 11)
    for (let m = start, i = 0; m <= eind && i < 240; m = shiftYM(m, 1), i++) {
      const rij = rijVan.get(`${r.id}:${m}`)
      if (rij && (rij.invoice_id || rij.verwijderd_op || normalizeInvoiceStatus(rij.status) !== 'te_versturen')) continue
      uit.push({ invoice_date: rij?.billing_date ?? billingDateFor(m, r.invoice_day), amount_excl: Number(rij?.amount_excl ?? r.amount_excl) || 0, bedrijf: r.bedrijf ?? null, kind: null })
    }
  }
  return uit
}
