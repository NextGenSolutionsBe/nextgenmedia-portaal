// Micro-interacties van de app (2 jan 2027): één klein bestand, geen extra pakket. Regels:
// - beweging toont wat er echt gebeurde (verstuurd, afgevinkt, verplaatst), nooit iets dat nog moet lukken;
// - ze houdt niemand op: klikken en typen werken meteen, ook halverwege;
// - wie "minder beweging" instelde, ziet dezelfde inhoud zonder beweging.
// De rest (indrukken, vensters, tabbladen, vinkjes, balken) is CSS in app/globals.css, onder "Micro-interacties".

import { flushSync } from 'react-dom'

const UIT = 'cubic-bezier(0.23, 1, 0.32, 1)', HEEN = 'cubic-bezier(0.77, 0, 0.175, 1)'
export const weinigBeweging = (): boolean => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Plek = { x: number; y: number }
/** Zoveel kaarten of rijen tegelijk bewegen nog rustig; bij meer (een andere filter, een eerste lading) staat alles er meteen. */
const MAX_BEWEGEN = 40, MAX_NIEUW = 3
const gekoppeld = new WeakSet<Element>()

/**
 * Een lijst die meebeweegt: `<ul ref={vloei}>`. Verdwijnt of verschuift er iets, dan glijden de andere naar hun
 * nieuwe plaats; wat erbij komt licht even op. Een hele nieuwe lijst beweegt niet.
 */
export function vloei(el: HTMLElement | null) {
  if (!el || gekoppeld.has(el) || typeof MutationObserver === 'undefined') return
  gekoppeld.add(el)
  let plekken = new Map<Element, Plek>()
  const meet = () => {
    const m = new Map<Element, Plek>()
    if (el.childElementCount > MAX_BEWEGEN) return m
    const o = el.getBoundingClientRect()
    for (const k of Array.from(el.children)) { const r = k.getBoundingClientRect(); m.set(k, { x: r.left - o.left + el.scrollLeft, y: r.top - o.top + el.scrollTop }) }
    return m
  }
  plekken = meet()
  new MutationObserver(() => {
    const oud = plekken, nu = meet()
    plekken = nu
    const nieuw = [...nu.keys()].filter((k) => !oud.has(k))
    if (!nu.size || weinigBeweging() || nieuw.length > MAX_NIEUW || document.hidden) return
    for (const [k, p] of nu) {
      const was = oud.get(k)
      if (!was) { if (oud.size || nu.size === 1) { k.animate([{ opacity: 0, scale: 0.97 }, { opacity: 1, scale: 1 }], { duration: 220, easing: UIT }); k.classList.add('m-nieuw'); window.setTimeout(() => k.classList.remove('m-nieuw'), 1600) } continue }
      const dx = was.x - p.x, dy = was.y - p.y
      if (Math.abs(dx) + Math.abs(dy) < 1 || Math.abs(dy) > window.innerHeight) continue
      k.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 260, easing: UIT })
    }
  }).observe(el, { childList: true })
  // Klapt er iets open of wordt het scherm smaller, dan kloppen de onthouden plaatsen niet meer.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { plekken = meet() }).observe(el)
}

/** Het papieren vliegtuig: enkel als iets echt vertrokken is (mail of Peppol). `van` = de knop waar het opstijgt. */
export function vliegWeg(van?: Element | null) {
  if (weinigBeweging() || document.hidden) return
  const r = van?.getBoundingClientRect()
  const x = r && r.width ? r.left + r.width / 2 : window.innerWidth / 2, y = r && r.height ? r.top + r.height / 2 : window.innerHeight * 0.7
  const el = document.createElement('div')
  el.setAttribute('aria-hidden', 'true'); el.className = 'm-vliegtuig'
  el.style.left = `${x - 14}px`; el.style.top = `${y - 14}px`
  el.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor"><path d="M2.5 11.2 21 3l-5.6 18-4-7.4z"/><path d="M11.4 13.6 21 3" stroke="rgb(var(--wit))" stroke-width="1.2" fill="none"/></svg>'
  document.body.appendChild(el)
  const ver = Math.min(window.innerWidth - x + 60, 620)
  const a = el.animate([
    { translate: '0 0', rotate: '0deg', scale: 0.7, opacity: 0 },
    { translate: '-10px 8px', rotate: '-8deg', scale: 1, opacity: 1, offset: 0.22 },
    { translate: `${ver * 0.45}px -110px`, rotate: '6deg', scale: 1, opacity: 1, offset: 0.6 },
    { translate: `${ver}px -${Math.min(y + 60, 420)}px`, rotate: '-14deg', scale: 0.7, opacity: 0 },
  ], { duration: 850, easing: HEEN })
  a.onfinish = a.oncancel = () => el.remove()
}

/** Het icoon van de knop wordt even een vinkje (CSS op data-gekopieerd), op dezelfde plaats. */
export function toonGekopieerd(van: Element | null) {
  const knop = van?.closest?.('button, a')
  if (!knop?.querySelector('svg')) return
  knop.setAttribute('data-gekopieerd', '')
  window.setTimeout(() => knop.removeAttribute('data-gekopieerd'), 1600)
}

