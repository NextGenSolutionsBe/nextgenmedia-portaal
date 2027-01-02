// Handmatige factuurreeks voor een contract — pure module (client-safe, testbaar).
//
// De app leest NIETS uit het contract: de medewerker vult zelf in hoeveel
// facturen er komen, voor welk bedrag, vanaf welke datum en met welk interval.
// Deze module rekent enkel de geplande momenten uit die daaruit volgen, zodat
// het scherm een voorbeeld kan tonen vóór er iets wordt aangemaakt.

import type { FactuurRegel } from '@/lib/facturen/regels'
import { normalizeInvoiceStatus } from '@/lib/invoices'
import { heeftMaand, verschuifMaanden } from './maanden'

export type ReeksType = 'eenmalig' | 'meerdere' | 'maandelijks'

export type ReeksInvoer = {
  type: ReeksType
  /** Aantal facturen (eenmalig = 1; maandelijks zonder einde = null → doorlopend). */
  aantal: number | null
  bedrag_excl: number
  btw_pct: number
  /** Eerste geplande factuurdatum 'YYYY-MM-DD'. */
  start_datum: string
  /** Interval in maanden tussen twee facturen (1 = maandelijks, 3 = per kwartaal). */
  interval_maanden: number
  /** De titel van de factuur. Staat er een maand in ("… oktober"), dan schuift die per factuur mee. */
  omschrijving: string
  betalingstermijn_dagen: number
  /** Langere omschrijving op de factuur (optioneel); maanden schuiven ook hier mee. */
  beschrijving?: string
  /** Bestelbonnummer van de klant (optioneel), op elke factuur van de reeks. */
  bestelbon?: string
}

export type ReeksMoment = { volgnr: number; aantal: number; factuurdatum: string; periode: string; omschrijving: string; beschrijving: string; bedrag_excl: number; btw_pct: number; bedrag_incl: number }

const ISO = /^\d{4}-\d{2}-\d{2}$/
const rond = (n: number) => Math.round(n * 100) / 100

/** Zelfde dag n maanden later; valt de dag buiten de maand, dan de laatste dag van die maand. */
export function plusMaanden(datum: string, n: number): string {
  const [y, m, d] = datum.split('-').map(Number)
  const eersteVanDoel = new Date(Date.UTC(y, m - 1 + n, 1))
  const laatste = new Date(Date.UTC(eersteVanDoel.getUTCFullYear(), eersteVanDoel.getUTCMonth() + 1, 0)).getUTCDate()
  const dag = Math.min(d, laatste)
  return `${eersteVanDoel.getUTCFullYear()}-${String(eersteVanDoel.getUTCMonth() + 1).padStart(2, '0')}-${String(dag).padStart(2, '0')}`
}

/** Fouten in de invoer; leeg = in orde. */
export function valideerReeks(r: ReeksInvoer): string[] {
  const f: string[] = []
  if (!ISO.test(r.start_datum)) f.push('startdatum ontbreekt')
  if (!(r.bedrag_excl > 0)) f.push('bedrag per factuur ontbreekt')
  if (!(r.btw_pct >= 0 && r.btw_pct <= 100)) f.push('btw-tarief is ongeldig')
  if (!r.omschrijving.trim()) f.push('omschrijving ontbreekt')
  if (r.type === 'eenmalig' && r.aantal !== 1) f.push('een eenmalige factuur heeft aantal 1')
  if (r.type === 'meerdere' && !(Number.isInteger(r.aantal) && (r.aantal as number) >= 2 && (r.aantal as number) <= 60)) f.push('aantal facturen moet tussen 2 en 60 liggen')
  if (r.type === 'maandelijks' && r.aantal !== null && !(Number.isInteger(r.aantal) && (r.aantal as number) >= 1 && (r.aantal as number) <= 60)) f.push('aantal maanden moet tussen 1 en 60 liggen (of leeg voor doorlopend)')
  if (!(Number.isInteger(r.interval_maanden) && r.interval_maanden >= 1 && r.interval_maanden <= 12)) f.push('interval moet 1 tot 12 maanden zijn')
  if (!(r.betalingstermijn_dagen >= 0 && r.betalingstermijn_dagen <= 365)) f.push('betaaltermijn is ongeldig')
  return f
}

