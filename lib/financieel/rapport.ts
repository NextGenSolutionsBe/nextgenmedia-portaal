// Omzetrapport: wat brengt het meeste op? — PUUR (client-safe, getest in
// tests/financieel-rapport.test.ts). Bouwt op de rekenkern van de
// Omzetrapportage (lib/omzet/analyse.ts): dezelfde feiten, dezelfde regels.
//
// Telt: gefactureerd (verstuurd, ook de oude status betaald) op de
// factuurdatum, excl. btw, in centen. Te factureren en geannuleerd tellen
// niet; een gecrediteerde factuur telt op haar datum en gaat eraf op de
// creditdatum. WAM- en setterfacturen zijn geen omzet.

import { groepeer, totalen, type Feit, type Periode } from '@/lib/omzet/analyse'

export type RangRij = {
  sleutel: string
  /** Gefactureerd in de periode, in centen (kan negatief zijn door een creditnota). */
  bedrag: number
  /** Aandeel in het totaal van de periode, in procent (1 decimaal). */
  aandeel: number
  /** Aantal facturen. */
  aantal: number
  /** Zelfde periode ervoor, in centen. */
  vorige: number
  groeiPct: number | null
  /** Bij de rij "Overige": hoeveel rijen erin samengevoegd zijn. */
  samengevoegd?: number
}
export const OVERIGE = '__overige__'

/**
 * Rangschikking per dienst, klant of bedrijf, hoogste eerst. Enkel wat in de
 * periode gefactureerd werd. Met `max` blijven de grootste rijen apart en komt
 * de rest samen in één rij "Overige", zodat de som altijd het totaal is.
 */
export function ranglijst(feiten: Feit[], p: Periode, vorige: Periode, op: 'dienst' | 'client_id' | 'bedrijf', max?: number): { rijen: RangRij[]; totaal: number } {
  const groepen = groepeer(feiten, p, vorige, op).filter((g) => g.gefactureerd !== 0)
  const totaal = groepen.reduce((t, g) => t + g.gefactureerd, 0)
  const aandeel = (c: number) => (totaal ? Math.round((c / totaal) * 1000) / 10 : 0)
  const rijen: RangRij[] = groepen.map((g) => ({ sleutel: g.sleutel, bedrag: g.gefactureerd, aandeel: aandeel(g.gefactureerd), aantal: g.aantal, vorige: g.vorige, groeiPct: g.groeiPct }))
  if (!max || rijen.length <= max) return { rijen, totaal }
  const top = rijen.slice(0, max), rest = rijen.slice(max)
  const bedrag = rest.reduce((t, r) => t + r.bedrag, 0)
  const vorig = rest.reduce((t, r) => t + r.vorige, 0)
  top.push({
    sleutel: OVERIGE, bedrag, aandeel: aandeel(bedrag), aantal: rest.reduce((t, r) => t + r.aantal, 0), vorige: vorig,
    groeiPct: vorig ? Math.round(((bedrag - vorig) / Math.abs(vorig)) * 1000) / 10 : null, samengevoegd: rest.length,
  })
  return { rijen: top, totaal }
}

export type Kerncijfers = {
  /** Gefactureerd in de periode (centen). */
  totaal: number
  aantalFacturen: number
  /** Gemiddeld per factuur (centen, afgerond). */
  gemiddeld: number
  /** Klanten met omzet in de periode. */
  klanten: number
  terugkerend: number
  terugkerendPct: number
  vorige: number
  groeiPct: number | null
}

export function kerncijfers(feiten: Feit[], p: Periode, vorige: Periode): Kerncijfers {
  const t = totalen(feiten, p)
  const v = totalen(feiten, vorige)
  const perKlant = new Map<string, number>()
  for (const x of feiten) if (x.client_id && x.datum >= p.van && x.datum <= p.tot) perKlant.set(x.client_id, (perKlant.get(x.client_id) ?? 0) + x.bedrag)
  return {
    totaal: t.gefactureerd, aantalFacturen: t.aantal, gemiddeld: t.aantal ? Math.round(t.gefactureerd / t.aantal) : 0,
    klanten: [...perKlant.values()].filter((b) => b > 0).length,
    terugkerend: t.recurring, terugkerendPct: t.gefactureerd ? Math.round((t.recurring / t.gefactureerd) * 1000) / 10 : 0,
    vorige: v.gefactureerd, groeiPct: v.gefactureerd ? Math.round(((t.gefactureerd - v.gefactureerd) / Math.abs(v.gefactureerd)) * 1000) / 10 : null,
  }
}

/** Eerste en laatste factuurdatum (voor de periode "Alles"). */
export function bereikVan(feiten: Pick<Feit, 'datum'>[]): { van: string; tot: string } | null {
  let van: string | null = null, tot: string | null = null
  for (const x of feiten) { if (!van || x.datum < van) van = x.datum; if (!tot || x.datum > tot) tot = x.datum }
  return van && tot ? { van, tot } : null
}

/** Breedte van een balk in procent van de grootste rij (negatief = 0). */
export const balkBreedte = (bedrag: number, grootste: number): number => (grootste > 0 && bedrag > 0 ? Math.max(0.5, Math.min(100, (bedrag / grootste) * 100)) : 0)
