import { rijenBijIds } from '@/lib/alle-rijen'
import { contractStand, isUrenItem } from './contract-stand'

/**
 * Open facturen of maandreeksen, zonder wat bij een contract hoort dat niet getekend is of niet doorging: daar valt nog
 * niets te factureren, zoals in Facturen. Gewerkte uren tellen altijd, dat werk is gedaan.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function zonderWachtend<T extends { contract_id?: string | null; voorstel_sleutel?: string | null }>(admin: { from: (t: string) => any }, rijen: T[]): Promise<T[]> {
  const contractVan = (r: T) => (isUrenItem(r.voorstel_sleutel) ? null : r.contract_id ?? null)
  const contracten = await rijenBijIds<{ id: string; status: string | null }>(rijen.map(contractVan), (ids, a, b) => admin.from('contracts').select('id, status').in('id', ids).order('id').range(a, b))
  const wacht = new Set<string | null>(contracten.filter((c) => contractStand(c.status) !== 'vrij').map((c) => c.id))
  return rijen.filter((r) => !wacht.has(contractVan(r)))
}

/** Een maand van een reeks met een eigen factuur volgt het contract van haar reeks. */
export function metReeksContract<F extends { id: string; contract_id: string | null }>(facturen: F[], reeksen: { id: string; contract_id?: string | null }[], maanden: { recurring_id: string; invoice_id?: string | null }[]): F[] {
  const vanReeks = new Map(reeksen.map((r) => [r.id, r.contract_id ?? null]))
  const vanFactuur = new Map(maanden.filter((m) => m.invoice_id).map((m) => [m.invoice_id, vanReeks.get(m.recurring_id) ?? null]))
  return facturen.map((f) => ({ ...f, contract_id: f.contract_id ?? vanFactuur.get(f.id) ?? null }))
}
