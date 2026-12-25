/**
 * Vangnetten in de browser, op elke pagina (components/vangnetten.tsx in app/layout.tsx).
 *
 *  1. Tekst selecteren en de muis naast het venster loslaten: de browser maakt daar een klik op de achtergrond van, en
 *     die sluit het venster met alles wat je typte. Zo'n klik telt niet.
 *  2. Scrollen met de muis boven een getalveld verandert het getal niet.
 *  3. Vertaalt de browser de pagina (Chrome, Edge), dan vervangt hij elke tekst door een eigen element. React vindt de
 *     zijne niet meer terug en liep vast, net op het moment dat een klant tekent. Nu blijft de vertaalde tekst gewoon staan.
 *  4. Valt de verbinding weg, dan geeft de browser "Failed to fetch" of "Load failed", en dat stond zo op het scherm.
 *     Nu een gewone zin.
 */
const VELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
const KNOP = 'button, a, label, summary, [role="button"]'

type Plek = Pick<Element, 'closest' | 'contains'>

/** Begon de muis in een tekstvak en liet je ze erbuiten los, dan was dat tekst selecteren en geen klik. */
export function isSelectieSleep(begin: Plek | null, doel: Plek | null): boolean {
  if (!begin || !doel || begin === doel) return false
  return !!begin.closest(VELD) && doel.contains(begin as Element) && !doel.closest(VELD) && !doel.closest(KNOP)
}

/** Weghalen of invoegen bij een element dat de vertaler intussen verving: niets doen in plaats van vastlopen. */
export function vangVertalingOp(proto: Pick<Node, 'removeChild' | 'insertBefore'>): void {
  const { removeChild, insertBefore } = proto
  proto.removeChild = function <T extends Node>(this: Node, kind: T): T {
    return kind.parentNode === this ? removeChild.call(this, kind) as T : kind
  }
  proto.insertBefore = function <T extends Node>(this: Node, nieuw: T, plek: Node | null): T {
    return !plek || plek.parentNode === this ? insertBefore.call(this, nieuw, plek) as T : nieuw
  }
}

export const GEEN_VERBINDING = 'Geen verbinding. Kijk je internet na en probeer het opnieuw.'

/** Een weggevallen verbinding (altijd een TypeError) krijgt onze zin; zelf afgebroken of een antwoord van de server blijft wat het is. */
export function vangVerbindingOp(venster: { fetch: typeof fetch }): void {
  const echt = venster.fetch.bind(venster)
  venster.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try { return await echt(input, init) } catch (e) {
      if (!(e instanceof TypeError)) throw e
      console.warn('[verbinding]', e.message)
      throw new TypeError(GEEN_VERBINDING)
    }
  }
}

let klaar = false
export function installeerVangnetten(): void {
  if (klaar) return
  klaar = true
  vangVertalingOp(Node.prototype)
  vangVerbindingOp(window)
  const alsElement = (t: EventTarget | null) => (t instanceof Element ? t : null)
  let begin: Element | null = null
  window.addEventListener('mousedown', (e) => { begin = alsElement(e.target) }, true)
  window.addEventListener('click', (e) => {
    const van = begin
    begin = null
    // detail 0 = Enter, spatie of een klik uit de code: altijd een echte klik.
    if (e.detail > 0 && isSelectieSleep(van, alsElement(e.target))) { e.stopImmediatePropagation(); e.preventDefault() }
  }, true)
  window.addEventListener('wheel', (e) => {
    const veld = document.activeElement
    if (veld instanceof HTMLInputElement && veld.type === 'number' && e.target === veld) veld.blur()
  }, { capture: true, passive: true })
}
