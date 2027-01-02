// Facturatiedatum snel aanpassen — PUUR (client-safe, getest in
// tests/facturatie-verplaatsen.test.ts). Snelle keuzes en het lokaal bijwerken
// van een moment, zodat de lijst meteen klopt zonder alles opnieuw te laden.

import {
  bepaalStatus, plusDagen, weekStart, ymVan, maandStart, shiftYM, verwachtOp, datumLang, isDatum,
  OPEN_STATUSSEN, type Moment,
} from './planner-model'

export type SnelleDatum = { key: 'vandaag' | 'morgen' | 'volgende_week' | 'volgende_maand'; label: string; datum: string }

/** Vandaag, morgen, maandag volgende week, 1ste van volgende maand. */
export function snelleDatums(vandaag: string): SnelleDatum[] {
  return [
    { key: 'vandaag', label: 'Vandaag', datum: vandaag },
    { key: 'morgen', label: 'Morgen', datum: plusDagen(vandaag, 1) },
    { key: 'volgende_week', label: 'Volgende week', datum: plusDagen(weekStart(vandaag), 7) },
    { key: 'volgende_maand', label: '1ste van volgende maand', datum: maandStart(shiftYM(ymVan(vandaag), 1)) },
  ]
}

/**
 * De dagen van een maand als raster voor een kalendertje: 6 weken van maandag
 * tot zondag (42 dagen), dus met de laatste dagen van de vorige maand ervoor en
 * de eerste van de volgende erna. Altijd even hoog, zodat het niet verspringt.
 */
export function maandRaster(ym: string): string[] {
  const start = weekStart(maandStart(ym))
  return Array.from({ length: 42 }, (_, i) => plusDagen(start, i))
}

/** Korte uitleg bij een snelle keuze: "ma 7 december 2026". */
export const snelleUitleg = (d: string): string => datumLang(d)

/**
 * Het moment zoals de server het na het verplaatsen teruggeeft, zonder te
 * herladen. Enkel de datum en wat ervan afhangt verandert:
 *  · factuur: maand, vervaldatum (datum + betaaltermijn) en de links;
 *  · maand van een reeks: de maand (en dus het id) blijft, enkel de dag schuift;
 *  · status enkel bij een open item (achterstallig ↔ vandaag ↔ gepland).
 * Bedrag, klant, omschrijving en alle andere velden blijven exact.
 */
export function naVerplaatsen(m: Moment, datum: string, vandaag: string): Moment {
  if (!isDatum(datum) || datum === m.datum) return m
  const open = OPEN_STATUSSEN.includes(m.status)
  const status = open
    ? bepaalStatus({ ruweStatus: m.ruweStatus, datum, ontbrekend: m.ontbrekend, vandaag, contractStatus: m.contract_status })
    : m.status
  if (m.bron === 'invoice') {
    const maand = ymVan(datum)
    return {
      ...m, datum, maand, status,
      verwacht_op: plusDagen(datum, Math.max(0, Math.round(m.betaaltermijn ?? 30))),
      acties: { ...m.acties, bekijkenUrl: `/admin/invoices?maand=${maand}`, aanpassenUrl: `/admin/invoices?maand=${maand}` },
    }
  }
  return { ...m, datum, status, verwacht_op: verwachtOp(m.verzonden_op, datum, m.betaaltermijn) }
}
