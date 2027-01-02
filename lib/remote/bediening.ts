/**
 * Remote control: de bediening op de gsm zonder DOM (13 dec 2026). Van een vinger
 * op het scherm naar een punt op de laptop (met object-fit: contain en inzoomen),
 * het trackpad met versnelling, gebaren herkennen, scrollen met naloop, en van
 * toetsen en getypte tekst naar berichten voor de agent.
 * Getest in tests/remote-bediening.test.ts.
 */
import { tussen01, type InputBericht, type Mod } from './protocol'

export type Punt = { x: number; y: number }
/** Breedte en hoogte in px. */
export type Maat = { b: number; h: number }
/** Lokaal inzoomen op de gsm: eerst schalen (vanuit linksboven), dan verschuiven. */
export type Zoom = { s: number; x: number; y: number }
export type Platform = 'mac' | 'windows'

export const GEEN_ZOOM: Zoom = { s: 1, x: 0, y: 0 }
export const MAX_ZOOM = 5

const klem = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v)

// ── Waar staat het beeld? ────────────────────────────────────────────────────

/** Het beeld binnen het vlak met object-fit: contain (zwarte randen links-rechts of boven-onder). */
export function inhoudVlak(vlak: Maat, beeld: Maat): { x: number; y: number; b: number; h: number } {
  if (!(beeld.b > 0) || !(beeld.h > 0) || !(vlak.b > 0) || !(vlak.h > 0)) return { x: 0, y: 0, b: Math.max(vlak.b, 1), h: Math.max(vlak.h, 1) }
  const c = Math.min(vlak.b / beeld.b, vlak.h / beeld.h)
  const b = beeld.b * c
  const h = beeld.h * c
  return { x: (vlak.b - b) / 2, y: (vlak.h - h) / 2, b, h }
}

/**
 * Een punt op de gsm (px binnen het vlak) naar een punt op de laptop (0 tot 1).
 * `binnen` = de vinger staat op het beeld zelf, niet op een zwarte rand.
 */
export function naarLaptop(p: Punt, vlak: Maat, beeld: Maat, zoom: Zoom = GEEN_ZOOM): Punt & { binnen: boolean } {
  const r = inhoudVlak(vlak, beeld)
  const s = zoom.s > 0 ? zoom.s : 1
  const nx = ((p.x - zoom.x) / s - r.x) / r.b
  const ny = ((p.y - zoom.y) / s - r.y) / r.h
  return { x: tussen01(nx), y: tussen01(ny), binnen: nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1 }
}

/** Omgekeerd: een punt op de laptop (0 tot 1) naar px op de gsm (om de cursor te tekenen). */
export function naarScherm(n: Punt, vlak: Maat, beeld: Maat, zoom: Zoom = GEEN_ZOOM): Punt {
  const r = inhoudVlak(vlak, beeld)
  return { x: zoom.x + zoom.s * (r.x + n.x * r.b), y: zoom.y + zoom.s * (r.y + n.y * r.h) }
}

/** Hoe groot het beeld nu op de gsm staat (met de zoom erbij). */
export function inhoudOpScherm(vlak: Maat, beeld: Maat, zoom: Zoom = GEEN_ZOOM): Maat {
  const r = inhoudVlak(vlak, beeld)
  return { b: r.b * zoom.s, h: r.h * zoom.s }
}

// ── Inzoomen ─────────────────────────────────────────────────────────────────

/**
 * Houdt de zoom geldig: tussen 1 en MAX_ZOOM, en het beeld nooit verder weg
 * geschoven dan zijn rand. Is het beeld (in één richting) kleiner dan het vlak,
 * dan staat het in het midden. Zoom 1 = exact GEEN_ZOOM.
 */
export function klemZoom(z: Zoom, vlak: Maat, beeld: Maat, max = MAX_ZOOM): Zoom {
  const s = klem(Number.isFinite(z.s) ? z.s : 1, 1, max)
  if (s <= 1.001) return GEEN_ZOOM
  const r = inhoudVlak(vlak, beeld)
  const as = (pos: number, rOff: number, rMaat: number, vMaat: number) => {
    const maat = rMaat * s
    let links = pos + s * rOff
    if (maat >= vMaat) links = klem(links, vMaat - maat, 0)
    else links = (vMaat - maat) / 2
    return links - s * rOff
  }
  return { s, x: as(Number.isFinite(z.x) ? z.x : 0, r.x, r.b, vlak.b), y: as(Number.isFinite(z.y) ? z.y : 0, r.y, r.h, vlak.h) }
}

