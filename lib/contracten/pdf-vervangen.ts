/**
 * De pdf van een contract vervangen (30 nov 2026): een nieuwe versie in hetzelfde
 * contract, zolang de klant nog niet tekende. Tekenlink, klant, verantwoordelijke,
 * facturen en projectkaart blijven; de oude pdf blijft bewaard (eigen pad, nooit
 * overschreven). Pure regels, getest in tests/pdf-vervangen.test.ts.
 */

export type VeldenKeuze = 'behouden' | 'opnieuw'
export const isVeldenKeuze = (v: unknown): v is VeldenKeuze => v === 'behouden' || v === 'opnieuw'

/** Waarom het (nog) niet kan; null = het mag. */
export function waaromNietVervangen(c: { status: string; handtekeningen: number; tegengetekend?: boolean }): string | null {
  if (c.status === 'template') return 'Een template vervang je bij Contracttemplates.'
  if (c.status === 'getekend' || c.handtekeningen > 0) return 'De klant tekende dit contract al. Een getekend contract vervang je niet; maak een nieuw contract.'
  // Enkel wij tekenen (contract van de klant of een andere partij): onze handtekening staat al op deze pdf.
  if (c.tegengetekend) return 'Wij tekenden dit contract al. Een getekend contract vervang je niet; maak een nieuw contract.'
  if (c.status === 'geannuleerd' || c.status === 'niet_geaccepteerd' || c.status === 'vervangen') return 'Dit contract ging niet door. Zet het eerst terug open bij Acties.'
  return null
}

/** Een eigen pad per versie: de vorige pdf blijft staan en geen cache toont nog de oude. */
export function nieuwPdfPad(clientId: string | null | undefined, contractId: string, nu: Date): string {
  const stempel = nu.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  return `${clientId || 'algemeen'}/${contractId}-${stempel}.pdf`
}

type MetPagina = { page_number?: number | null }

/**
 * Passen de velden en de handtekeningzones nog in de nieuwe pdf? Staat er iets op
 * een pagina die er niet meer is, dan zoeken we alles opnieuw in plaats van velden
 * op een lege plek te laten staan.
 */
export function veldenPassen(velden: MetPagina[], zones: (number | null | undefined)[], paginas: number): boolean {
  if (!Number.isFinite(paginas) || paginas < 1) return false
  const ok = (p: number | null | undefined) => p === null || p === undefined || (Number(p) >= 1 && Number(p) <= paginas)
  return velden.every((v) => ok(v.page_number)) && zones.every(ok)
}

/** De regel in de tijdlijn van het contract. */
export function vervangRegel(keuze: VeldenKeuze, aantalVelden: number, terugval: boolean): string {
  if (terugval) return 'PDF vervangen. De velden pasten niet meer op de nieuwe pagina\'s en worden opnieuw gezocht.'
  if (keuze === 'opnieuw') return 'PDF vervangen. De velden en handtekeningen worden opnieuw gezocht.'
  return aantalVelden
    ? `PDF vervangen. ${aantalVelden} ${aantalVelden === 1 ? 'veld staat' : 'velden staan'} opnieuw op de lijnen van de nieuwe versie.`
    : 'PDF vervangen. De handtekeningen staan opnieuw op hun plek.'
}
