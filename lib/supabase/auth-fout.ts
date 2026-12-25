/**
 * Een antwoord van de Auth-server dat niets zegt over de sessie zelf: geen verbinding (0), te druk
 * (429, 5xx), of twee vragen die tegelijk dezelfde verlopen token wilden vernieuwen (409). auth-js
 * gooit de sessie dan soms weg, en dan was je zomaar uitgelogd. De middleware zet de cookies terug
 * en probeert opnieuw. Edge-veilig, geen imports.
 */
export function isAuthStoring(status: unknown): boolean {
  return typeof status === 'number' && (status === 0 || status === 409 || status === 429 || status >= 500)
}

/** Hetzelfde voor een fout van auth-js (bv. de publieke sleutel die niet opgehaald raakt). */
export function isTijdelijkeAuthFout(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const { name, status } = e as { name?: unknown; status?: unknown }
  return name === 'AuthRetryableFetchError' || name === 'AuthUnknownError' || isAuthStoring(status)
}

/**
 * Een adres van de app met gewone letters of cijfers in procenttekens (/%61pi/admin): geen enkele
 * browser schrijft dat zo, maar Next herkent de route wel. De controles op het pad zouden het missen.
 */
export function verdoktPad(pad: string): boolean {
  const kaal = pad.replace(/%(?:2[de]|3[0-9]|4[1-9a-f]|5[0-9af]|6[1-9a-f]|7[0-9ae])/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)))
  return kaal !== pad && /^\/(?:api|admin|portal|partner|team|kantoor|remote)(?:\/|$)/i.test(kaal)
}
