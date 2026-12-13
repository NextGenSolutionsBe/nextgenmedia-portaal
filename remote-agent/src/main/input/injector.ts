/**
 * Invoer van de gsm: nakijken en doorgeven aan een InputInjector.
 *
 * De InputInjector is de enige plek die echt muis en toetsenbord nabootst, zodat
 * we die later door een eigen native module kunnen vervangen. Deze laag houdt bij
 * welke toetsen en knoppen ingedrukt zijn en laat ze altijd los bij 'los', bij het
 * einde van een sessie en als een datakanaal sluit.
 */
import type { Rectangle } from 'electron'
import { leesBericht, tussen01, type InputBericht, type Mod, type MuisKnop } from '../../../../lib/remote/protocol'
import { log, veilig } from '../log'
import { isModifier, MODS, modVanToets, sneltoetsNaam, toetsNaam } from './toetsen'

/** Punt in Electron-coördinaten (DIP, punten op macOS), over alle schermen heen. */
export type Punt = { x: number; y: number }

export interface InputInjector {
  /** Muis naar dit punt. `knoppen` = welke knoppen ingedrukt zijn (voor slepen). */
  beweeg(punt: Punt, knoppen: ReadonlySet<MuisKnop>, mods: ReadonlySet<Mod>): void
  /** Knop indrukken of loslaten op de huidige plek. */
  knop(knop: MuisKnop, omlaag: boolean, mods: ReadonlySet<Mod>): void
  /** n keer klikken (1, 2 of 3) op de huidige plek. */
  klik(knop: MuisKnop, n: 1 | 2 | 3, mods: ReadonlySet<Mod>): void
  /** Scrollen in pixels, zoals WheelEvent: dy > 0 = naar beneden, dx > 0 = naar rechts. */
  scroll(dx: number, dy: number): void
  /** Eén toets (naam van libnut) indrukken of loslaten. */
  toets(naam: string, omlaag: boolean): void
  /** Sneltoets: toets met modifiers in één keer. */
  sneltoets(naam: string, mods: Mod[]): void
  /** Tekst als Unicode (nooit via toetscodes: AZERTY). Zonder regeleinden. */
  typ(tekst: string): void
}

const KNOPPEN: readonly MuisKnop[] = ['l', 'r', 'm']
const MAX_TEKST = 5000
const MAX_SCROLL = 5000

