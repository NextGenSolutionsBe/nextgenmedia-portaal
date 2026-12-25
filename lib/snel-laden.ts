/**
 * Snel laden (29 nov 2026). Enkel in de browser.
 *
 * Het probleem: de meeste schermen (Projecten, Facturen, Offertes …) tonen eerst
 * een lege pagina en vragen pas daarna, als het JavaScript geladen is, hun
 * gegevens op bij /api. Twee rondes na elkaar, bij elke klik.
 *
 * Wat dit doet:
 * 1. Leren: per pagina onthoudt de browser welke GET-vragen naar /api/admin of
 *    /api/portal ze bij het openen stelt (enkel de adressen, nooit gegevens, in
 *    localStorage). Pas wat twee keer na elkaar hetzelfde was, telt.
 * 2. Voorladen: bij een klik (pointerdown) of als de muis even op een link blijft,
 *    en bij het openen van de pagina al tijdens het laden van de HTML (zie
 *    VOORLAAD_SCRIPT), vertrekken die vragen meteen.
 * 3. Opvangen: stelt de pagina daarna precies dezelfde vraag, dan krijgt ze het
 *    antwoord dat al onderweg (of binnen) is, in plaats van opnieuw te beginnen.
 *    Elk voorgeladen antwoord wordt hoogstens één keer gebruikt en is hoogstens
 *    15 seconden oud. Elke wijziging (POST, PATCH, PUT, DELETE) gooit alles wat
 *    nog klaarstaat weg, zodat niemand een antwoord van vóór zijn wijziging ziet.
 * 4. Onthouden voor terugkeren (opt-in, `haalJson` + `uitGeheugen`): een scherm
 *    toont meteen wat het de vorige keer in dit tabblad zag en ververst op de
 *    achtergrond. Enkel in het geheugen van het tabblad, nooit bewaard.
 *
 * Regels in `lib/snel-laden-regels.ts` (getest in tests/snel-laden.test.ts).
 */
import { magVoorladen, isApiGet, paginaSleutel, leer, type Geleerd, MAX_OUD_MS, OPSLAG_SLEUTEL, HERKANS_HEADER, HERKANS_PAUZES_MS, WIE_HEADER, isHerkansbaar, kanOpnieuw } from './snel-laden-regels'

type Voor = { t: number; p: Promise<Response> }

declare global {
  interface Window { __ngmVoor?: Record<string, Voor>; __ngmSnel?: boolean }
}

const voorraad = new Map<string, Voor>()
const geheugen = new Map<string, { t: number; data: unknown; w: number }>()
const MAX_GEHEUGEN = 40

let origineel: typeof fetch | null = null
/** Hoeveel keer dit tabblad iets veranderde: wat het daarvoor opvroeg, tonen we niet meer. */
let wijzigingen = 0
/** Voor wie deze pagina geopend werd (zie WIE_HEADER). */
let geopendVoor: string | null = null
export function zetGeopendVoor(userId: string | null) { geopendVoor = userId }

function leesGeleerd(): Geleerd {
  try { return JSON.parse(localStorage.getItem(OPSLAG_SLEUTEL) || '{}') as Geleerd } catch { return {} }
}
function schrijfGeleerd(g: Geleerd) {
  try { localStorage.setItem(OPSLAG_SLEUTEL, JSON.stringify(g)) } catch { /* privé venster of vol: niet erg */ }
}

function relatief(input: RequestInfo | URL): string | null {
  try {
    const ruw = typeof input === 'string' ? input : input instanceof URL ? input.href : null
    if (!ruw) return null
    const u = new URL(ruw, location.origin)
    if (u.origin !== location.origin) return null
    return u.pathname + u.search
  } catch { return null }
}

// ── Leren ────────────────────────────────────────────────────────────────────
let opname: { sleutel: string; tot: number; urls: string[] } | null = null

/** Aanroepen bij elke paginawissel: wat de pagina de komende 2,5 s vraagt, hoort bij haar. */
export function begin(sleutel: string) {
  sluitOpname()
  opname = { sleutel, tot: Date.now() + 2500, urls: [] }
  setTimeout(sluitOpname, 2600)
}
function sluitOpname() {
  if (!opname) return
  const { sleutel, urls } = opname
  opname = null
  const g = leer(leesGeleerd(), sleutel, urls)
  schrijfGeleerd(g)
}
function noteer(url: string) {
  if (opname && Date.now() <= opname.tot && !opname.urls.includes(url) && opname.urls.length < 12) opname.urls.push(url)
}

// ── Voorladen ────────────────────────────────────────────────────────────────
function haalVers(url: string): Promise<Response> {
  const f = origineel ?? fetch
  return f(url, { credentials: 'same-origin', cache: 'no-store' })
}

export function voorladenUrl(url: string) {
  if (!magVoorladen(url)) return
  const nu = Date.now()
  const al = voorraad.get(url)
  if (al && nu - al.t < 3000) return
  const p = haalVers(url)
  p.catch(() => voorraad.delete(url))
  voorraad.set(url, { t: nu, p })
}

/** Alles voorladen wat de pagina achter deze link de vorige keren vroeg. */
export function voorladenVoorLink(href: string) {
  const sleutel = paginaSleutel(href, location.origin)
  if (!sleutel) return
  const e = leesGeleerd()[sleutel]
  for (const u of e?.s ?? []) voorladenUrl(u)
}

