/**
 * Van welke website komt een aanvraag? (30 nov 2026) De formulieren van de sites
 * van NextGenSolutions, NextGenMedia en NextGen Agency sturen dat mee, zodat de
 * kaart in Opvolging meteen bij het juiste bedrijf hoort. Pure regels, getest in
 * tests/website-site.test.ts.
 */

export type WebsiteSite = 'nextgenmedia' | 'nextgensolutions' | 'agency'

/** Leest wat de website meestuurt ("solutions", "nextgenmedia.be", "agency" …); niets of onbekend = null. */
export function siteVan(v: unknown): WebsiteSite | null {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z]/g, '')
  if (!s) return null
  if (s.includes('solution')) return 'nextgensolutions'
  if (s.includes('media')) return 'nextgenmedia'
  if (s.includes('agency')) return 'agency'
  return null
}

/**
 * De diensten op de kaart. Solutions doet één ding (AI-automatisatie en software op
 * maat), dus altijd de dienst van Solutions. Media: wat uit de tekst bleek, zonder
 * Solutions. Agency of onbekend: wat uit de tekst bleek.
 */
export function dienstenVoorSite<T extends string>(site: WebsiteSite | null, geraden: T[], ngsKey: T): T[] {
  if (site === 'nextgensolutions') return [ngsKey]
  if (site === 'nextgenmedia') return geraden.filter((d) => d !== ngsKey)
  return geraden
}

/** Het domein in Instellingen → Werking waarvan de verantwoordelijke de kaart krijgt; Agency = niemand vast. */
export function domeinVoorSite(site: WebsiteSite | null): 'solutions' | 'media' | null {
  return site === 'nextgensolutions' ? 'solutions' : site === 'nextgenmedia' ? 'media' : null
}