function getal(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function isKnop(v: unknown): v is MuisKnop {
  return typeof v === 'string' && (KNOPPEN as readonly string[]).includes(v)
}

export class Invoer {
  private toetsen = new Set<string>()
  private knoppen = new Set<MuisKnop>()
  private mods = new Set<Mod>()
  private laatsteFout = 0

  constructor(
    private readonly injector: InputInjector,
    /** De grenzen van het gedeelde scherm (DIP), of null als er niets gedeeld wordt. */
    private readonly grenzen: () => Rectangle | null,
  ) {}

  verwerk(ruw: unknown): void {
    if (typeof ruw !== 'string' || ruw.length > 32_768) return
    const b = leesBericht<InputBericht>(ruw)
    if (!b) return
    try {
      this.voerUit(b as InputBericht & Record<string, unknown>)
    } catch (e) {
      this.fout(e)
    }
  }

  private voerUit(b: InputBericht & Record<string, unknown>): void {
    switch (b.e) {
      case 'mv': {
        const x = getal(b.x)
        const y = getal(b.y)
        const g = this.grenzen()
        if (x === null || y === null || !g) return
        this.injector.beweeg(naarPunt(g, x, y), this.knoppen, this.mods)
        return
      }
      case 'md':
      case 'mu': {
        if (!isKnop(b.b)) return
        const omlaag = b.e === 'md'
        if (omlaag === this.knoppen.has(b.b)) return
        this.injector.knop(b.b, omlaag, this.mods)
        if (omlaag) this.knoppen.add(b.b)
        else this.knoppen.delete(b.b)
        return
      }
      case 'clk': {
        if (!isKnop(b.b)) return
        const n = b.n === 2 || b.n === 3 ? b.n : 1
        if (this.knoppen.has(b.b)) {
          this.injector.knop(b.b, false, this.mods)
          this.knoppen.delete(b.b)
        }
        this.injector.klik(b.b, n, this.mods)
        return
      }
      case 'scr': {
        const dx = getal(b.dx) ?? 0
        const dy = getal(b.dy) ?? 0
        if (dx === 0 && dy === 0) return
        this.injector.scroll(Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, dx)), Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, dy)))
        return
      }
      case 'kd':
      case 'ku': {
        const naam = typeof b.k === 'string' && b.k.length <= 20 ? toetsNaam(b.k) : null
        if (!naam) return
        const omlaag = b.e === 'kd'
        // Enkel loslaten wat wij indrukten (macOS houdt modifiers bij met XOR).
        if (omlaag === this.toetsen.has(naam)) return
        this.injector.toets(naam, omlaag)
        if (omlaag) this.toetsen.add(naam)
        else this.toetsen.delete(naam)
        const mod = modVanToets(naam)
        if (mod) {
          if (omlaag) this.mods.add(mod)
          else this.mods.delete(mod)
        }
        return
      }
      case 'kc': {
        if (typeof b.k !== 'string' || b.k.length > 20 || !Array.isArray(b.mods) || b.mods.length > 4) return
        const mods = [...new Set(b.mods.filter((m): m is Mod => typeof m === 'string' && (MODS as readonly string[]).includes(m)))]
        // Wat al ingedrukt is via kd niet nog eens (anders raakt de stand van de modifiers in de war).
        const extra = mods.filter((m) => !this.mods.has(m))
        const enkelShift = [...this.mods, ...extra].every((m) => m === 'shift')
        if (enkelShift && [...b.k].length === 1) {
          // Een teken zonder Ctrl, Alt of Cmd: als Unicode typen (veilig op AZERTY).
          this.typ(extra.includes('shift') && /^[a-z]$/.test(b.k) ? b.k.toUpperCase() : b.k)
          return
        }
        const naam = sneltoetsNaam(b.k)
        if (!naam || isModifier(naam)) return
        this.injector.sneltoets(naam, extra)
        return
      }
      case 'txt': {
        if (typeof b.v !== 'string' || !b.v) return
        this.typ(b.v.slice(0, MAX_TEKST))
        return
      }
      case 'los':
        this.losAlles()
        return
      default:
        return
    }
  }

  /** Tekst als Unicode; regeleinden worden Enter, tabs worden Tab. */
  private typ(tekst: string): void {
    const schoon = tekst.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    const delen = schoon.split(/([\n\t])/)
    for (const deel of delen) {
      if (deel === '\n') this.injector.sneltoets('return', [])
      else if (deel === '\t') this.injector.sneltoets('tab', [])
      else if (deel) this.injector.typ(deel)
    }
  }

  /** Laat alles los. Altijd veilig om aan te roepen. */
  losAlles(): void {
    for (const k of [...this.knoppen]) {
      try {
        this.injector.knop(k, false, new Set())
      } catch (e) {
        this.fout(e)
      }
    }
    this.knoppen.clear()
    // Eerst gewone toetsen, dan de modifiers.
    const volgorde = [...this.toetsen].sort((a, b) => Number(isModifier(a)) - Number(isModifier(b)))
    for (const t of volgorde) {
      try {
        this.injector.toets(t, false)
      } catch (e) {
        this.fout(e)
      }
    }
    this.toetsen.clear()
    this.mods.clear()
  }

  private fout(e: unknown): void {
    const nu = Date.now()
    if (nu - this.laatsteFout > 60_000) {
      this.laatsteFout = nu
      log.warn('Invoer nabootsen mislukt', veilig(e, 200))
    }
  }
}

/** Genormaliseerd (0-1 binnen het scherm) → punt in DIP, binnen het scherm. */
export function naarPunt(g: Rectangle, nx: number, ny: number): Punt {
  const x = g.x + tussen01(nx) * g.width
  const y = g.y + tussen01(ny) * g.height
  return {
    x: Math.min(x, g.x + g.width - 1),
    y: Math.min(y, g.y + g.height - 1),
  }
}