/** Doorlopende maandfacturatie wordt geen lijst van facturen maar een terugkerende definitie. */
export const isDoorlopend = (r: ReeksInvoer): boolean => r.type === 'maandelijks' && r.aantal === null

/**
 * De geplande facturen. Bij 'maandelijks' met een einde: één factuur per
 * maand; bij 'meerdere': `aantal` facturen met het gekozen interval.
 * De omschrijving krijgt "termijn i/n" of de maandperiode erbij zodat de
 * facturen uit elkaar te houden zijn.
 */
export function maakReeks(r: ReeksInvoer): ReeksMoment[] {
  if (valideerReeks(r).length || isDoorlopend(r)) return []
  const n = r.type === 'eenmalig' ? 1 : (r.aantal as number)
  const stap = r.type === 'maandelijks' ? 1 : r.interval_maanden
  const uit: ReeksMoment[] = []
  for (let i = 0; i < n; i++) {
    const datum = plusMaanden(r.start_datum, i * stap)
    const periode = datum.slice(0, 7)
    const excl = rond(r.bedrag_excl)
    const btw = rond(excl * r.btw_pct / 100)
    // Een maand in de titel schuift mee (oktober → november → december); anders "termijn i/n" of de maand erachter.
    const titel = r.omschrijving.trim()
    const omschrijving = n === 1 ? titel : heeftMaand(titel) ? verschuifMaanden(titel, i * stap) : `${titel} · ${r.type === 'maandelijks' ? periode : `termijn ${i + 1}/${n}`}`
    const beschrijving = verschuifMaanden((r.beschrijving ?? '').trim(), i * stap)
    uit.push({ volgnr: i + 1, aantal: n, factuurdatum: datum, periode, omschrijving, beschrijving, bedrag_excl: excl, btw_pct: r.btw_pct, bedrag_incl: rond(excl + btw) })
  }
  return uit
}

/**
 * Factuurdag voor een doorlopende maandfacturatie, afgeleid van de startdatum.
 * Sinds 21 dec 2026 nooit de 1ste: een start op de 1ste factureert op de laatste dag van
 * de maand ervoor (de maand januari op 31 december), een start rond het midden van de maand
 * blijft de 15de, de rest de laatste dag van de maand. Aanpassen kan in de reeks.
 */
export function factuurdagVan(startDatum: string): 'first' | 'mid' | 'last' | 'prev_last' {
  const d = Number(startDatum.slice(8, 10))
  if (d === 1) return 'prev_last'
  if (d >= 12 && d <= 18) return 'mid'
  return 'last'
}

export const reeksTotaal = (m: ReeksMoment[]): { excl: number; incl: number } => ({ excl: rond(m.reduce((t, x) => t + x.bedrag_excl, 0)), incl: rond(m.reduce((t, x) => t + x.bedrag_incl, 0)) })

/** De artikelen van een nieuwe reeks zoals de server ze verwacht. Elk veld gaat mee: zo komen ze op elke factuur van de reeks. */
export const reeksLijnen = (regels: FactuurRegel[]) => regels.map((x) => ({
  artikel: x.artikel, omschrijving: x.omschrijving || x.artikel, aantal: x.aantal, eenheid: x.eenheid, prijs_excl: x.prijs_excl, btw_pct: x.btw_pct,
  korting_pct: x.korting_pct, korting_eur: x.korting_eur, is_extra: x.is_extra, classificatie: x.classificatie, dienst: x.dienst ?? null,
}))

type Getal = number | string | null | undefined
const n0 = (v: Getal): number => Number(v) || 0
const anders = (a: number, b: number) => Math.abs(a - b) > 0.005