/**
 * Knijpen met twee vingers: het punt onder de vingers bij de start blijft onder
 * de vingers (ook als ze samen verschuiven, dus inzoomen en verschuiven tegelijk).
 */
export function knijp(start: Zoom, m0: Punt, d0: number, m: Punt, d: number, vlak: Maat, beeld: Maat, max = MAX_ZOOM): Zoom {
  const s = klem(start.s * (d0 > 0 && d > 0 ? d / d0 : 1), 1, max)
  const qx = (m0.x - start.x) / start.s
  const qy = (m0.y - start.y) / start.s
  return klemZoom({ s, x: m.x - qx * s, y: m.y - qy * s }, vlak, beeld, max)
}

/** Ingezoomd met het trackpad: komt de cursor bij de rand, dan schuift het beeld mee. */
export function volgCursor(z: Zoom, cursor: Punt, vlak: Maat, beeld: Maat, marge = 48): Zoom {
  if (z.s <= 1) return z
  const m = Math.min(marge, vlak.b / 4, vlak.h / 4)
  let dx = 0
  let dy = 0
  if (cursor.x < m) dx = m - cursor.x
  else if (cursor.x > vlak.b - m) dx = vlak.b - m - cursor.x
  if (cursor.y < m) dy = m - cursor.y
  else if (cursor.y > vlak.h - m) dy = vlak.h - m - cursor.y
  if (dx === 0 && dy === 0) return z
  return klemZoom({ s: z.s, x: z.x + dx, y: z.y + dy }, vlak, beeld)
}

/**
 * Het toetsenbord van de gsm staat open en dekt het onderste deel af: zoveel px
 * schuift het beeld omhoog zodat de cursor in het zichtbare deel staat (iets
 * boven het midden). Nooit verder dan nodig: de bovenkant van het beeld zakt
 * niet onder de bovenkant van het zichtbare deel, de onderkant komt niet hoger
 * dan de onderkant ervan. Toetsenbord dicht = 0.
 */
export function toetsenbordVerschuiving(cursorY: number, vlakHoogte: number, zichtbaarBoven: number, zichtbaarHoogte: number): number {
  if (!(vlakHoogte > 0) || !(zichtbaarHoogte > 0)) return 0
  const onder = zichtbaarBoven + zichtbaarHoogte
  const min = -zichtbaarBoven
  const max = vlakHoogte - onder
  if (max <= 0 && min >= 0) return 0
  // `|| 0`: nooit -0 teruggeven.
  return klem(cursorY - (zichtbaarBoven + zichtbaarHoogte * 0.45), Math.min(min, 0), Math.max(max, 0)) || 0
}

// ── Trackpad ─────────────────────────────────────────────────────────────────

export const TRACKPAD = {
  /** px per ms: trager dan dit = de kleinste versterking (precies). */
  traag: 0.08,
  /** px per ms: sneller dan dit = de grootste versterking. */
  snel: 1.6,
  min: 0.6,
  max: 3.2,
}

/** Versterking bij een vingersnelheid (px per ms): traag = precies, snel = ver. Stijgt altijd mee. */
export function versnelling(snelheid: number): number {
  const v = Number.isFinite(snelheid) ? Math.abs(snelheid) : 0
  if (v <= TRACKPAD.traag) return TRACKPAD.min
  if (v >= TRACKPAD.snel) return TRACKPAD.max
  const t = (v - TRACKPAD.traag) / (TRACKPAD.snel - TRACKPAD.traag)
  return TRACKPAD.min + (TRACKPAD.max - TRACKPAD.min) * t * t * (3 - 2 * t)
}

/**
 * Een vingerbeweging (px, in dtMs) naar een cursorstap (0 tot 1). Gemeten tegen
 * hoe groot het beeld op de gsm staat, dus ingezoomd = fijner.
 */
export function trackpadStap(dx: number, dy: number, dtMs: number, inhoud: Maat): Punt {
  const dt = Math.max(dtMs, 1)
  const g = versnelling(Math.hypot(dx, dy) / dt)
  return { x: (dx * g) / Math.max(inhoud.b, 1), y: (dy * g) / Math.max(inhoud.h, 1) }
}

// ── Gebaren ──────────────────────────────────────────────────────────────────

