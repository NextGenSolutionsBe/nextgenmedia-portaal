'use client'

/**
 * Het beeld van de laptop met de bediening erop: trackpad of rechtstreeks tikken,
 * twee vingers scrollen of knijpen (lokaal inzoomen), en een eigen cursor die
 * meteen reageert. Alles wat per beeld of per vingerbeweging gebeurt, loopt via
 * refs en één animatiekader: geen React-render per beweging.
 */
import { forwardRef, memo, useEffect, useImperativeHandle, useRef, type MutableRefObject } from 'react'
import type { ControleBericht, InputBericht, Mod } from '@/lib/remote/protocol'
import {
  GEBAAR, GEEN_ZOOM, beginSnelheid, heelDeel, inhoudOpScherm, klemZoom, klikTeller, knijp, metModifiers,
  naarLaptop, naarScherm, naloopStap, naloopStart, scrollDelta, scrollFactor, toetsenbordVerschuiving,
  trackpadStap, tweeVingerSoort, volgCursor,
  type Maat, type Punt, type Staal, type Tik, type TweeSoort, type Zoom,
} from '@/lib/remote/bediening'

export type Modus = 'trackpad' | 'direct'
export type Zender = { snel: (b: InputBericht) => void; input: (b: InputBericht) => void }
export type CursorBericht = Extract<ControleBericht, { e: 'cur' }>
export type BedieningHandle = { resetZoom: () => void }
/** Het zichtbare deel van het scherm (visualViewport) en of het toetsenbord van de gsm open staat. */
export type Zichtbaar = { boven: number; hoogte: number; toetsenbord: boolean }

type Props = {
  stroom: MediaStream | null
  modus: Modus
  /** Enkel invoer doorgeven als de sessie echt loopt. */
  actief: boolean
  /** Breedte van het gedeelde scherm in punten, voor de schaal van het scrollen. */
  laptopBreedte: number | null
  zender: Zender
  /** Plaktoetsen (Ctrl, Cmd …) uit de werkbalk: gelden voor de volgende klik of toets. */
  plakRef: MutableRefObject<Mod[]>
  onPlakGebruikt: () => void
  abonneerCursor: (f: (c: CursorBericht) => void) => () => void
  onBeeld: () => void
  onZoom: (ingezoomd: boolean) => void
  zichtbaar: Zichtbaar
}

type Vinger = { x: number; y: number; x0: number; y0: number; t0: number }
type Gebaar =
  | { soort: 'geen' }
  | { soort: 'een'; staat: 'misschien' | 'bewegen' | 'slepen' | 'klaar'; lx: number; ly: number; lt: number; mods: Mod[] }
  | { soort: 'twee'; wat: TweeSoort; d0: number; m0: Punt; vorig: Punt; zoom0: Zoom; t0: number; stalen: Staal[] }
  | { soort: 'klaar' }

/** Zolang na een eigen beweging telt onze cursor, niet die van de agent. */
const LOKAAL_MS = 300

const afstand = (a: Punt, b: Punt) => Math.hypot(a.x - b.x, a.y - b.y)
const midden = (a: Punt, b: Punt): Punt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