/**
 * Heeft deze maand een eigen bedrag (extra werk, korting), dus anders dan de reeks? Een gefactureerde
 * maand bewaart ook het gewone reeksbedrag als momentopname: dat is geen eigen bedrag.
 */
export function heeftEigenBedrag(rij: { amount_excl?: Getal; vat_pct?: Getal } | null | undefined, reeks: { amount_excl?: Getal; vat_pct?: Getal }): boolean {
  if (rij?.amount_excl === null || rij?.amount_excl === undefined) return false
  return anders(n0(rij.amount_excl), n0(reeks.amount_excl)) || (rij.vat_pct !== null && rij.vat_pct !== undefined && n0(rij.vat_pct) !== n0(reeks.vat_pct))
}

/**
 * Horen de artikelen van de reeks bij deze maand? Enkel als ze samen het bedrag van die maand geven. Kwam er na het
 * factureren een andere prijs of een interne lijn bij de reeks, dan telt het bedrag van de maand zelf.
 */
export const lijnenDragenBedrag = (somExcl: number, bedrag: Getal): boolean => !anders(somExcl, n0(bedrag))

/** Wat er op de factuur van één maand staat, los van de reeks (`recurring_invoice_months.factuur_inhoud`). */
export type MaandInhoud = { titel: string | null; regels: FactuurRegel[]; klant_referentie: string | null; betaaltermijn: number; mededeling: string | null }

/**
 * Veranderde de reeks nadat deze maand gefactureerd werd, dan heeft de maand een eigen kopie van wat de klant kreeg.
 * null = geen kopie (of terug te factureren): dan geldt de reeks.
 */
export function maandInhoud(rij: { status?: string | null; factuur_inhoud?: unknown } | null | undefined): MaandInhoud | null {
  const i = rij?.factuur_inhoud
  return i && typeof i === 'object' && normalizeInvoiceStatus(rij?.status) === 'verstuurd' ? (i as MaandInhoud) : null
}

export type ReeksLijnPatch = { aantal?: number; prijs_excl?: number; korting_pct?: number; korting_eur?: number; btw_pct?: number }

/**
 * Het bedrag of de btw van een reeks verandert: de artikelen moeten mee, want die komen op de factuur.
 * Eén artikel krijgt het nieuwe bedrag. Bij meerdere artikelen kan de app niet weten welk artikel
 * verandert: dan pas je eerst de artikelen aan. `excl` van een lijn = na aantal en korting.
 */
export function reeksLijnenMee(lijnen: { id: string; excl: number; btw_pct: number }[], oud: { excl: number; btw: number }, nieuw: { excl: number; btw: number }): { fout: string } | { lijnen: { id: string; patch: ReeksLijnPatch }[] } {
  const bedragAnders = anders(oud.excl, nieuw.excl), btwAnders = oud.btw !== nieuw.btw
  if (!lijnen.length || (!bedragAnders && !btwAnders)) return { lijnen: [] }
  const som = rond(lijnen.reduce((t, l) => t + l.excl, 0))
  const prijsMee = bedragAnders && anders(som, nieuw.excl)
  if (lijnen.length > 1 && prijsMee) return { fout: 'Deze reeks heeft meerdere artikelen. Pas eerst de artikelen aan (Kosten en winst, lijn bewerken) en zet daarna hier hetzelfde bedrag.' }
  if (lijnen.length > 1 && btwAnders && lijnen.some((l) => l.btw_pct !== oud.btw && l.btw_pct !== nieuw.btw)) return { fout: 'De artikelen van deze reeks hebben verschillende btw-tarieven. Pas de btw per artikel aan (Kosten en winst, lijn bewerken).' }
  return {
    lijnen: lijnen.map((l) => ({
      id: l.id,
      patch: { ...(prijsMee ? { aantal: 1, prijs_excl: nieuw.excl, korting_pct: 0, korting_eur: 0 } : {}), ...(btwAnders && l.btw_pct !== nieuw.btw ? { btw_pct: nieuw.btw } : {}) },
    })).filter((l) => Object.keys(l.patch).length > 0),
  }
}
