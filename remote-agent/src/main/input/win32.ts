/**
 * Kleine Windows-hulp via koffi (FFI naar user32.dll) voor wat libnut niet goed doet:
 *
 * - Tekst: libnut 2.7 typt op Windows via VkKeyScan per byte, niet als Unicode
 *   (een € of een teken buiten de ANSI-codepagina komt verkeerd aan). Hier gaat
 *   elk teken als KEYEVENTF_UNICODE via SendInput, los van de toetsenbordindeling.
 * - Muis: libnut beweegt enkel binnen het hoofdscherm (geen MOUSEEVENTF_VIRTUALDESK,
 *   geen negatieve coördinaten). Hier over het hele virtuele bureaublad.
 */
import type * as Koffi from 'koffi'

const INPUT_MOUSE = 0
const INPUT_KEYBOARD = 1
const KEYEVENTF_KEYUP = 0x0002
const KEYEVENTF_UNICODE = 0x0004
const MOUSEEVENTF_MOVE = 0x0001
const MOUSEEVENTF_VIRTUALDESK = 0x4000
const MOUSEEVENTF_ABSOLUTE = 0x8000
const SM_XVIRTUALSCREEN = 76
const SM_YVIRTUALSCREEN = 77
const SM_CXVIRTUALSCREEN = 78
const SM_CYVIRTUALSCREEN = 79

type Invoer = {
  type: number
  u: { mi: Record<string, number> } | { ki: Record<string, number> }
}

export class Win32Invoer {
  private readonly sendInput: (n: number, inputs: Invoer[], grootte: number) => number
  private readonly metriek: (index: number) => number
  private readonly setCursorPos: (x: number, y: number) => number
  private readonly grootte: number

  constructor() {
    // Pas hier laden: enkel op Windows.
    const koffi = require('koffi') as typeof Koffi
    const user32 = koffi.load('user32.dll')
    const MOUSEINPUT = koffi.struct('NGM_MOUSEINPUT', {
      dx: 'long',
      dy: 'long',
      mouseData: 'uint32_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    })
    const KEYBDINPUT = koffi.struct('NGM_KEYBDINPUT', {
      wVk: 'uint16_t',
      wScan: 'uint16_t',
      dwFlags: 'uint32_t',
      time: 'uint32_t',
      dwExtraInfo: 'uintptr_t',
    })
    const HARDWAREINPUT = koffi.struct('NGM_HARDWAREINPUT', {
      uMsg: 'uint32_t',
      wParamL: 'uint16_t',
      wParamH: 'uint16_t',
    })
    const INPUT = koffi.struct('NGM_INPUT', {
      type: 'uint32_t',
      u: koffi.union('NGM_INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT }),
    })
    this.grootte = koffi.sizeof(INPUT)
    this.sendInput = user32.func('__stdcall', 'SendInput', 'uint32_t', ['uint32_t', koffi.pointer(INPUT), 'int']) as never
    this.metriek = user32.func('__stdcall', 'GetSystemMetrics', 'int', ['int']) as never
    this.setCursorPos = user32.func('__stdcall', 'SetCursorPos', 'int', ['int', 'int']) as never
  }

  /** Muis naar een fysiek punt (pixels) op het virtuele bureaublad. */
  beweeg(x: number, y: number): void {
    const vx = this.metriek(SM_XVIRTUALSCREEN)
    const vy = this.metriek(SM_YVIRTUALSCREEN)
    const vb = this.metriek(SM_CXVIRTUALSCREEN)
    const vh = this.metriek(SM_CYVIRTUALSCREEN)
    if (vb <= 0 || vh <= 0) {
      this.setCursorPos(Math.round(x), Math.round(y))
      return
    }
    // Windows verdeelt het bureaublad in 65536 stappen; ceil zodat we exact op de pixel landen.
    const dx = Math.ceil(((Math.round(x) - vx) * 65536) / vb)
    const dy = Math.ceil(((Math.round(y) - vy) * 65536) / vh)
    const n = this.sendInput(
      1,
      [
        {
          type: INPUT_MOUSE,
          u: {
            mi: {
              dx: Math.max(0, Math.min(65535, dx)),
              dy: Math.max(0, Math.min(65535, dy)),
              mouseData: 0,
              dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
              time: 0,
              dwExtraInfo: 0,
            },
          },
        },
      ],
      this.grootte,
    )
    // 0 = geblokkeerd (bv. een venster met adminrechten vooraan): dan enkel de cursor zetten.
    if (n === 0) this.setCursorPos(Math.round(x), Math.round(y))
  }

  /** Tekst als Unicode, per UTF-16-code-eenheid (surrogaatparen gaan zo ook goed). */
  typ(tekst: string): void {
    const lijst: Invoer[] = []
    for (let i = 0; i < tekst.length; i++) {
      const c = tekst.charCodeAt(i)
      lijst.push(
        { type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: c, dwFlags: KEYEVENTF_UNICODE, time: 0, dwExtraInfo: 0 } } },
        { type: INPUT_KEYBOARD, u: { ki: { wVk: 0, wScan: c, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 } } },
      )
    }
    for (let i = 0; i < lijst.length; i += 64) {
      const deel = lijst.slice(i, i + 64)
      this.sendInput(deel.length, deel, this.grootte)
    }
  }
}