export const Bediening = memo(forwardRef<BedieningHandle, Props>(function Bediening(props, ref) {
  const vlakRef = useRef<HTMLDivElement>(null)
  const podiumRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)

  // Props die in de handlers nodig zijn, zonder de handlers opnieuw te koppelen.
  const p = useRef(props)
  p.current = props

  // De toestand van het hete pad, buiten React.
  const s = useRef({
    vlak: { b: 0, h: 0 } as Maat,
    beeld: { b: 0, h: 0 } as Maat,
    zoom: GEEN_ZOOM as Zoom,
    ingezoomd: false,
    verschuiving: 0,
    cursor: { x: 0.5, y: 0.5, zichtbaar: false, lokaalTot: 0 },
    mvKlaar: false,
    scroll: { x: 0, y: 0 },
    naloop: null as Punt | null,
    naloopT: 0,
    kader: 0,
    vies: true,
    vingers: new Map<number, Vinger>(),
    gebaar: { soort: 'geen' } as Gebaar,
    houd: 0 as ReturnType<typeof setTimeout> | 0,
    vorigeTik: null as Tik | null,
    vorigDoel: null as Punt | null,
    rect: { left: 0, top: 0 },
    beeldGemeld: false,
  })

  useImperativeHandle(ref, () => ({
    resetZoom() {
      const t = s.current
      t.zoom = GEEN_ZOOM
      meldZoom()
      herbereken()
    },
  }), [])

  // ── Tekenen en versturen, hoogstens één keer per beeld ──────────────────────

  function effectieveZoom(): Zoom {
    const t = s.current
    return { s: t.zoom.s, x: t.zoom.x, y: t.zoom.y - t.verschuiving }
  }

  function plan() {
    const t = s.current
    if (!t.kader) t.kader = requestAnimationFrame(kader)
  }

  function herbereken() {
    s.current.vies = true
    plan()
  }

  function kader(nu: number) {
    const t = s.current
    t.kader = 0
    const { zender, laptopBreedte } = p.current
    if (t.naloop) {
      const dt = t.naloopT ? nu - t.naloopT : 16
      t.naloopT = nu
      const r = naloopStap(t.naloop, dt)
      const f = scrollFactor(laptopBreedte, inhoudOpScherm(t.vlak, t.beeld, t.zoom).b)
      const d = scrollDelta(r.d.x, r.d.y, f)
      t.scroll.x += d.x
      t.scroll.y += d.y
      t.naloop = r.klaar ? null : r.v
    }
    const sx = heelDeel(t.scroll.x)
    const sy = heelDeel(t.scroll.y)
    if (sx.heel || sy.heel) {
      t.scroll.x = sx.rest
      t.scroll.y = sy.rest
      zender.input({ e: 'scr', dx: sx.heel, dy: sy.heel })
    }
    if (t.mvKlaar) {
      t.mvKlaar = false
      zender.snel({ e: 'mv', x: t.cursor.x, y: t.cursor.y })
    }
    if (t.vies) {
      t.vies = false
      teken()
    }
    if (t.naloop) plan()
  }

  function teken() {
    const t = s.current
    const z = effectieveZoom()
    const podium = podiumRef.current
    if (podium) podium.style.transform = `translate3d(${z.x}px, ${z.y}px, 0) scale(${z.s})`
    const c = cursorRef.current
    if (c) {
      if (!t.cursor.zichtbaar || !(t.beeld.b > 0)) {
        c.style.opacity = '0'
      } else {
        const pt = naarScherm(t.cursor, t.vlak, t.beeld, z)
        c.style.opacity = '1'
        c.style.transform = `translate3d(${pt.x - 3}px, ${pt.y - 2}px, 0)`
      }
    }
  }

  function meldZoom() {
    const t = s.current
    const nu = t.zoom.s > 1.001
    if (nu !== t.ingezoomd) {
      t.ingezoomd = nu
      p.current.onZoom(nu)
    }
  }

  /** Het toetsenbord van de gsm: het beeld omhoog zodat de cursor zichtbaar blijft. */
  function pasVerschuivingAan(altijd: boolean) {
    const t = s.current
    const z = p.current.zichtbaar
    if (!z.toetsenbord) {
      if (t.verschuiving !== 0) { t.verschuiving = 0; herbereken() }
      return
    }
    const cy = naarScherm(t.cursor, t.vlak, t.beeld, t.zoom).y
    const opScherm = cy - t.verschuiving
    const binnen = opScherm >= z.boven + 24 && opScherm <= z.boven + z.hoogte - 24
    if (!altijd && binnen) return
    const v = toetsenbordVerschuiving(cy, t.vlak.h, z.boven, z.hoogte)
    if (v !== t.verschuiving) { t.verschuiving = v; herbereken() }
  }

  // ── Cursor ──────────────────────────────────────────────────────────────────

  function zetCursor(n: Punt, lokaal = true) {
    const t = s.current
    t.cursor.x = n.x < 0 ? 0 : n.x > 1 ? 1 : n.x
    t.cursor.y = n.y < 0 ? 0 : n.y > 1 ? 1 : n.y
    t.cursor.zichtbaar = true
    if (lokaal) t.cursor.lokaalTot = performance.now() + LOKAAL_MS
    herbereken()
  }

  function opLaptop(pt: Punt) {
    const t = s.current
    return naarLaptop(pt, t.vlak, t.beeld, effectieveZoom())
  }

  /** Plaktoetsen ophalen en meteen leegmaken. */
  function neemPlak(): Mod[] {
    const mods = p.current.plakRef.current
    if (!mods.length) return []
    p.current.onPlakGebruikt()
    return mods.slice()
  }

  /** Positie via het betrouwbare kanaal, zodat ze zeker vóór de klik aankomt. */
  function positie(): InputBericht {
    const c = s.current.cursor
    return { e: 'mv', x: c.x, y: c.y }
  }

  function stuurAlle(lijst: InputBericht[]) {
    const z = p.current.zender
    for (const b of lijst) z.input(b)
  }

  /**
   * Links = knop in en uit (md/mu): zo telt de agent een dubbel- of driedubbelklik
   * zelf, zoals bij een echte muis. Rechts = één klik.
   */
  function klik(knop: 'l' | 'r') {
    const kern: InputBericht[] = knop === 'l' ? [{ e: 'md', b: 'l' }, { e: 'mu', b: 'l' }] : [{ e: 'clk', b: 'r', n: 1 }]
    stuurAlle([positie(), ...metModifiers(neemPlak(), kern)])
  }

  function trilling() {
    try { navigator.vibrate?.(12) } catch { /* niet ondersteund */ }
  }

  // ── Gebaren ─────────────────────────────────────────────────────────────────

  function stopNaloop() {
    const t = s.current
    t.naloop = null
    t.naloopT = 0
  }

  function wisHoud() {
    const t = s.current
    if (t.houd) { clearTimeout(t.houd); t.houd = 0 }
  }

  function begin(e: PointerEvent) {
    const t = s.current
    if (!p.current.actief) return
    e.preventDefault()
    if (e.pointerType === 'mouse' && e.button === 2) {
      // Rechtermuisknop (testen op een computer): rechtsklik.
      if (p.current.modus === 'direct') zetCursor(opLaptop(punt(e)))
      klik('r')
      return
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId) } catch { /* al los */ }
    stopNaloop()
    if (t.vingers.size === 0) {
      const r = vlakRef.current?.getBoundingClientRect()
      t.rect = { left: r?.left ?? 0, top: r?.top ?? 0 }
    }
    const pt = punt(e)
    const nu = e.timeStamp || performance.now()
    t.vingers.set(e.pointerId, { x: pt.x, y: pt.y, x0: pt.x, y0: pt.y, t0: nu })
    const g = t.gebaar
    if (t.vingers.size === 1) {
      t.gebaar = { soort: 'een', staat: 'misschien', lx: pt.x, ly: pt.y, lt: nu, mods: [] }
      wisHoud()
      t.houd = setTimeout(opHouden, GEBAAR.houdMs)
      return
    }
    if (t.vingers.size === 2 && g.soort === 'een' && (g.staat === 'misschien' || g.staat === 'bewegen')) {
      wisHoud()
      const [a, b] = Array.from(t.vingers.values())
      const m = midden(a, b)
      // Rechtstreeks en ingezoomd: twee vingers verschuiven en zoomen het beeld (zoals een kaart).
      const wat: TweeSoort = p.current.modus === 'direct' && t.zoom.s > 1.001 ? 'knijpen' : 'onbeslist'
      t.gebaar = { soort: 'twee', wat, d0: Math.max(afstand(a, b), 1), m0: m, vorig: m, zoom0: { ...t.zoom }, t0: nu, stalen: [{ t: nu, dx: 0, dy: 0 }] }
    }
    // Een derde vinger, of een tweede tijdens het slepen: negeren.
  }

  function opHouden() {
    const t = s.current
    t.houd = 0
    const g = t.gebaar
    if (g.soort !== 'een' || g.staat !== 'misschien' || t.vingers.size !== 1) return
    trilling()
    if (p.current.modus === 'trackpad') {
      // Vasthouden en dan bewegen = slepen met de linkerknop ingedrukt.
      g.staat = 'slepen'
      g.mods = neemPlak()
      stuurAlle([positie(), ...g.mods.map((m): InputBericht => ({ e: 'kd', k: MOD_TOETS[m] })), { e: 'md', b: 'l' }])
    } else {
      // Rechtstreeks: lang drukken = rechtsklik op die plek.
      const v = Array.from(t.vingers.values())[0]
      zetCursor(opLaptop({ x: v.x0, y: v.y0 }))
      klik('r')
      g.staat = 'klaar'
    }
  }

  function beweeg(e: PointerEvent) {
    const t = s.current
    const v = t.vingers.get(e.pointerId)
    if (!v) return
    e.preventDefault()
    const pt = punt(e)
    v.x = pt.x
    v.y = pt.y
    const nu = e.timeStamp || performance.now()
    const g = t.gebaar
    const { modus } = p.current
    if (g.soort === 'een') {
      if (g.staat === 'misschien' && afstand(pt, { x: v.x0, y: v.y0 }) > GEBAAR.tikPx) {
        wisHoud()
        if (modus === 'trackpad') {
          g.staat = 'bewegen'
        } else {
          // Rechtstreeks slepen: knop in op de plek waar de vinger begon.
          g.staat = 'slepen'
          zetCursor(opLaptop({ x: v.x0, y: v.y0 }))
          g.mods = neemPlak()
          stuurAlle([positie(), ...g.mods.map((m): InputBericht => ({ e: 'kd', k: MOD_TOETS[m] })), { e: 'md', b: 'l' }])
        }
      }
      if (modus === 'trackpad' && (g.staat === 'bewegen' || g.staat === 'slepen')) {
        const stap = trackpadStap(pt.x - g.lx, pt.y - g.ly, nu - g.lt, inhoudOpScherm(t.vlak, t.beeld, t.zoom))
        zetCursor({ x: t.cursor.x + stap.x, y: t.cursor.y + stap.y })
        if (t.zoom.s > 1.001) {
          const z = volgCursor(t.zoom, naarScherm(t.cursor, t.vlak, t.beeld, t.zoom), t.vlak, t.beeld)
          if (z !== t.zoom) t.zoom = z
        }
        pasVerschuivingAan(false)
        t.mvKlaar = true
        plan()
      } else if (modus === 'direct' && g.staat === 'slepen') {
        zetCursor(opLaptop(pt))
        t.mvKlaar = true
        plan()
      }
      g.lx = pt.x
      g.ly = pt.y
      g.lt = nu
      return
    }
    if (g.soort === 'twee' && t.vingers.size >= 2) {
      const [a, b] = Array.from(t.vingers.values())
      const d = afstand(a, b)
      const m = midden(a, b)
      if (g.wat === 'onbeslist') g.wat = tweeVingerSoort(g.d0, d, afstand(m, g.m0))
      if (g.wat === 'knijpen') {
        t.zoom = knijp(g.zoom0, g.m0, g.d0, m, d, t.vlak, t.beeld)
        meldZoom()
        herbereken()
      } else if (g.wat === 'scrollen') {
        const dx = m.x - g.vorig.x
        const dy = m.y - g.vorig.y
        const f = scrollFactor(p.current.laptopBreedte, inhoudOpScherm(t.vlak, t.beeld, t.zoom).b)
        const sd = scrollDelta(dx, dy, f)
        t.scroll.x += sd.x
        t.scroll.y += sd.y
        g.stalen.push({ t: nu, dx, dy })
        if (g.stalen.length > 12) g.stalen.shift()
        plan()
      }
      g.vorig = m
    }
  }

  function einde(e: PointerEvent) {
    const t = s.current
    const v = t.vingers.get(e.pointerId)
    if (!v) return
    t.vingers.delete(e.pointerId)
    const nu = e.timeStamp || performance.now()
    const geannuleerd = e.type === 'pointercancel'
    const g = t.gebaar
    const { modus } = p.current
    if (g.soort === 'een') {
      wisHoud()
      if (g.staat === 'misschien' && !geannuleerd && afstand(v, { x: v.x0, y: v.y0 }) <= GEBAAR.tikPx) {
        const n = klikTeller(t.vorigeTik, nu, v.x0, v.y0)
        if (modus === 'direct') {
          // Een snelle tweede tik valt op exact hetzelfde punt: anders telt de laptop geen dubbelklik.
          zetCursor(n > 1 && t.vorigDoel ? t.vorigDoel : opLaptop({ x: v.x0, y: v.y0 }))
        } else {
          t.cursor.lokaalTot = performance.now() + LOKAAL_MS
        }
        t.vorigeTik = { t: nu, x: v.x0, y: v.y0, n }
        t.vorigDoel = { x: t.cursor.x, y: t.cursor.y }
        klik('l')
      } else if (g.staat === 'slepen') {
        stuurAlle([positie(), { e: 'mu', b: 'l' }, ...g.mods.slice().reverse().map((m): InputBericht => ({ e: 'ku', k: MOD_TOETS[m] }))])
      }
      t.gebaar = { soort: 'geen' }
    } else if (g.soort === 'twee') {
      if (g.wat === 'onbeslist' && !geannuleerd && nu - g.t0 <= GEBAAR.tweeTikMs) {
        // Twee vingers kort = rechtsklik (rechtstreeks: op het midden tussen de vingers).
        if (modus === 'direct') zetCursor(opLaptop(g.m0))
        klik('r')
      } else if (g.wat === 'scrollen' && !geannuleerd) {
        const start = naloopStart(beginSnelheid(g.stalen, nu))
        if (start) { t.naloop = start; t.naloopT = 0; plan() }
      }
      t.gebaar = t.vingers.size ? { soort: 'klaar' } : { soort: 'geen' }
    } else if (t.vingers.size === 0) {
      t.gebaar = { soort: 'geen' }
    }
    if (t.vingers.size === 0 && t.gebaar.soort === 'klaar') t.gebaar = { soort: 'geen' }
  }

  function punt(e: PointerEvent | WheelEvent): Punt {
    const r = s.current.rect
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  // ── Koppelen ────────────────────────────────────────────────────────────────

  useEffect(() => {
    const laag = vlakRef.current
    if (!laag) return
    const geen = (e: Event) => e.preventDefault()
    const wiel = (e: WheelEvent) => {
      // Op een computer (testen): wiel = scrollen, Ctrl+wiel = inzoomen.
      if (!p.current.actief) return
      e.preventDefault()
      const t = s.current
      if (e.ctrlKey) {
        const r = laag.getBoundingClientRect()
        t.rect = { left: r.left, top: r.top }
        const m = punt(e)
        t.zoom = knijp(t.zoom, m, 100, m, 100 * Math.exp(-e.deltaY / 200), t.vlak, t.beeld)
        meldZoom()
        herbereken()
        return
      }
      const f = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? t.vlak.h : 1
      t.scroll.x += e.deltaX * f
      t.scroll.y += e.deltaY * f
      plan()
    }
    laag.addEventListener('pointerdown', begin)
    laag.addEventListener('pointermove', beweeg)
    laag.addEventListener('pointerup', einde)
    laag.addEventListener('pointercancel', einde)
    laag.addEventListener('wheel', wiel, { passive: false })
    // Geen scrollen, zoomen, vergrootglas of menu van de browser op het beeld.
    laag.addEventListener('touchstart', geen, { passive: false })
    laag.addEventListener('touchmove', geen, { passive: false })
    laag.addEventListener('contextmenu', geen)
    laag.addEventListener('dblclick', geen)
    return () => {
      laag.removeEventListener('pointerdown', begin)
      laag.removeEventListener('pointermove', beweeg)
      laag.removeEventListener('pointerup', einde)
      laag.removeEventListener('pointercancel', einde)
      laag.removeEventListener('wheel', wiel)
      laag.removeEventListener('touchstart', geen)
      laag.removeEventListener('touchmove', geen)
      laag.removeEventListener('contextmenu', geen)
      laag.removeEventListener('dblclick', geen)
      const t = s.current
      wisHoud()
      if (t.kader) cancelAnimationFrame(t.kader)
      t.kader = 0
    }
    // De handlers lezen alles via refs; één keer koppelen volstaat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Maat van het vlak (draaien, volledig scherm).
  useEffect(() => {
    const vlak = vlakRef.current
    if (!vlak) return
    const meet = () => {
      const t = s.current
      t.vlak = { b: vlak.clientWidth, h: vlak.clientHeight }
      t.zoom = klemZoom(t.zoom, t.vlak, t.beeld)
      meldZoom()
      pasVerschuivingAan(true)
      herbereken()
    }
    meet()
    const ro = new ResizeObserver(meet)
    ro.observe(vlak)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Het beeld: stroom koppelen, maat volgen, eerste beeld melden.
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    const maat = () => {
      const t = s.current
      if (v.videoWidth > 0 && v.videoHeight > 0 && (v.videoWidth !== t.beeld.b || v.videoHeight !== t.beeld.h)) {
        t.beeld = { b: v.videoWidth, h: v.videoHeight }
        t.zoom = klemZoom(t.zoom, t.vlak, t.beeld)
        meldZoom()
        herbereken()
      }
      if (v.videoWidth > 0 && !t.beeldGemeld) {
        t.beeldGemeld = true
        p.current.onBeeld()
      }
    }
    v.addEventListener('loadedmetadata', maat)
    v.addEventListener('resize', maat)
    v.addEventListener('loadeddata', maat)
    v.addEventListener('playing', maat)
    return () => {
      v.removeEventListener('loadedmetadata', maat)
      v.removeEventListener('resize', maat)
      v.removeEventListener('loadeddata', maat)
      v.removeEventListener('playing', maat)
    }
  }, [])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (v.srcObject !== props.stroom) {
      v.srcObject = props.stroom
      s.current.beeldGemeld = false
      if (props.stroom) void v.play().catch(() => { /* autoplay muted mag altijd; anders bij de volgende tik */ })
    }
  }, [props.stroom])

  // De echte cursor van de laptop (30 keer per seconde), behalve terwijl wij zelf bewegen.
  useEffect(() => props.abonneerCursor((c) => {
    const t = s.current
    if (performance.now() < t.cursor.lokaalTot) return
    const g = t.gebaar
    if (g.soort === 'een' && (g.staat === 'bewegen' || g.staat === 'slepen')) return
    if (typeof c.x !== 'number' || typeof c.y !== 'number') return
    const zichtbaar = c.z !== false
    if (c.x === t.cursor.x && c.y === t.cursor.y && zichtbaar === t.cursor.zichtbaar) return
    t.cursor.x = c.x < 0 ? 0 : c.x > 1 ? 1 : c.x
    t.cursor.y = c.y < 0 ? 0 : c.y > 1 ? 1 : c.y
    t.cursor.zichtbaar = zichtbaar
    herbereken()
  }), [props.abonneerCursor])

  // Toetsenbord van de gsm open of dicht, of het zichtbare deel veranderde.
  useEffect(() => {
    pasVerschuivingAan(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.zichtbaar.toetsenbord, props.zichtbaar.boven, props.zichtbaar.hoogte])

  // Bij het wisselen van modus of stoppen: niets half laten hangen.
  useEffect(() => {
    const t = s.current
    wisHoud()
    const g = t.gebaar
    if (g.soort === 'een' && g.staat === 'slepen') stuurAlle([{ e: 'mu', b: 'l' }])
    t.gebaar = { soort: 'geen' }
    t.vingers.clear()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.modus, props.actief])

  return (
    <div
      ref={vlakRef}
      className="absolute inset-0 overflow-hidden"
      style={{ touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none', WebkitTapHighlightColor: 'transparent' }}
    >
      <div ref={podiumRef} className="absolute left-0 top-0 h-full w-full will-change-transform" style={{ transformOrigin: '0 0' }}>
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          className="pointer-events-none h-full w-full"
          style={{ objectFit: 'contain' }}
        />
      </div>
      <div ref={cursorRef} aria-hidden className="pointer-events-none absolute left-0 top-0 will-change-transform" style={{ opacity: 0 }}>
        <svg width="22" height="24" viewBox="0 0 22 24" style={{ display: 'block', filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,0.55))' }}>
          <path d="M3 2 L3 19 L7.6 14.9 L10.7 21.6 L13.9 20.2 L10.9 13.6 L17 13.6 Z" fill="#fff" stroke="#000" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  )
}))

const MOD_TOETS: Record<Mod, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Meta' }
