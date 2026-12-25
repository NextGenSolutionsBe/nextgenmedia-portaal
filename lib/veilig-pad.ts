// Opslagpaden en adressen die van buiten kunnen komen (25 dec 2026, security review).
// Puur, zonder imports: ook te gebruiken in de edge-runtime en in de browser.
//
// WAAROM: @supabase/storage-js plakt een opslagpad ongewijzigd in het adres, en
// fetch() rekent dat adres daarna uit. Een pad als "map/%2e%2e/%2e%2e/andere-bucket/x"
// (of met een backslash, een tab of een #) komt zo op een heel andere plek uit: een
// andere map, een andere bucket of zelfs een ander deel van Supabase, en dat met de
// service-role sleutel. Een controle op ".." alleen is dus niet genoeg.

const PUNTJES = /^(?:\.|%2e){1,2}$/i
// eslint-disable-next-line no-control-regex
const VERBODEN = /[\u0000-\u001f\u007f\\#]/
/** Wat storage-js zelf achter een opslagpad zet. Al de rest na een ? komt uit het pad. */
const EIGEN_VRAAG = /^(?:token|download|cacheNonce|width|height|resize|quality|format)=/

/**
 * Een opslagpad met enkel gewone tekens: geen sprongen (.. in elke schrijfwijze),
 * geen lege stukken, geen ? # % \ of stuurtekens. Elk pad dat onze eigen code maakt
 * voldoet hieraan; een pad uit een verzoek dat niet voldoet, weigeren we.
 */
export function isGewoonPad(pad: unknown): pad is string {
  if (typeof pad !== 'string' || !pad || pad.length > 1000) return false
  if (VERBODEN.test(pad) || /[?%]/.test(pad)) return false
  return pad.split('/').every((deel) => deel !== '' && !PUNTJES.test(deel))
}

/** Een gewoon pad dat onder deze map staat (`map` eindigt op een /). */
export function padOnder(pad: unknown, map: string): pad is string {
  return isGewoonPad(pad) && map.endsWith('/') && pad.startsWith(map) && pad.length > map.length
}

/**
 * Waarom een verzoek met de service-role sleutel niet mag vertrekken, of null als
 * het adres exact is wat er staat. Kijkt naar het adres zoals onze code het maakte,
 * vóór fetch() het uitrekent.
 */
export function redenOnveiligAdres(adres: string): string | null {
  if (VERBODEN.test(adres)) return 'verboden teken in het adres'
  const vraag = adres.indexOf('?')
  const pad = vraag < 0 ? adres : adres.slice(0, vraag)
  if (pad.split('/').some((deel) => PUNTJES.test(deel))) return 'sprong in het adres'
  if (vraag >= 0 && pad.includes('/storage/v1/object/') && !EIGEN_VRAAG.test(adres.slice(vraag + 1))) return 'vraagteken in een opslagpad'
  return null
}