export const GEBAAR = {
  /** Een tik: korter dan dit … */
  tikMs: 260,
  /** … en minder bewogen dan dit (px). */
  tikPx: 10,
  /** Tweede tik binnen deze tijd en afstand = dubbelklik. */
  dubbelMs: 320,
  dubbelPx: 36,
  /** Zo lang stil houden = slepen (trackpad) of rechtsklik (direct). */
  houdMs: 420,
  /** Twee vingers kort op en neer = rechtsklik. */
  tweeTikMs: 300,
  /** Twee vingers: pas beslissen (knijpen of scrollen) vanaf zoveel px. */
  tweeBeslisPx: 12,
}

export function isTik(duurMs: number, verplaatsingPx: number): boolean {
  return duurMs <= GEBAAR.tikMs && verplaatsingPx <= GEBAAR.tikPx
}

export type Tik = { t: number; x: number; y: number; n: number }

/**
 * Welke tik in een reeks is dit: 1, of 2 en 3 als ze snel na de vorige op
 * (ongeveer) dezelfde plek valt. De agent telt dubbelklikken zelf (md/mu, enkel
 * op exact dezelfde plek); rechtstreeks tikken gebruikt dit om een tweede tik op
 * hetzelfde punt van de laptop te laten vallen als de eerste.
 */
export function klikTeller(vorige: Tik | null, t: number, x: number, y: number): 1 | 2 | 3 {
  if (!vorige) return 1
  if (t - vorige.t > GEBAAR.dubbelMs) return 1
  if (Math.hypot(x - vorige.x, y - vorige.y) > GEBAAR.dubbelPx) return 1
  return (Math.min(vorige.n + 1, 3) as 1 | 2 | 3)
}

export type TweeSoort = 'onbeslist' | 'knijpen' | 'scrollen'

/**
 * Twee vingers: knijpen (de afstand verandert meer dan het midden verschuift)
 * of scrollen (samen in dezelfde richting). Onbeslist tot een van beide groot genoeg is.
 */
export function tweeVingerSoort(startAfstand: number, afstand: number, middenVerschoven: number): TweeSoort {
  const dd = Math.abs(afstand - startAfstand)
  const m = Math.abs(middenVerschoven)
  if (Math.max(dd, m) < GEBAAR.tweeBeslisPx) return 'onbeslist'
  return dd > m ? 'knijpen' : 'scrollen'
}

// ── Scrollen ─────────────────────────────────────────────────────────────────

/**
 * Hoeveel px op de laptop één px van de vinger is: zo voelt scrollen alsof je
 * de pagina zelf verschuift. Zonder schermmaat 1,5.
 */
export function scrollFactor(laptopBreedte: number | null | undefined, inhoudBreedteOpScherm: number): number {
  if (!laptopBreedte || !(laptopBreedte > 0) || !(inhoudBreedteOpScherm > 0)) return 1.5
  return klem(laptopBreedte / inhoudBreedteOpScherm, 0.5, 6)
}

/**
 * Een vingerbeweging naar scrollen zoals een muiswiel (WheelEvent): dy > 0 =
 * naar beneden scrollen. De vinger omhoog duwt de pagina omhoog, dus dy > 0.
 */
export function scrollDelta(vingerDx: number, vingerDy: number, factor: number): Punt {
  return { x: -vingerDx * factor, y: -vingerDy * factor }
}

/** Enkel hele pixels versturen; de rest blijft voor de volgende keer. */
export function heelDeel(v: number): { heel: number; rest: number } {
  const heel = Math.trunc(v)
  return { heel, rest: v - heel }
}

export type Staal = { t: number; dx: number; dy: number }

/** Snelheid (px per ms) uit de laatste stukjes beweging, voor de naloop. */
export function beginSnelheid(stalen: Staal[], nu: number, vensterMs = 90): Punt {
  const recent = stalen.filter((s) => nu - s.t <= vensterMs)
  if (recent.length < 2) return { x: 0, y: 0 }
  const span = Math.max(nu - recent[0].t, 16)
  let x = 0
  let y = 0
  // Het eerste staal is het vertrekpunt van het venster; zijn eigen beweging telt niet mee.
  for (let i = 1; i < recent.length; i++) { x += recent[i].dx; y += recent[i].dy }
  return { x: x / span, y: y / span }
}

export const NALOOP = {
  /** Trager dan dit (px per ms) bij het loslaten = geen naloop. */
  start: 0.25,
  /** Trager dan dit = stoppen. */
  stop: 0.02,
  /** Tijdsconstante van het afremmen (ms). */
  tau: 325,
  /** Nooit sneller dan dit (px per ms). */
  max: 6,
}

