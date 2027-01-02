import { zelfdeTekst } from '@/lib/ilike'

/**
 * Een dossier zonder login koppelen op e-mailadres (security review, 25 dec 2026).
 * Zuivere regels, gedeeld door de middleware (/team), de startpagina en leesTeamLid.
 */

/** Een login van een klant of partner neemt nooit een personeelsdossier over, ook niet met hetzelfde adres. */
export const magOpEmailKoppelen = (rol: string | null | undefined): boolean => rol !== 'client' && rol !== 'freelancer'

/** De ene rij met exact dit e-mailadres. Geen of meer dan één = niet zeker, dus geen. */
export function enigeOpEmail<T extends { email?: string | null }>(rijen: readonly T[] | null | undefined, email: string | null | undefined): T | null {
  const raak = (rijen ?? []).filter((r) => zelfdeTekst(r.email, email))
  return raak.length === 1 ? raak[0] : null
}
