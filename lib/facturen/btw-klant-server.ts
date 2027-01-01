import 'server-only'
import { rijOfFout } from '@/lib/leesfout'
import { isBtwVerlegd } from '@/lib/facturen/btw-klant'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/** Is deze klant een Nederlands bedrijf met een btw-nummer? Niet te lezen = een fout, nooit stil 21%. */
export async function klantBtwVerlegd(admin: Admin, clientId: unknown): Promise<boolean> {
  if (typeof clientId !== 'string' || !clientId) return false
  const k = rijOfFout(await admin.from('clients').select('btw_nummer, adres_land').eq('id', clientId).maybeSingle()) as { btw_nummer?: string | null; adres_land?: string | null } | null
  return isBtwVerlegd(k ? { btw: k.btw_nummer, land: k.adres_land } : null)
}

/** Zet wat een scherm meestuurt op 0%: de kop en elke regel. */
export function zetInvoerVerlegd(b: Record<string, unknown>): void {
  b.vat_pct = 0
  for (const k of ['regels', 'lines'] as const) {
    if (Array.isArray(b[k])) b[k] = (b[k] as unknown[]).map((r) => (r && typeof r === 'object' ? { ...r, btw_pct: 0 } : r))
  }
}
