import 'server-only'
import { rijOfFout } from '@/lib/leesfout'
import { btwStand, waaromNul } from '@/lib/facturen/factuur-document'
import { controleerBtwNummer } from '@/lib/facturen/btw-controle-server'
import type { KlantBtw } from '@/lib/facturen/btw-klant'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

async function leesKlantBtw(admin: Admin, clientId: unknown): Promise<KlantBtw | null> {
  if (typeof clientId !== 'string' || !clientId) return null
  const k = rijOfFout(await admin.from('clients').select('company_name, btw_nummer, adres_land').eq('id', clientId).maybeSingle()) as { company_name?: string | null; btw_nummer?: string | null; adres_land?: string | null } | null
  return k ? { naam: k.company_name, btw: k.btw_nummer, land: k.adres_land } : null
}

/** Is deze klant een onderneming in het buitenland (0%)? Niet te lezen = een fout, nooit stil 21%. */
export async function klantBtwVerlegd(admin: Admin, clientId: unknown): Promise<boolean> {
  const k = await leesKlantBtw(admin, clientId)
  return !!k && btwStand(k).nul
}

/**
 * Mag een factuur met deze tarieven zo uitgereikt worden aan deze klant? Dezelfde regels als op de factuur zelf
 * (bouwFactuur), voor wie een item markeert zonder de factuur in de app te maken. null = in orde.
 */
export async function waaromBtwNiet(admin: Admin, clientId: unknown, tarieven: number[]): Promise<string | null> {
  const k = await leesKlantBtw(admin, clientId)
  if (!k) return null
  const s = btwStand(k), wie = k.naam?.trim() || 'de klant'
  if (s.fout) return s.fout
  if (s.nul && tarieven.some((t) => t > 0)) return `${waaromNul(k)} Zet de btw eerst op 0% (Factuur maken, knop Btw op 0% zetten).`
  if (!s.nul && tarieven.some((t) => t === 0)) {
    if (s.regime === 'binnenland') return `Deze factuur staat op 0% btw, maar ${wie} is een Belgische klant. Zet de btw op 21% of vraag het na bij de boekhouder.`
    if (s.regime === 'eu_particulier' || s.regime === 'onbekend') return `Deze factuur staat op 0% btw, maar ${wie} heeft geen btw-nummer uit een ander land. Vul het btw-nummer in bij de klant, of zet de btw op 21%.`
  }
  if (s.regime !== 'eu_verlegd') return null
  // Enkel markeren: antwoordt het register even niet, dan houdt dat niemand tegen. Een ongeldig nummer wel.
  const c = await controleerBtwNummer(admin, { naam: wie, btw: k.btw, clientId: String(clientId) })
  return c.tijdelijk ? null : c.fout
}

/** Zet wat een scherm meestuurt op 0%: de kop en elke regel. */
export function zetInvoerVerlegd(b: Record<string, unknown>): void {
  b.vat_pct = 0
  for (const k of ['regels', 'lines'] as const) {
    if (Array.isArray(b[k])) b[k] = (b[k] as unknown[]).map((r) => (r && typeof r === 'object' ? { ...r, btw_pct: 0 } : r))
  }
}
