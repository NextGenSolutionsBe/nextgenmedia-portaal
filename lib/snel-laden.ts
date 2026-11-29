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
import { magVoorladen, isApiGet, paginaSleutel, leer, type Geleerd, MAX_OUD_MS, OPSLAG_SLEUTEL } from './snel-laden-regels'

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

export function installeer() {
  if (typeof window === 'undefined' || window.__ngmSnel) return
  window.__ngmSnel = true
  origineel = window.fetch.bind(window)
  // Wat het script in <head> al vertrok (bij het openen van de pagina).
  for (const [u, v] of Object.entries(window.__ngmVoor ?? {})) voorraad.set(u, v)
  window.__ngmVoor = {}

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = relatief(input)
    const methode = (init?.method ?? (typeof input === 'object' && 'method' in input ? (input as Request).method : 'GET')).toUpperCase()
    if (url && isApiGet(url, methode)) {
      noteer(url)
      // Enkel een gewone vraag (geen body, hoogstens Content-Type of Accept): dan is het voorgeladen antwoord hetzelfde.
      if (!init?.body && gewoneHeaders(init?.headers)) {
        const klaar = neemVoorraad(url)
        if (klaar) {
          const signaal = init?.signal
          if (!signaal) return klaar
          if (signaal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
          return new Promise<Response>((los, weiger) => {
            signaal.addEventListener('abort', () => weiger(new DOMException('Aborted', 'AbortError')), { once: true })
            klaar.then(los, weiger)
          })
        }
      }
    } else if (url && url.startsWith('/api/') && methode !== 'GET' && methode !== 'HEAD') {
      // Iets veranderd: wat nog klaarstaat of onthouden is, kan van vóór die wijziging zijn.
      voorraad.clear()
      wijzigingen++
    }
    return origineel!(input, init)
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
