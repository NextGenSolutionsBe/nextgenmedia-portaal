import { zoneNaarIso, plusDagen } from '@/lib/meetings/model'

const DATUM = /^\d{4}-\d{2}-\d{2}$/

/**
 * De grenzen van een datumfilter in Belgische tijd: vanaf middernacht van de eerste dag tot (niet
 * tot en met) middernacht na de laatste. Zo klopt een dag in de winter, in de zomer en op de dag
 * dat de klok verspringt. Geen geldige datum = geen grens.
 */
export function dagGrenzen(van: string, tot: string): { vanaf: string | null; voor: string | null } {
  return {
    vanaf: DATUM.test(van) ? zoneNaarIso(van, '00:00') : null,
    voor: DATUM.test(tot) ? zoneNaarIso(plusDagen(tot, 1), '00:00') : null,
  }
}
