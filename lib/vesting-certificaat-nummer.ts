import { createHash } from 'crypto'
import type { Onderwerp } from '@/lib/vesting-akkoord'

/**
 * Nummer van een vestingcertificaat (uniek in de databank, ook de naam van de pdf).
 * De kaart telt mee: twee inkomsten met precies dezelfde cijfers krijgen elk hun certificaat.
 */
export const certificaatNummer = (onderwerp: Onderwerp, id: string, tekst: string): string =>
  `VC-${createHash('sha256').update(`${onderwerp}:${id}:${tekst}`).digest('hex').slice(0, 10).toUpperCase()}`
