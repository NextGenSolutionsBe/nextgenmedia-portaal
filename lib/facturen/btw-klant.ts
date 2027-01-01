// Btw verlegd voor een Nederlands bedrijf (29 dec 2026, op vraag): altijd 0%, nooit 21%.
// Enkel als de klant in Nederland zit én een volledig Nederlands btw-nummer heeft; zonder dat nummer
// mag de btw niet verlegd worden. Client- en serverveilig.
import { normalizeBtw } from '@/lib/btw'
import { landCodeVan } from '@/lib/facturen/factuur-document'

export const isBtwVerlegd = (k: { btw?: string | null; land?: string | null } | null | undefined): boolean =>
  !!k && landCodeVan({ land: k.land, btw: k.btw }) === 'NL' && /^NL\d{9}B\d{2}$/.test(normalizeBtw(k.btw))

/** Het btw-tarief voor deze klant: 0% bij een Nederlands bedrijf, anders het gewone tarief. */
export const btwVoorKlant = (k: { btw?: string | null; land?: string | null } | null | undefined, gewoon: number): number => (isBtwVerlegd(k) ? 0 : gewoon)

/** Alle regels op 0% (dezelfde lijst terug als er niets te veranderen valt). */
export const regelsVerlegd = <T extends { btw_pct: number }>(regels: T[]): T[] => (regels.some((r) => r.btw_pct !== 0) ? regels.map((r) => ({ ...r, btw_pct: 0 })) : regels)
