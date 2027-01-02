/**
 * KeyboardEvent.key (van de gsm) → toetsnamen van libnut.
 *
 * Letters en cijfers in sneltoetsen gaan als één teken naar libnut. libnut zoekt
 * dat teken op in de huidige toetsenbordindeling (macOS: UCKeyTranslate,
 * Windows: VkKeyScan), dus op AZERTY wordt Cmd+A echt "alles selecteren" en
 * niet Cmd+Q. Andere tekens met Cmd/Ctrl/Alt laten we op macOS niet door: libnut
 * kent ze daar soms niet en stuurt dan een verkeerde systeemtoets.
 */
import type { Mod } from '../../../../lib/remote/protocol'
import { IS_WIN } from '../config'

export const MODS: readonly Mod[] = ['ctrl', 'alt', 'shift', 'meta']

const NAMEN: Record<string, string> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
  Escape: 'escape',
  Esc: 'escape',
  Tab: 'tab',
  Enter: 'return',
  Backspace: 'backspace',
  Delete: 'delete',
  Del: 'delete',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  Shift: 'shift',
  Control: 'control',
  Alt: 'alt',
  AltGraph: 'right_alt',
  Meta: 'meta',
  OS: 'meta',
  ' ': 'space',
  Spacebar: 'space',
  F1: 'f1',
  F2: 'f2',
  F3: 'f3',
  F4: 'f4',
  F5: 'f5',
  F6: 'f6',
  F7: 'f7',
  F8: 'f8',
  F9: 'f9',
  F10: 'f10',
  F11: 'f11',
  F12: 'f12',
}

/** Enkel op Windows: Insert bestaat niet op een Mac. */
const NAMEN_WIN: Record<string, string> = { Insert: 'insert' }

/** Leestekens die libnut op Windows via VkKeyScan in de huidige indeling opzoekt. */
const LEESTEKENS_WIN = new Set([',', '.', ';', '/', '-', '=', '+', '[', ']', "'", '`', '\\'])

const MODIFIER_NAMEN: Record<string, Mod> = { shift: 'shift', control: 'ctrl', alt: 'alt', right_alt: 'alt', meta: 'meta' }

/** Naam voor kd/ku, of null als we de toets niet kennen. */
export function toetsNaam(k: string): string | null {
  if (Object.prototype.hasOwnProperty.call(NAMEN, k)) return NAMEN[k]
  if (IS_WIN && Object.prototype.hasOwnProperty.call(NAMEN_WIN, k)) return NAMEN_WIN[k]
  if (/^[a-z0-9]$/i.test(k)) return k.toLowerCase()
  return null
}

/** Naam voor een sneltoets (kc), of null. */
export function sneltoetsNaam(k: string): string | null {
  const naam = toetsNaam(k)
  if (naam) return naam
  if (IS_WIN && LEESTEKENS_WIN.has(k)) return k
  return null
}

export function isModifier(naam: string): boolean {
  return Object.prototype.hasOwnProperty.call(MODIFIER_NAMEN, naam)
}

export function modVanToets(naam: string): Mod | null {
  return MODIFIER_NAMEN[naam] ?? null
}

/** Mods van het protocol → modifiers van libnut. Meta = Cmd op macOS, Windows-toets op Windows. */
export function libnutMods(mods: readonly Mod[]): string[] {
  return mods.map((m) => (m === 'ctrl' ? 'control' : m === 'meta' ? 'command' : m))
}