export function naloopStart(v: Punt): Punt | null {
  const snelheid = Math.hypot(v.x, v.y)
  if (!(snelheid >= NALOOP.start)) return null
  const f = snelheid > NALOOP.max ? NALOOP.max / snelheid : 1
  return { x: v.x * f, y: v.y * f }
}

/** Eén stap naloop: hoeveel px verschuiven in dtMs en de nieuwe snelheid. Remt exponentieel af. */
export function naloopStap(v: Punt, dtMs: number, tau = NALOOP.tau): { v: Punt; d: Punt; klaar: boolean } {
  const dt = klem(dtMs, 0, 100)
  const f = Math.exp(-dt / tau)
  const d = { x: v.x * tau * (1 - f), y: v.y * tau * (1 - f) }
  const nv = { x: v.x * f, y: v.y * f }
  return { v: nv, d, klaar: Math.hypot(nv.x, nv.y) < NALOOP.stop }
}

// ── Scrollwiel ───────────────────────────────────────────────────────────────

/**
 * Het scrollwiel rechts op het scherm werkt als het wieltje van een muis: het
 * scrollt waar de cursor op de laptop staat, in inkepingen. Vinger omlaag =
 * naar beneden scrollen, zoals een wieltje naar je toe rollen.
 */
export const WIEL = {
  /** Zoveel px vinger = één inkeping. */
  stapPx: 14,
  /** Ingedrukt houden op een pijltje: na zoveel ms herhalen … */
  herhaalStartMs: 350,
  /** … om de zoveel ms. */
  herhaalMs: 80,
}

/**
 * Eén inkeping in px (WheelEvent). Windows: de agent rekent px × 1,2 = 120, precies
 * één inkeping van een echte muis, dus elke app scrollt mee. Mac: kleiner, want
 * daar zijn het echte pixels.
 */
export function inkepingPx(platform: Platform): number {
  return platform === 'windows' ? 100 : 40
}

/**
 * Een vingerbeweging op het wiel (px, omlaag positief) naar hele inkepingen.
 * De rest blijft voor de volgende beweging, zodat traag draaien ook telt.
 */
export function wielStappen(rest: number, delta: number, stapPx = WIEL.stapPx): { inkepingen: number; rest: number } {
  const totaal = (Number.isFinite(rest) ? rest : 0) + (Number.isFinite(delta) ? delta : 0)
  const inkepingen = Math.trunc(totaal / stapPx)
  return { inkepingen, rest: totaal - inkepingen * stapPx }
}

/** Het scrollbericht voor een aantal inkepingen (positief = naar beneden). */
export function wielBericht(inkepingen: number, platform: Platform): InputBericht | null {
  if (!inkepingen || !Number.isFinite(inkepingen)) return null
  const n = Math.max(-20, Math.min(20, Math.trunc(inkepingen)))
  return { e: 'scr', dx: 0, dy: n * inkepingPx(platform) }
}

// ── Toetsenbord ──────────────────────────────────────────────────────────────

/**
 * Het verborgen tekstvak begint altijd met dit teken, zodat Backspace ook iets
 * te wissen heeft als het vak leeg lijkt.
 */
export const SENTINEL = ' '

const MOD_VOLGORDE: Mod[] = ['ctrl', 'alt', 'shift', 'meta']

/** Vaste volgorde, zonder dubbels. */
export function ordenMods(mods: Iterable<Mod>): Mod[] {
  const set = new Set(mods)
  return MOD_VOLGORDE.filter((m) => set.has(m))
}

