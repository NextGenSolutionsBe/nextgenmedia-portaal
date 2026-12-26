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

const TWEEDE_STAP = 'ngm_2fa_done'

/** De code van de tweede stap is net goedgekeurd in dit tabblad: onthouden wanneer. (`opslag` als functie: alleen al vragen kan weigeren.) */
export function onthoudTweedeStap(opslag: () => Pick<Storage, 'setItem'>, nu = Date.now()): void {
  try { opslag().setItem(TWEEDE_STAP, String(nu)) } catch { /* private modus */ }
}

/**
 * Staat iemand binnen de minuut na een juiste code weer op de verificatiepagina, dan bleef de sessie niet hangen
 * (cookies geblokkeerd) en is opnieuw een code vragen zinloos. Later is het gewoon een nieuwe verificatie: een
 * tabblad dat open bleef, krijgt na 12 uur het codeveld en geen foutmelding. Eén keer lezen = vergeten.
 */
export function tweedeStapBleefNietHangen(opslag: () => Pick<Storage, 'getItem' | 'removeItem'>, nu = Date.now()): boolean {
  try {
    const toen = Number(opslag().getItem(TWEEDE_STAP))
    opslag().removeItem(TWEEDE_STAP)
    return toen > 0 && nu - toen >= 0 && nu - toen < 60_000
  } catch { return false }
}
