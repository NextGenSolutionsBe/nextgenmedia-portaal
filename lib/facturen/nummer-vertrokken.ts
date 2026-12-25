// Een factuurnummer dat al naar een klant vertrok (per mail of via Peppol), is
// gebruikt, ook als het item nog niet als gefactureerd gemarkeerd is.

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

/** Vertrok dit nummer al op een ander item? Een mislukte verzending telt niet. Lukt het lezen niet, dan telt enkel de gewone controle. */
export async function vertrokOpAnder(admin: Admin, nummer: string, item: ZelfdeItem): Promise<boolean> {
  const [mails, peppol] = await Promise.all([
    admin.from('factuur_links').select('nummer, item_id, invoice_id').eq('nummer', nummer).neq('status', 'mislukt').limit(50),
    admin.from('factuur_peppol').select('nummer, item_id, invoice_id').eq('nummer', nummer).in('status', ['bezig', 'verstuurd']).limit(50),
  ])
  return ([...(mails.data ?? []), ...(peppol.data ?? [])] as VertrokkenRij[]).some((r) => !isZelfdeItem(r, item))
}
