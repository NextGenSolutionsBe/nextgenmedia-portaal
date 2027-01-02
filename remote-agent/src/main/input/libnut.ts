/**
 * InputInjector op basis van @nut-tree-fork/libnut (Apache-2.0, N-API, kant-en-klare
 * binaries), met twee kleine aanvullingen via koffi waar libnut tekortschiet:
 *
 * macOS: toetsen, sneltoetsen, scrollen en Unicode-tekst via libnut
 *   (typeString = CGEventKeyboardSetUnicodeString; letters in sneltoetsen via
 *   UCKeyTranslate in de huidige indeling). Muis via CoreGraphics (mac.ts) omdat
 *   libnut het aantal klikken verkeerd telt.
 * Windows: toetsen, sneltoetsen, muisknoppen en scrollen via libnut (SendInput met
 *   scancodes, VkKeyScan in de huidige indeling). Tekst en muisbewegingen via
 *   SendInput in win32.ts (Unicode en het hele virtuele bureaublad).
 */
import { screen, systemPreferences } from 'electron'
import type * as Libnut from '@nut-tree-fork/libnut-darwin'
import type { Mod, MuisKnop } from '../../../../lib/remote/protocol'
import { IS_MAC, IS_WIN } from '../config'
import type { InputInjector, Punt } from './injector'
import { MacMuis } from './mac'
import { libnutMods } from './toetsen'
import { Win32Invoer } from './win32'

/** De dubbelkliktijd uit de instellingen van macOS (in ms), anders 500. */
function dubbelklikTijd(): number {
  try {
    const sec = systemPreferences.getUserDefault('com.apple.mouse.doubleClickThreshold', 'float')
    return typeof sec === 'number' && sec > 0 ? Math.round(sec * 1000) : 500
  } catch {
    return 500
  }
}

type LibnutApi = typeof Libnut

const KNOP_NAAM: Record<MuisKnop, string> = { l: 'left', r: 'right', m: 'middle' }

function laadLibnut(): LibnutApi {
  // Rechtstreeks de binary per platform. Op macOS slaat dat de permissionCheck van
  // het pakket over: die opent bij elke oproep zonder recht een systeemvraag; wij
  // vragen de rechten zelf (rechten.ts) en sturen enkel invoer als ze er zijn.
  if (IS_WIN) return require('@nut-tree-fork/libnut-win32/build/Release/libnut.node') as LibnutApi
  return require('@nut-tree-fork/libnut-darwin/build/Release/libnut.node') as LibnutApi
}

export class LibnutInjector implements InputInjector {
  private readonly nut: LibnutApi
  private readonly mac: MacMuis | null
  private readonly win: Win32Invoer | null
  private restX = 0
  private restY = 0

  constructor() {
    this.nut = laadLibnut()
    // Geen ingebouwde pauzes: elke pauze blokkeert het hoofdproces.
    this.nut.setMouseDelay(0)
    this.nut.setKeyboardDelay(0)
    this.mac = IS_MAC ? new MacMuis(screen.getCursorScreenPoint(), dubbelklikTijd()) : null
    this.win = IS_WIN ? new Win32Invoer() : null
  }

  beweeg(punt: Punt, knoppen: ReadonlySet<MuisKnop>, mods: ReadonlySet<Mod>): void {
    if (this.mac) {
      this.mac.beweeg(punt, knoppen, mods)
      return
    }
    if (this.win) {
      // DIP → fysieke pixels, per scherm (125 %, 150 %, schermen links of boven het hoofdscherm).
      const p = screen.dipToScreenPoint({ x: punt.x, y: punt.y })
      this.win.beweeg(p.x, p.y)
      return
    }
    this.nut.moveMouse(Math.round(punt.x), Math.round(punt.y))
  }

  knop(knop: MuisKnop, omlaag: boolean, mods: ReadonlySet<Mod>): void {
    if (this.mac) {
      this.mac.zetPlek(screen.getCursorScreenPoint())
      this.mac.knop(knop, omlaag, mods)
      return
    }
    this.nut.mouseToggle(omlaag ? 'down' : 'up', KNOP_NAAM[knop])
  }

  klik(knop: MuisKnop, n: 1 | 2 | 3, mods: ReadonlySet<Mod>): void {
    if (this.mac) {
      this.mac.zetPlek(screen.getCursorScreenPoint())
      this.mac.klik(knop, n, mods)
      return
    }
    // Windows telt zelf dubbel- en driedubbelklikken (zelfde plek, binnen de dubbelkliktijd).
    for (let i = 0; i < n; i++) {
      this.nut.mouseToggle('down', KNOP_NAAM[knop])
      this.nut.mouseToggle('up', KNOP_NAAM[knop])
    }
  }

  scroll(dx: number, dy: number): void {
    // libnut: positief = omhoog / naar links (macOS in pixels, Windows in wieleenheden).
    // Windows: 120 per inkeping, en een inkeping is in de meeste apps ongeveer 100 px.
    const factor = IS_WIN ? 1.2 : 1
    const x = -dx * factor + this.restX
    const y = -dy * factor + this.restY
    const hx = Math.trunc(x)
    const hy = Math.trunc(y)
    this.restX = x - hx
    this.restY = y - hy
    if (hx !== 0 || hy !== 0) this.nut.scrollMouse(hx, hy)
  }

  toets(naam: string, omlaag: boolean): void {
    this.nut.keyToggle(naam, omlaag ? 'down' : 'up')
  }

  sneltoets(naam: string, mods: Mod[]): void {
    if (mods.length) this.nut.keyTap(naam, libnutMods(mods))
    else this.nut.keyTap(naam)
  }

  typ(tekst: string): void {
    if (!tekst) return
    if (this.win) {
      this.win.typ(tekst)
      return
    }
    // macOS: libnut stuurt elk teken met CGEventKeyboardSetUnicodeString (los van de indeling).
    // In stukken op tekengrens (nooit een emoji in twee).
    const tekens = Array.from(tekst)
    for (let i = 0; i < tekens.length; i += 200) this.nut.typeString(tekens.slice(i, i + 200).join(''))
  }
}