export function modNamen(platform: Platform): Record<Mod, string> {
  return platform === 'mac'
    ? { ctrl: 'Control', alt: 'Option', shift: 'Shift', meta: 'Cmd' }
    : { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Win' }
}

/** Wat er in het tekstvak veranderde (de cursor staat altijd achteraan): zoveel tekens wissen, dan dit typen. */
export function tekstVerschil(oud: string, nieuw: string): { wissen: number; tekst: string } {
  const a = Array.from(oud)
  const b = Array.from(nieuw)
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  return { wissen: a.length - i, tekst: b.slice(i).join('') }
}

/** Eén teken met plaktoetsen erbij als combinatie: 'C' wordt 'c' met Shift. */
function tekenAlsCombinatie(teken: string, mods: Mod[]): InputBericht {
  const klein = teken.toLowerCase()
  const metShift = klein !== teken && teken.toUpperCase() === teken ? ordenMods([...mods, 'shift']) : ordenMods(mods)
  return { e: 'kc', k: klein, mods: metShift }
}

/**
 * Van een verschil in het tekstvak naar berichten. Gewone tekst gaat als
 * Unicode (`txt`), een nieuwe regel als Enter, een tab als Tab, wissen als
 * Backspace. Staan er plaktoetsen aan, dan wordt de eerste toets een
 * combinatie (Cmd+C) en zijn de plaktoetsen gebruikt.
 */
export function verschilNaarBerichten(v: { wissen: number; tekst: string }, plak: Mod[] = []): { berichten: InputBericht[]; modsGebruikt: boolean } {
  const berichten: InputBericht[] = []
  let mods = ordenMods(plak)
  let gebruikt = false
  const toets = (k: string) => {
    berichten.push({ e: 'kc', k, mods })
    if (mods.length) { gebruikt = true; mods = [] }
  }
  for (let i = 0; i < Math.max(0, v.wissen); i++) toets('Backspace')
  let buffer = ''
  const leeg = () => { if (buffer) { berichten.push({ e: 'txt', v: buffer }); buffer = '' } }
  for (const teken of Array.from(v.tekst.replace(/\r\n?/g, '\n'))) {
    if (teken === '\n') { leeg(); toets('Enter'); continue }
    if (teken === '\t') { leeg(); toets('Tab'); continue }
    if (mods.length) {
      leeg()
      berichten.push(tekenAlsCombinatie(teken, mods))
      gebruikt = true
      mods = []
      continue
    }
    buffer += teken
  }
  leeg()
  return { berichten, modsGebruikt: gebruikt }
}

/** Toetsen die niets typen maar wel iets doen. Gaan als kd/ku (of kc met modifiers). */
const SPECIAAL = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape', 'Tab', 'Delete', 'Home', 'End',
  'PageUp', 'PageDown', 'Insert',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
])
/** Deze laten we zonder modifiers aan het tekstvak (dan werkt het ook met het schermtoetsenbord). */
const VIA_TEKSTVAK = new Set(['Backspace', 'Enter'])
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'FnLock', 'OS', 'Hyper', 'Super'])

export type Toets = {
  key: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  keyCode?: number
  isComposing?: boolean
}

/** De naam van een lettertoets uit event.code (KeyC → c), want met Option of Ctrl is event.key vaak iets anders. */
export function toetsNaam(t: Pick<Toets, 'key' | 'code'>): string {
  const c = t.code ?? ''
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase()
  if (/^Digit[0-9]$/.test(c)) return c.slice(5)
  if (Array.from(t.key).length === 1) return t.key.toLowerCase()
  return t.key
}

/**
 * Een toets van een (Bluetooth-)toetsenbord. `afvangen` = preventDefault, want
 * wij sturen hem zelf; anders gaat de toets naar het tekstvak en volgt de tekst
 * via `verschilNaarBerichten` (zo werkt ook het schermtoetsenbord van de gsm).
 * Option+letter op een Mac typt een teken (å); Alt+letter op Windows is een sneltoets.
 */
export function toetsNaarBericht(t: Toets, richting: 'neer' | 'op', plak: Mod[], laptop: Platform): { bericht: InputBericht | null; afvangen: boolean; modsGebruikt: boolean } {
  const niets = { bericht: null, afvangen: false, modsGebruikt: false }
  if (t.isComposing || t.keyCode === 229 || t.key === 'Unidentified' || t.key === 'Process' || t.key === 'Dead') return niets
  if (MODIFIERS.has(t.key)) return niets
  const eigen: Mod[] = []
  if (t.ctrlKey) eigen.push('ctrl')
  if (t.altKey) eigen.push('alt')
  if (t.shiftKey) eigen.push('shift')
  if (t.metaKey) eigen.push('meta')
  const mods = ordenMods([...eigen, ...plak])
  const plakGebruikt = plak.length > 0

  if (SPECIAAL.has(t.key) || VIA_TEKSTVAK.has(t.key)) {
    if (!mods.length) {
      if (VIA_TEKSTVAK.has(t.key)) return niets
      return { bericht: { e: richting === 'neer' ? 'kd' : 'ku', k: t.key }, afvangen: true, modsGebruikt: false }
    }
    // Shift+Tab, Cmd+Backspace, Alt+Backspace …: één combinatie bij het neerdrukken.
    if (richting === 'op') return { bericht: null, afvangen: true, modsGebruikt: false }
    return { bericht: { e: 'kc', k: t.key, mods }, afvangen: true, modsGebruikt: plakGebruikt }
  }

  const typt = Array.from(t.key).length === 1
  if (!typt) return niets
  const sneltoets = t.ctrlKey || t.metaKey || (t.altKey && laptop === 'windows') || plakGebruikt
  if (!sneltoets) return niets
  if (richting === 'op') return { bericht: null, afvangen: true, modsGebruikt: false }
  return { bericht: { e: 'kc', k: toetsNaam(t), mods }, afvangen: true, modsGebruikt: plakGebruikt }
}

