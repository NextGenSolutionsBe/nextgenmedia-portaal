// Maanden van een terugkerende reeks in de export naar het facturatieprogramma.
// Pure regels, getest in tests/facturen-verzenden.test.ts.

import { DEFAULT_VAT, billingDateFor } from '@/lib/invoices'
import { dagBrussel, plusDagen } from '@/lib/facturatie/planner-model'
import { maandenTussen, verschuifMaanden } from '@/lib/facturatie/maanden'
import { maandInhoud } from '@/lib/facturatie/reeks'

/**
 * De datum die op de factuur zelf staat (pdf en Peppol): de dag waarop ze vertrok. Vóór 16 december 2026 maakte de
 * app geen facturen en is `sent_at` enkel de klik op Gefactureerd: dan geldt de datum uit Facturen.
 */
export const factuurDag = (verstuurdOp: string | null | undefined, datum: string): string =>
  (verstuurdOp && verstuurdOp >= APP_MAAKT_FACTUREN ? dagBrussel(verstuurdOp) ?? datum : datum)
/** Vanaf deze dag maakt de app de facturen zelf. */
export const APP_MAAKT_FACTUREN = '2026-12-16'

/** Tot wanneer de klant tijd heeft, zoals het op de factuur staat: haar datum plus de betaaltermijn. Daarvoor: de vervaldatum uit Facturen. */
export const vervaldagOpFactuur = (verstuurdOp: string | null | undefined, datum: string, termijn: number, inFacturen?: string | null): string =>
  (verstuurdOp && verstuurdOp >= APP_MAAKT_FACTUREN ? plusDagen(factuurDag(verstuurdOp, datum), termijn) : inFacturen || plusDagen(datum, termijn))

export type ExportMaand = { recurring_id: string; month: string; billing_date: string | null; sent_at?: string | null; amount_excl: number | string | null; vat_pct: number | string | null; extern_factuurnummer: string | null; verwijderd_op?: string | null; cancelled_at?: string | null; status?: string | null; factuur_inhoud?: unknown }
export type ExportReeks = { id: string; client_id: string | null; description: string | null; service_slug: string | null; dienst: string | null; bedrijf: string | null; klant_referentie: string | null; start_month: string | null; invoice_day: string | null; amount_excl: number | string | null; vat_pct: number | string | null; created_by?: string | null }
export type ExportMaandRegel = { reeks: ExportReeks; datum: string; omschrijving: string; referentie: string; nummer: string; excl: number; pct: number }

const getal = (v: number | string | null | undefined): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/**
 * Een gefactureerde maand zonder eigen factuur is ook een factuur: haar eigen bedrag en
 * datum als die er zijn, anders die van de reeks. Een maandnaam in de titel schuift mee.
 */
export function exportMaanden(maanden: ExportMaand[], reeksen: ExportReeks[], van: string, tot: string): ExportMaandRegel[] {
  const per = new Map(reeksen.map((r) => [r.id, r]))
  const uit: ExportMaandRegel[] = []
  for (const m of maanden) {
    const reeks = per.get(m.recurring_id)
    if (!reeks || m.verwijderd_op || m.cancelled_at) continue
    const maand = m.month.slice(0, 7)
    const datum = factuurDag(m.sent_at, String(m.billing_date ?? billingDateFor(maand, reeks.invoice_day)).slice(0, 10))
    if (datum < van || datum > tot) continue
    // Veranderde de reeks na het factureren, dan geldt wat er toen op de factuur stond.
    const vast = maandInhoud(m)
    uit.push({
      reeks, datum, nummer: m.extern_factuurnummer ?? '', referentie: (vast ? vast.klant_referentie : reeks.klant_referentie) ?? '',
      omschrijving: vast ? vast.titel ?? '' : verschuifMaanden(reeks.description ?? '', maandenTussen(String(reeks.start_month ?? maand).slice(0, 7), maand)),
      excl: getal(m.amount_excl) ?? getal(reeks.amount_excl) ?? 0, pct: getal(m.vat_pct) ?? getal(reeks.vat_pct) ?? DEFAULT_VAT,
    })
  }
  return uit.sort((a, b) => a.datum.localeCompare(b.datum))
}
