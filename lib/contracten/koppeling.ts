/** Een nieuw contract aan een klant, kaart en deal hangen: de regels (geen databank, dus te testen). */

const UUID = /^[0-9a-f-]{36}$/i
export const idOf = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v : null)

export type KoppelFout = { error: string; status: number; code?: string }
type MetKlant = { client_id: string | null } | null

/**
 * Horen de kaart en de deal bij de klant van het contract? Een kaart of deal zonder klant mag
 * (die krijgt de klant van het contract). Bestaat de kaart niet meer, dan maakt de app er gewoon
 * een. Null = in orde.
 */
export function redenAndereKlant(o: { clientId: string | null; kaart: MetKlant; dealGevraagd: boolean; deal: MetKlant }): KoppelFout | null {
  if (o.kaart?.client_id && o.kaart.client_id !== o.clientId) return { error: 'Die kaart hoort bij een andere klant.', status: 422, code: 'pipeline' }
  if (!o.dealGevraagd) return null
  if (!o.deal) return { error: 'Die deal bestaat niet (meer).', status: 422 }
  if (o.deal.client_id && o.deal.client_id !== o.clientId) return { error: 'Die deal hoort bij een andere klant.', status: 422 }
  return null
}