/** Dag wordt nacht als een cirkel vanuit de schakelaar. Kan de browser dat niet, dan wisselt het meteen. */
export function cirkelWissel(van: HTMLElement, wissel: () => void) {
  const doc = document as Document & { startViewTransition?: (f: () => void) => { ready: Promise<void>; finished: Promise<void> } }
  if (!doc.startViewTransition || weinigBeweging()) { wissel(); return }
  const b = van.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2
  const straal = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  const html = document.documentElement
  html.setAttribute('data-cirkel', '')
  const t = doc.startViewTransition(() => flushSync(wissel))
  t.ready.then(() => {
    html.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${straal}px at ${x}px ${y}px)`] }, { duration: 480, easing: HEEN, pseudoElement: '::view-transition-new(root)' })
  }).catch(() => undefined) // overgeslagen (snel twee keer geklikt): het thema staat al juist
  t.finished.finally(() => html.removeAttribute('data-cirkel')).catch(() => undefined)
}

// ── Een kaart klapt open tot haar venster ───────────────────────────────────
let vanaf: { id: string | null; el: HTMLElement; t: number } | null = null
/** Bij de klik op een kaart, net voor het venster opent: `onClick={(e) => { onthoudKaart(e.currentTarget); open() }}`. */
export const onthoudKaart = (el: HTMLElement | null) => { vanaf = el ? { el, id: el.getAttribute('data-kaart'), t: Date.now() } : null }

/** Een leeg vlak dat van de ene plaats naar de andere groeit of krimpt. Zo wordt er nooit tekst uitgerekt. */
function vlakVan(naar: DOMRect, van: DOMRect, ms: number, krimp: boolean) {
  const v = document.createElement('div')
  v.setAttribute('aria-hidden', 'true'); v.className = 'bg-white shadow-2xl pointer-events-none'
  Object.assign(v.style, { position: 'fixed', zIndex: '55', left: `${naar.left}px`, top: `${naar.top}px`, width: `${naar.width}px`, height: `${naar.height}px`, borderRadius: '16px', transformOrigin: '0 0' })
  document.body.appendChild(v)
  const klein = `translate(${van.left - naar.left}px, ${van.top - naar.top}px) scale(${van.width / naar.width}, ${van.height / naar.height})`
  const a = v.animate(krimp ? [{ transform: 'none', opacity: 1 }, { opacity: 0.9, offset: 0.7 }, { transform: klein, opacity: 0 }] : [{ transform: klein, opacity: 1 }, { opacity: 1, offset: 0.55 }, { transform: 'none', opacity: 0 }], { duration: ms, easing: UIT })
  a.onfinish = a.oncancel = () => v.remove()
}
const inBeeld = (r: DOMRect) => r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth

/**
 * In het venster van die kaart, in een layout-effect: het venster groeit uit de kaart en krimpt bij het sluiten terug.
 * Geeft de opruimer terug. Op de gsm blijft het een blad van onder in; zonder kaart opent het venster zoals altijd.
 */
export function klapUitKaart(venster: HTMLElement | null): (() => void) | undefined {
  const k = vanaf; vanaf = null
  if (!venster || !k || Date.now() - k.t > 1000 || weinigBeweging() || window.innerWidth < 640) return undefined
  const kaart = k.el.getBoundingClientRect(), doel = venster.getBoundingClientRect()
  if (!inBeeld(kaart) || !doel.width || !doel.height) return undefined
  venster.style.animation = 'none'
  // Het lege vlak groeit boven het donkere, en maakt dan plaats voor de inhoud. Klikken en typen kan al van in het begin.
  venster.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1, offset: 0.6 }, { opacity: 1 }], { duration: 300 })
  vlakVan(doel, kaart, 300, false)
  return () => {
    // De kaart kan intussen in een andere kolom staan, of weg zijn.
    const nu = k.el.isConnected ? k.el : k.id ? document.querySelector<HTMLElement>(`[data-kaart="${CSS.escape(k.id)}"]`) : null
    if (!nu || document.hidden || weinigBeweging()) return
    const terug = nu.getBoundingClientRect(), was = venster.getBoundingClientRect()
    if (inBeeld(terug) && was.width) vlakVan(was, terug, 220, true)
  }
}

/** Wat onder je muis hangt als je meerdere rijen sleept: hoogstens vier kaartjes op elkaar en het aantal. */
export function stapelBeeld(e: { dataTransfer: DataTransfer }, titels: string[]) {
  if (titels.length < 2) return
  const s = document.createElement('div'); s.className = 'm-stapel'; s.setAttribute('aria-hidden', 'true')
  const top = titels.slice(0, 4)
  top.slice().reverse().forEach((t, i) => { const k = document.createElement('span'), diep = top.length - 1 - i; k.textContent = diep ? '' : t; k.style.transform = `translate(${diep * 5}px, ${diep * 7 + 6}px)`; s.append(k) })
  const n = document.createElement('b'); n.textContent = String(titels.length); s.append(n)
  document.body.append(s)
  try { e.dataTransfer.setDragImage(s, 20, 24) } catch { /* oude browser: het gewone sleepbeeld */ }
  window.setTimeout(() => s.remove(), 0)
}
