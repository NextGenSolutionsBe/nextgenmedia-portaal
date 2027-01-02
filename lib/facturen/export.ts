// Maanden van een terugkerende reeks in de export naar het facturatieprogramma.
// Pure regels, getest in tests/facturen-verzenden.test.ts.

import { DEFAULT_VAT, billingDateFor } from '@/lib/invoices'
import { dagBrussel, plusDagen } from '@/lib/facturatie/planner-model'
import { maandenTussen, verschuifMaanden } from '@/lib/facturatie/maanden'
import { maandInhoud } from '@/lib/facturatie/reeks'
import { btwStand, landNaam } from '@/lib/facturen/factuur-document'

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

/**
 * Voor de boekhouding: het land van de klant, welke btw-regel geldt en het vak van de btw-aangifte
 * (01/02/03 = 6, 12 en 21%; 44 = verlegde diensten in de EU; 47 = buiten de EU). Is het niet zeker, dan "nakijken".
 * Een creditnota staat in vak 48 (op iets uit vak 44) of 49 (al de rest), met de btw in vak 64.
 */
export function btwVakVan(klant: Parameters<typeof vakVan>[0], pct: number, credit = false): ReturnType<typeof vakVan> {
  const u = vakVan(klant, pct)
  if (!credit || u.vak === 'nakijken') return u
  return { land: u.land, btw_regel: `Creditnota, ${u.btw_regel.charAt(0).toLowerCase()}${u.btw_regel.slice(1)}`, vak: u.vak === '44' ? '48' : pct > 0 ? '49 en 64' : '49' }
}
function vakVan(klant: { naam?: string | null; btw?: string | null; land?: string | null } | null, pct: number): { land: string; btw_regel: string; vak: string } {
  const s = btwStand(klant), land = s.landCode ? landNaam(s.landCode) : ''
  if (pct > 0) return { land, btw_regel: 'Belgische btw', vak: ({ 21: '03', 12: '02', 6: '01' } as Record<number, string>)[pct] ?? 'nakijken' }
  if (s.regime === 'eu_verlegd' && s.nul) return { land, btw_regel: 'Btw verlegd (EU)', vak: '44' }
  if (s.regime === 'buiten_eu') return { land, btw_regel: 'Niet onderworpen (buiten de EU)', vak: '47' }
  return { land, btw_regel: 'nakijken', vak: 'nakijken' }
}

/** De btw van één factuur telt op tot wat op de factuur staat: per tarief op het totaal gerekend, het verschil op de laatste regel van dat tarief. */
export function sluitBtwAan(regels: { btw_pct: number; excl: number; btw: number; incl: number }[], van = 0): void {
  const per = new Map<number, typeof regels>()
  for (const r of regels.slice(van)) per.set(r.btw_pct, [...(per.get(r.btw_pct) ?? []), r])
  for (const [pct, l] of per) {
    const c = (n: number) => Math.round(n * 100)
    const som = l.reduce((t, r) => t + c(r.excl), 0)
    const verschil = Math.sign(som) * Math.round(Math.abs(som) * pct / 100) - l.reduce((t, r) => t + c(r.btw), 0)
    const laatste = l[l.length - 1]
    laatste.btw = (c(laatste.btw) + verschil) / 100
    laatste.incl = (c(laatste.incl) + verschil) / 100
  }
}
