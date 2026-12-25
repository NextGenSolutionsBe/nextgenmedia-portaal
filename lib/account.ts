/** Mijn account: regels die zowel de browser als de server gebruiken. */

export const MIN_WACHTWOORD = 8

/** Versie van de profielfoto (stuk van het pad): verandert bij elke nieuwe foto, zodat de browser niet de oude toont. */
export function fotoVersie(u: { user_metadata?: Record<string, unknown> | null }): string | null {
  const pad = u.user_metadata?.avatar_pad
  if (typeof pad !== 'string' || !pad) return null
  return pad.split('/').pop()?.replace(/\.\w+$/, '').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 40) || null
}

export function geldigEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)
}

const GEDEELD = new Set(['info', 'legal', 'invoices', 'facturen', 'factuur', 'sales', 'admin', 'contact', 'hallo', 'hello', 'team', 'noreply', 'support', 'boekhouding'])
const EIGEN_DOMEINEN = new Set(['nextgenmedia.be', 'nextgensolutions.be'])

/** Een gedeelde postbus van ons (info@, legal@ …) of een alias met een plus, die in de postbus van iemand anders uitkomt: nooit de login van één werknemer. */
export function isGedeeldePostbus(email: string): boolean {
  const [lokaal, domein] = email.trim().toLowerCase().split('@')
  return EIGEN_DOMEINEN.has(domein ?? '') && (GEDEELD.has(lokaal ?? '') || !!lokaal?.includes('+'))
}

export function wachtwoordFout(w: string): string | null {
  if (w.length < MIN_WACHTWOORD) return `Een wachtwoord telt minstens ${MIN_WACHTWOORD} tekens.`
  if (w.length > 200) return 'Dat wachtwoord is te lang.'
  if (!/[a-zA-Z]/.test(w) || !/[0-9]/.test(w)) return 'Gebruik letters én cijfers.'
  return null
}
