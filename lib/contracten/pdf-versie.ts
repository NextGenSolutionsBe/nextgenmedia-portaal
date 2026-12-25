import { createHash } from 'node:crypto'

/**
 * Een korte vingerafdruk van de pdf die de klant te lezen kreeg. PDF vervangen zet
 * altijd een nieuw pad op het contract, dus een ander pad = een andere versie. De
 * tekenpagina stuurt ze terug en de server vergelijkt: niemand tekent een tekst die
 * hij niet zag. Het pad zelf gaat nooit naar de browser.
 */
export function pdfVersie(pad: string | null | undefined): string | null {
  return pad ? createHash('sha256').update(pad).digest('hex').slice(0, 16) : null
}
