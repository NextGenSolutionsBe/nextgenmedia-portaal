import { rijenBijIds } from '@/lib/alle-rijen'
import { contractStand } from './contract-stand'

/**
 * Open facturen of maandreeksen, zonder wat bij een contract hoort dat niet getekend is of niet doorging: daar valt nog
 * niets te factureren, zoals in Facturen. Gewerkte uren tellen altijd, dat werk is gedaan.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function zonderWachtend<T extends { contract_id?: string | null; voorstel_sleutel?: string | null }>(admin: { from: (t: string) => any }, rijen: T[]): Promise<T[]> {
  const contractVan = (r: T) => (r.voorstel_sleutel?.startsWith('uren:') ? null : r.contract_id ?? null)
  const contracten = await rijenBijIds<{ id: string; status: string | null }>(rijen.map(contractVan), (ids, a, b) => admin.from('contracts').select('id, status').in('id', ids).order('id').range(a, b))
  const wacht = new Set<string | null>(contracten.filter((c) => contractStand(c.status) !== 'vrij').map((c) => c.id))
  return rijen.filter((r) => !wacht.has(contractVan(r)))
}
