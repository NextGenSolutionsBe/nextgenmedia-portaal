/**
 * Muis op macOS via CoreGraphics (koffi). libnut zet het aantal klikken
 * (kCGMouseEventClickState) op basis van clock(): dat is processortijd, geen
 * kloktijd, dus dubbelklikken werkt in Electron niet betrouwbaar en een driedubbele
 * klik kan helemaal niet. Hier tellen we zelf, met de echte tijd.
 */
import type * as Koffi from 'koffi'
import type { Mod, MuisKnop } from '../../../../lib/remote/protocol'

const kCGEventSourceStateHIDSystemState = 1
const kCGHIDEventTap = 0
const kCGMouseEventClickState = 1
const kCGMouseEventDeltaX = 4
const kCGMouseEventDeltaY = 5

const MOVED = 5
const TYPE: Record<MuisKnop, { omlaag: number; op: number; sleep: number; knop: number }> = {
  l: { omlaag: 1, op: 2, sleep: 6, knop: 0 },
  r: { omlaag: 3, op: 4, sleep: 7, knop: 1 },
  m: { omlaag: 25, op: 26, sleep: 27, knop: 2 },
}

const FLAG: Record<Mod, bigint> = {
  shift: 0x00020000n,
  ctrl: 0x00040000n,
  alt: 0x00080000n,
  meta: 0x00100000n,
}

/** Standaard dubbelkliktijd van macOS; de echte waarde lezen we niet uit. */
/** Standaard dubbelkliktijd van macOS; de echte instelling gaat voor (dubbelklikTijd). */
const DUBBELKLIK_MS = 500
const ZELFDE_PLEK_PT = 5

type Ptr = unknown

export class MacMuis {
  private readonly bron: Ptr
  private readonly maak: (bron: Ptr, type: number, punt: { x: number; y: number }, knop: number) => Ptr
  private readonly zetVeld: (ev: Ptr, veld: number, waarde: number) => void
  private readonly zetFlags: (ev: Ptr, flags: bigint) => void
  private readonly post: (tap: number, ev: Ptr) => void
  private readonly vrij: (ev: Ptr) => void
  private plek = { x: 0, y: 0 }
  private laatste: { knop: MuisKnop; t: number; x: number; y: number; n: number } | null = null

  private readonly dubbelklikMs: number

  constructor(startPlek: { x: number; y: number }, dubbelklikMs: number = DUBBELKLIK_MS) {
    this.dubbelklikMs = Number.isFinite(dubbelklikMs) && dubbelklikMs >= 150 && dubbelklikMs <= 5_000 ? dubbelklikMs : DUBBELKLIK_MS
    const koffi = require('koffi') as typeof Koffi
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    const CGPoint = koffi.struct('NGM_CGPoint', { x: 'double', y: 'double' })
    const bronMaken = cg.func('CGEventSourceCreate', 'void *', ['int32_t']) as (s: number) => Ptr
    this.maak = cg.func('CGEventCreateMouseEvent', 'void *', ['void *', 'uint32_t', CGPoint, 'uint32_t']) as never
    this.zetVeld = cg.func('CGEventSetIntegerValueField', 'void', ['void *', 'uint32_t', 'int64_t']) as never
    this.zetFlags = cg.func('CGEventSetFlags', 'void', ['void *', 'uint64_t']) as never
    this.post = cg.func('CGEventPost', 'void', ['uint32_t', 'void *']) as never
    this.vrij = cf.func('CFRelease', 'void', ['void *']) as never
    this.bron = bronMaken(kCGEventSourceStateHIDSystemState)
    this.plek = { ...startPlek }
  }

  private stuur(type: number, knop: number, punt: { x: number; y: number }, mods: ReadonlySet<Mod>, extra?: (ev: Ptr) => void): void {
    const ev = this.maak(this.bron, type, punt, knop)
    if (!ev) return
    try {
      let flags = 0n
      for (const m of mods) flags |= FLAG[m]
      this.zetFlags(ev, flags)
      extra?.(ev)
      this.post(kCGHIDEventTap, ev)
    } finally {
      this.vrij(ev)
    }
  }

  beweeg(punt: { x: number; y: number }, knoppen: ReadonlySet<MuisKnop>, mods: ReadonlySet<Mod>): void {
    const ingedrukt: MuisKnop | undefined = knoppen.has('l') ? 'l' : knoppen.has('r') ? 'r' : knoppen.has('m') ? 'm' : undefined
    const type = ingedrukt ? TYPE[ingedrukt].sleep : MOVED
    const knop = ingedrukt ? TYPE[ingedrukt].knop : 0
    const dx = Math.round(punt.x - this.plek.x)
    const dy = Math.round(punt.y - this.plek.y)
    this.stuur(type, knop, punt, mods, (ev) => {
      this.zetVeld(ev, kCGMouseEventDeltaX, dx)
      this.zetVeld(ev, kCGMouseEventDeltaY, dy)
    })
    this.plek = { x: punt.x, y: punt.y }
  }

  /** Telt de klik bij een vorige als die snel genoeg en op dezelfde plek was. */
  private aantal(knop: MuisKnop): number {
    const nu = Date.now()
    const l = this.laatste
    const n =
      l && l.knop === knop && nu - l.t <= this.dubbelklikMs && Math.abs(l.x - this.plek.x) <= ZELFDE_PLEK_PT && Math.abs(l.y - this.plek.y) <= ZELFDE_PLEK_PT
        ? Math.min(l.n + 1, 3)
        : 1
    this.laatste = { knop, t: nu, x: this.plek.x, y: this.plek.y, n }
    return n
  }

  knop(knop: MuisKnop, omlaag: boolean, mods: ReadonlySet<Mod>): void {
    const n = omlaag ? this.aantal(knop) : this.laatste?.knop === knop ? this.laatste.n : 1
    const t = TYPE[knop]
    this.stuur(omlaag ? t.omlaag : t.op, t.knop, this.plek, mods, (ev) => this.zetVeld(ev, kCGMouseEventClickState, n))
  }

  klik(knop: MuisKnop, keer: 1 | 2 | 3, mods: ReadonlySet<Mod>): void {
    const t = TYPE[knop]
    for (let n = 1; n <= keer; n++) {
      this.stuur(t.omlaag, t.knop, this.plek, mods, (ev) => this.zetVeld(ev, kCGMouseEventClickState, n))
      this.stuur(t.op, t.knop, this.plek, mods, (ev) => this.zetVeld(ev, kCGMouseEventClickState, n))
    }
    this.laatste = { knop, t: Date.now(), x: this.plek.x, y: this.plek.y, n: keer }
  }

  /** Waar de muis volgens ons staat (na een beweging van de gebruiker zelf: bijwerken). */
  zetPlek(punt: { x: number; y: number }): void {
    this.plek = { ...punt }
  }
}
