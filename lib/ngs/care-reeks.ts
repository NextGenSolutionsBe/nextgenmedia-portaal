import { createHash } from 'node:crypto'

/**
 * Het vaste id van de maandreeks bij een Care-rij. Zo kan "Care-factuur instellen" nooit twee
 * reeksen maken: een tweede klik op hetzelfde moment botst op de sleutel in de databank. Een
 * reeks die intussen weggehaald werd (`vorige`) geeft een nieuw id.
 */
export function careReeksId(careId: string, vorige: string | null): string {
  const h = createHash('sha256').update(`ngs-care-reeks:${careId}:${vorige ?? 'eerste'}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}
