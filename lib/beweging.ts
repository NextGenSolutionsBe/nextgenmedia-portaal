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
