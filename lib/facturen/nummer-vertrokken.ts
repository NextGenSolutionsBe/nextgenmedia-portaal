// Een factuurnummer dat al naar een klant vertrok (per mail of via Peppol), is
// gebruikt, ook als het item nog niet als gefactureerd gemarkeerd is.

import { leesFactuurnummer, zelfdeFactuurnummer } from '@/lib/facturatie/factuurnummer'
import { ilikeExact } from '@/lib/ilike'

export type VertrokkenRij = { nummer: string; item_id: string | null; invoice_id: string | null }
export type ZelfdeItem = { id: string; invoice_id: string | null; recurring_id: string | null; maand: string | null }

/** Hoort deze mail of verzending bij dit item? Een maand van een reeks kan intussen een eigen factuur geworden zijn. */
export function isZelfdeItem(r: Pick<VertrokkenRij, 'item_id' | 'invoice_id'>, item: ZelfdeItem): boolean {
  if (item.invoice_id && r.invoice_id === item.invoice_id) return true
  const eigen = [item.id, item.invoice_id ? `inv:${item.invoice_id}` : null, item.recurring_id && item.maand ? `rec:${item.recurring_id}:${item.maand}` : null]
  return !!r.item_id && eigen.includes(r.item_id)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/** Vindt ook "2027-31" als we "2027-0031" zoeken; daarna telt enkel zelfdeFactuurnummer. */
function patroon(nummer: string): string {
  const n = leesFactuurnummer(nummer)
  return n ? `${n.jaar}-%${n.volgnr}` : ilikeExact(nummer.trim())
}

/** Vertrok dit nummer al op een ander item? Een mislukte verzending telt niet. Lukt het lezen niet, dan telt enkel de gewone controle. */
export async function vertrokOpAnder(admin: Admin, nummer: string, item: ZelfdeItem): Promise<boolean> {
  const [mails, peppol] = await Promise.all([
    admin.from('factuur_links').select('nummer, item_id, invoice_id').ilike('nummer', patroon(nummer)).neq('status', 'mislukt').limit(1000),
    admin.from('factuur_peppol').select('nummer, item_id, invoice_id').ilike('nummer', patroon(nummer)).in('status', ['bezig', 'verstuurd']).limit(1000),
  ])
  return ([...(mails.data ?? []), ...(peppol.data ?? [])] as VertrokkenRij[]).some((r) => zelfdeFactuurnummer(r.nummer, nummer) && !isZelfdeItem(r, item))
}