function neemVoorraad(url: string): Promise<Response> | null {
  const v = voorraad.get(url)
  if (!v) return null
  voorraad.delete(url)
  if (Date.now() - v.t > MAX_OUD_MS) return null
  return v.p.then((r) => r.clone())
}

// ── De fetch van de browser omwikkelen ──────────────────────────────────────
function gewoneHeaders(h: HeadersInit | undefined): boolean {
  if (!h) return true
  const namen = h instanceof Headers ? Array.from(h.keys()) : Array.isArray(h) ? h.map(([k]) => k) : Object.keys(h)
  return namen.every((k) => ['content-type', 'accept'].includes(k.toLowerCase()))
}

function wacht(ms: number, signaal?: AbortSignal | null): Promise<void> {
  return new Promise((los, weiger) => {
    if (signaal?.aborted) return weiger(new DOMException('Aborted', 'AbortError'))
    const klok = setTimeout(() => { signaal?.removeEventListener('abort', af); los() }, ms)
    const af = () => { clearTimeout(klok); weiger(new DOMException('Aborted', 'AbortError')) }
    signaal?.addEventListener('abort', af, { once: true })
  })
}

/**
 * Een 503 van de middleware ("de databank reageert even niet") stil opnieuw
 * proberen. Enkel als de middleware zegt dat het mag (header), en enkel als de
 * vraag nog eens verstuurd kan worden. Zie HERKANS_PAUZES_MS.
 */
async function metHerkansing(eerste: Promise<Response>, opnieuw: () => Promise<Response>, signaal?: AbortSignal | null): Promise<Response> {
  let r = await eerste
  for (const pauze of HERKANS_PAUZES_MS) {
    if (!isHerkansbaar(r.status, r.headers.get(HERKANS_HEADER))) return r
    await wacht(pauze, signaal)
    r = await opnieuw()
  }
  return r
}

export function installeer() {
  if (typeof window === 'undefined' || window.__ngmSnel) return
  window.__ngmSnel = true
  origineel = window.fetch.bind(window)
  // Wat het script in <head> al vertrok (bij het openen van de pagina).
  for (const [u, v] of Object.entries(window.__ngmVoor ?? {})) voorraad.set(u, v)
  window.__ngmVoor = {}

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = relatief(input)
    const isRequest = typeof Request !== 'undefined' && input instanceof Request
    const methode = (init?.method ?? (isRequest ? (input as Request).method : 'GET')).toUpperCase()
    if (geopendVoor && url && !isRequest && methode !== 'GET' && methode !== 'HEAD' && /^\/api\/(admin|portal)\//.test(url)) {
      const headers = new Headers(init?.headers)
      headers.set(WIE_HEADER, geopendVoor)
      init = { ...init, headers }
    }
    const signaal = init?.signal ?? (isRequest ? (input as Request).signal : null)
    // Enkel onze eigen app, en enkel als de vraag nog eens kan vertrekken.
    const herkans = !!url && kanOpnieuw(methode, init?.body, isRequest)
    const opnieuw = () => origineel!(isRequest ? (input as Request).clone() : input, init)
    if (url && isApiGet(url, methode)) {
      noteer(url)
      // Enkel een gewone vraag (geen body, hoogstens Content-Type of Accept): dan is het voorgeladen antwoord hetzelfde.
      if (!init?.body && gewoneHeaders(init?.headers)) {
        const klaar = neemVoorraad(url)
        if (klaar) {
          const metReserve = herkans ? metHerkansing(klaar, opnieuw, signaal) : klaar
          if (!signaal) return metReserve
          if (signaal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
          return new Promise<Response>((los, weiger) => {
            signaal.addEventListener('abort', () => weiger(new DOMException('Aborted', 'AbortError')), { once: true })
            metReserve.then(los, weiger)
          })
        }
      }
    } else if (url && url.startsWith('/api/') && methode !== 'GET' && methode !== 'HEAD') {
      // Iets veranderd: wat nog klaarstaat of onthouden is, kan van vóór die wijziging zijn.
      voorraad.clear()
      wijzigingen++
    }
    if (!herkans) return origineel!(input, init)
    // Een Request-object kan maar één keer gelezen worden: de eerste keer met een kopie.
    const eerste = origineel!(isRequest ? (input as Request).clone() : input, init)
    return metHerkansing(eerste, opnieuw, signaal)
  }
}

// ── Onthouden voor terugkeren (opt-in per scherm) ────────────────────────────
/** Wat dit tabblad de vorige keer kreeg voor deze vraag (hoogstens 10 minuten oud, en niets van vóór een wijziging), of null. */
export function uitGeheugen<T>(url: string): T | null {
  const g = geheugen.get(url)
  if (!g || Date.now() - g.t > 10 * 60_000 || g.w !== wijzigingen) return null
  return g.data as T
}

/** fetch + json, en het antwoord onthouden voor de volgende keer dat dit scherm opent. */
export async function haalJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  // Wat vóór een wijziging vertrok, kan van vóór die wijziging zijn: dan niet onthouden.
  const bij = wijzigingen
  const r = await fetch(url, { cache: 'no-store', ...init })
  const data = (await r.json().catch(() => ({}))) as T
  if (r.ok) {
    geheugen.delete(url)
    geheugen.set(url, { t: Date.now(), data, w: bij })
    while (geheugen.size > MAX_GEHEUGEN) geheugen.delete(geheugen.keys().next().value as string)
  }
  return { ok: r.ok, status: r.status, data }
}
