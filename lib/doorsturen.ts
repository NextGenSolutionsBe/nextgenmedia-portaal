// Doorsturen na het inloggen, na de tweede stap of via ?terug= (25 dec 2026, security review).
// Puur: gebruikt in de browser en op de server.

const BASIS = 'https://app.invalid'

/**
 * Een doorverwijzing uit een adres enkel volgen als ze binnen deze app blijft, anders
 * de terugval. Kijkt naar wat de browser er echt van maakt en niet naar hoe het begint:
 * "//site", "/\site", "/<tab>/site" en "/x/..//site" zijn allemaal een ander domein.
 */
export function binnenDeApp(doel: unknown, terugval = '/'): string {
  if (typeof doel !== 'string' || !doel.startsWith('/') || doel.length > 4000) return terugval
  try {
    const u = new URL(doel, BASIS)
    const pad = `${u.pathname}${u.search}${u.hash}`
    return u.origin === BASIS && !pad.startsWith('//') ? pad : terugval
  } catch {
    return terugval
  }
}

/**
 * De inlogpagina stuurt wie al ingelogd is door. Staat hij hier binnen de vijf seconden terug, dan heeft de app
 * geen plek voor dit account: niet nog eens proberen, anders springt de browser eindeloos heen en weer en vraagt
 * hij telkens opnieuw de sessie op.
 */
export function netDoorgestuurd(opslag: Pick<Storage, 'getItem' | 'setItem'>, nu = Date.now()): boolean {
  try {
    const vorige = Number(opslag.getItem('ngm-login-door'))
    opslag.setItem('ngm-login-door', String(nu))
    return nu - vorige < 5000
  } catch { return false }
}
