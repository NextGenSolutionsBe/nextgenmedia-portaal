// Geen Belgische btw voor een onderneming in het buitenland: in een ander EU-land is de btw verlegd,
// buiten de EU is de dienst niet onderworpen. Altijd 0%, nooit 21%. De regels zelf staan in `btwStand`
// (lib/facturen/factuur-document.ts). Client- en serverveilig.
import { validateBtw } from '@/lib/btw'
import { btwStand, isEuLand, landCodeVan } from '@/lib/facturen/factuur-document'

export type KlantBtw = { naam?: string | null; btw?: string | null; land?: string | null }

/** Moet deze klant op 0%? Enkel als het zeker is: het land klopt met het btw-nummer en het nummer heeft de juiste vorm. */
export const isBtwVerlegd = (k: KlantBtw | null | undefined): boolean => !!k && btwStand(k).nul

/** Het btw-tarief voor deze klant: 0% voor een buitenlandse onderneming, anders het gewone tarief. */
export const btwVoorKlant = (k: KlantBtw | null | undefined, gewoon: number): number => (isBtwVerlegd(k) ? 0 : gewoon)

/** Alle regels op 0% (dezelfde lijst terug als er niets te veranderen valt). */
export const regelsVerlegd = <T extends { btw_pct: number }>(regels: T[]): T[] => (regels.some((r) => r.btw_pct !== 0) ? regels.map((r) => ({ ...r, btw_pct: 0 })) : regels)

/** Een btw-nummer nakijken voor deze klant. Buiten de EU telt elk ondernemingsnummer, zoals de klant het gaf: wij kennen die vormen niet. */
export function validateKlantBtw(btw: unknown, land: unknown): { ok: boolean; value: string; error?: string } {
  const t = String(btw ?? '').trim(), code = landCodeVan({ land: String(land ?? '') })
  if (!t || !code || isEuLand(code)) return validateBtw(t)
  return t.replace(/\D/g, '').length >= 4 ? { ok: true, value: t.toUpperCase().slice(0, 40) } : { ok: false, value: t, error: 'Vul het ondernemingsnummer van de klant in, met minstens vier cijfers.' }
}
