/**
 * Regels voor snel laden (zie lib/snel-laden.ts). Puur, getest in tests/snel-laden.test.ts.
 */

export const OPSLAG_SLEUTEL = 'ngm-snel'
/** Hoe oud een voorgeladen antwoord hoogstens mag zijn om nog gebruikt te worden. */
export const MAX_OUD_MS = 15_000
const MAX_PAGINAS = 60
const MAX_PER_PAGINA = 6

/** Per pagina: `l` = wat de laatste keer gevraagd werd, `s` = wat twee keer na elkaar hetzelfde was. */
export type Geleerd = Record<string, { l: string[]; s: string[]; t: number }>

/** Een GET naar onze eigen API (admin of klantapp). */
export function isApiGet(url: string, methode: string): boolean {
  return (methode === 'GET') && (url.startsWith('/api/admin/') || url.startsWith('/api/portal/'))
}

/**
 * Mag dit vooraf opgehaald worden? Nooit downloads, exports, pdf's of vragen die
 * iets bij een andere dienst nakijken (vernieuw=1); enkel onze eigen API.
 */
export function magVoorladen(url: string): boolean {
  if (!isApiGet(url, 'GET')) return false
  if (url.length > 500) return false
  return !/(export|download|\.pdf|\/pdf\b|print|csv|vernieuw=1|zelftest|diagnose|bijlage=|docbeeld=|\/foto\b|signed|link\b)/i.test(url)
}

/**
 * Stil opnieuw proberen (4 dec 2026). De middleware antwoordt 503 met deze
 * header als ze de rechten even niet kon opzoeken (lib/supabase/middleware.ts).
 * Zo'n vraag bereikte de route nooit, dus opnieuw sturen is veilig, ook een
 * POST. Twee keer, na anderhalve en na vier seconden (7 dec 2026: vroeger na
 * een halve en anderhalve seconde, wat een overbelaste databank nog meer werk
 * gaf); pas daarna ziet iemand de melding.
 */
export const HERKANS_HEADER = 'x-ngm-herkansbaar'
export const HERKANS_PAUZES_MS = [1500, 4000] as const

export function isHerkansbaar(status: number, header: string | null | undefined): boolean {
  return status === 503 && header === '1'
}

/**
 * Voor wie dit tabblad geopend werd (25 dec 2026). Logt iemand in een ander tabblad van dezelfde browser in
 * met een ander account, dan reist ook dit tabblad voortaan met diens sessie: een handtekening, akkoord of
 * mail kwam dan op de verkeerde naam. Elke schrijfactie zegt daarom wie de pagina opende, en de middleware
 * weigert als dat iemand anders is dan wie er nu ingelogd is.
 */
export const WIE_HEADER = 'x-ngm-wie'
export const WIE_FOUT = 'Je bent intussen ingelogd als iemand anders. Herlaad de pagina.'

/** Kan deze vraag nog eens verstuurd worden? Niet met een stroom als inhoud (die is op). */
export function kanOpnieuw(methode: string, inhoud: unknown, isRequestObject: boolean): boolean {
  if (isRequestObject && methode !== 'GET' && methode !== 'HEAD') return false
  if (inhoud && typeof ReadableStream !== 'undefined' && inhoud instanceof ReadableStream) return false
  return true
}

/** De sleutel van een pagina: pad + zoekdeel, enkel voor /admin en /portal. */
export function paginaSleutel(href: string, origin: string): string | null {
  try {
    const u = new URL(href, origin)
    if (u.origin !== origin) return null
    if (!(u.pathname === '/admin' || u.pathname.startsWith('/admin/') || u.pathname === '/portal' || u.pathname.startsWith('/portal/'))) return null
    return u.pathname + u.search
  } catch { return null }
}

/** Een bezoek bijleren: wat deze keer én de vorige keer gevraagd werd, wordt voorgeladen. */
export function leer(g: Geleerd, sleutel: string, urls: string[], nu = Date.now()): Geleerd {
  const nieuw = urls.filter(magVoorladen).slice(0, MAX_PER_PAGINA * 2)
  const vorig = g[sleutel]
  const stabiel = vorig ? nieuw.filter((u) => vorig.l.includes(u)).slice(0, MAX_PER_PAGINA) : []
  const uit: Geleerd = { ...g, [sleutel]: { l: nieuw, s: stabiel, t: nu } }
  const sleutels = Object.keys(uit)
  if (sleutels.length > MAX_PAGINAS) {
    sleutels.sort((a, b) => uit[a].t - uit[b].t)
    for (const k of sleutels.slice(0, sleutels.length - MAX_PAGINAS)) delete uit[k]
  }
  return uit
}

/**
 * Het script dat in <head> loopt, vóór React: bij het openen (of herladen) van een
 * pagina vertrekken haar vragen al terwijl de server de rest van de HTML maakt.
 * Klein en zonder imports; dezelfde sleutel en dezelfde regels als hierboven.
 */
export const VOORLAAD_SCRIPT = `(function(){try{var p=location.pathname;if(!(p==='/admin'||p.indexOf('/admin/')===0||p==='/portal'||p.indexOf('/portal/')===0))return;var g=JSON.parse(localStorage.getItem('${OPSLAG_SLEUTEL}')||'{}');var e=g[p+location.search];if(!e||!e.s||!e.s.length)return;var v=window.__ngmVoor={},t=Date.now();e.s.slice(0,${MAX_PER_PAGINA}).forEach(function(u){if(typeof u==='string'&&(u.indexOf('/api/admin/')===0||u.indexOf('/api/portal/')===0)){var q=fetch(u,{credentials:'same-origin',cache:'no-store'});q.catch(function(){});v[u]={t:t,p:q}}})}catch(_){}})()`
