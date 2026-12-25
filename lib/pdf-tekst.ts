// Tekst voor een pdf — pure module (client-safe, getest in tests/pdf-tekst.test.ts en tests/tekenlink.test.ts).
//
// Geen enkel lettertype kent elk teken, en Helvetica weigert de hele pdf bij één onbekend teken. Wat een
// lettertype niet kent, wordt daarom liefst de letter zonder teken (ş → s, ł → l): een naam op een contract,
// offerte of factuur blijft zo altijd leesbaar.

/** Letters waarvan Unicode geen "letter plus teken" kent, en streepjes die op een koppelteken lijken. */
const LETTERS: Record<string, string> = { ł: 'l', Ł: 'L', ı: 'i', đ: 'd', Đ: 'D', '\u2010': '-', '\u2011': '-', '\u2212': '-' }

/** De letter zonder teken, of leeg als er geen is (een emoji, Arabisch …). */
export function kaleLetter(c: string): string {
  const kaal = LETTERS[c] ?? c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  return kaal === c ? '' : kaal
}

/**
 * Tekst voor een standaardlettertype van pdf-lib (Helvetica): dat weigert elk teken buiten
 * WinAnsi (ş, ł, een emoji, een onzichtbare spatie). Enkel wat het lettertype niet kent
 * verandert, liefst in de letter zonder teken; al de rest (€, –, ’, é) blijft exact.
 */
export function tekstVoorFont(font: { encodeText: (t: string) => unknown }, tekst: string): string {
  const past = (t: string) => { try { font.encodeText(t); return true } catch { return false } }
  return Array.from(tekst.normalize('NFC')).map((c) => {
    // Witruimte die pdf-lib zelf verwerkt (nieuwe regel, tab).
    if (/[\n\r\t\f\v\b\u0085\u2028\u2029]/.test(c) || past(c)) return c
    if (/[\u200b-\u200f\u2060\ufe00-\ufe0f\ufeff]/.test(c)) return ''
    if (/\s/.test(c)) return ' '
    const kaal = kaleLetter(c)
    return kaal && past(kaal) ? kaal : '?'
  }).join('')
}

const WINANSI = /^[\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]+$/

/** Hetzelfde voor één regel in Helvetica of Courier, zonder het lettertype bij de hand: elke witruimte wordt een gewone spatie. */
export function tekstWinAnsi(tekst: string): string {
  return tekstVoorFont({ encodeText: (t) => { if (!WINANSI.test(t)) throw new Error('buiten WinAnsi') } }, tekst.replace(/[\n\r\t\f\v\b\u0085\u2028\u2029]+/g, ' '))
}