export type Sneltoets = 'kopieren' | 'knippen' | 'plakken' | 'ongedaan' | 'opnieuw' | 'alles' | 'wisselen'

/** Kopiëren, plakken … met Cmd op een Mac en Ctrl op Windows. Wisselen: Cmd+Tab of Alt+Tab. */
export function sneltoets(s: Sneltoets, platform: Platform): InputBericht {
  const hoofd: Mod = platform === 'mac' ? 'meta' : 'ctrl'
  switch (s) {
    case 'kopieren': return { e: 'kc', k: 'c', mods: [hoofd] }
    case 'knippen': return { e: 'kc', k: 'x', mods: [hoofd] }
    case 'plakken': return { e: 'kc', k: 'v', mods: [hoofd] }
    case 'ongedaan': return { e: 'kc', k: 'z', mods: [hoofd] }
    case 'opnieuw': return platform === 'mac' ? { e: 'kc', k: 'z', mods: ordenMods(['shift', 'meta']) } : { e: 'kc', k: 'y', mods: ['ctrl'] }
    case 'alles': return { e: 'kc', k: 'a', mods: [hoofd] }
    case 'wisselen': return { e: 'kc', k: 'Tab', mods: [platform === 'mac' ? 'meta' : 'alt'] }
  }
}

/**
 * Plaktoetsen bij een klik of slepen (Cmd+klik, Shift+klik): eerst de modifiers
 * neer, dan de klik, dan weer op.
 */
export function metModifiers(mods: Mod[], kern: InputBericht[]): InputBericht[] {
  const lijst = ordenMods(mods)
  if (!lijst.length) return kern
  const naam: Record<Mod, string> = { ctrl: 'Control', alt: 'Alt', shift: 'Shift', meta: 'Meta' }
  return [
    ...lijst.map((m): InputBericht => ({ e: 'kd', k: naam[m] })),
    ...kern,
    ...lijst.slice().reverse().map((m): InputBericht => ({ e: 'ku', k: naam[m] })),
  ]
}

// ── Verbinding meten ─────────────────────────────────────────────────────────

export type Meting = { fps: number | null; type: 'direct' | 'relay' | null; frames: number | null; t: number }

type Stat = Record<string, unknown> & { type?: string; id?: string }

/**
 * Uit getStats(): beelden per seconde (inbound-rtp video) en of de verbinding
 * rechtstreeks loopt of via een relay (het gekozen kandidatenpaar).
 */
export function leesStats(rapport: Stat[], vorige: Meting | null, nu: number): Meting {
  const perId = new Map<string, Stat>()
  for (const s of rapport) if (typeof s.id === 'string') perId.set(s.id, s)
  const video = rapport.find((s) => s.type === 'inbound-rtp' && (s.kind === 'video' || s.mediaType === 'video'))
  const frames = typeof video?.framesDecoded === 'number' ? (video.framesDecoded as number) : null
  let fps: number | null = typeof video?.framesPerSecond === 'number' ? Math.round(video.framesPerSecond as number) : null
  if (fps === null && frames !== null && vorige?.frames != null && nu > vorige.t) {
    fps = Math.max(0, Math.round(((frames - vorige.frames) * 1000) / (nu - vorige.t)))
  }
  let paar: Stat | undefined
  const transport = rapport.find((s) => s.type === 'transport' && typeof s.selectedCandidatePairId === 'string')
  if (transport) paar = perId.get(transport.selectedCandidatePairId as string)
  if (!paar) paar = rapport.find((s) => s.type === 'candidate-pair' && (s.selected === true || (s.nominated === true && s.state === 'succeeded')))
  let type: Meting['type'] = null
  if (paar) {
    const lokaal = perId.get(String(paar.localCandidateId))
    const ver = perId.get(String(paar.remoteCandidateId))
    if (lokaal || ver) type = lokaal?.candidateType === 'relay' || ver?.candidateType === 'relay' ? 'relay' : 'direct'
  }
  return { fps, type, frames, t: nu }
}
