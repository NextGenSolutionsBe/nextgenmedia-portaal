/**
 * Klanten en betalingen (werking versie 3, fase 8). Pure regels, getest in
 * tests/werking-v3-fase8.test.ts. De server staat in `v3-server.ts`.
 */
import type { WerkingInstellingen } from '@/lib/werking/instellingen'

export type Tak = 'nextgenmedia' | 'nextgensolutions'
export const TAKKEN: { key: Tak; naam: string }[] = [{ key: 'nextgenmedia', naam: 'Media' }, { key: 'nextgensolutions', naam: 'Solutions' }]
export const isTak = (v: unknown): v is Tak => v === 'nextgenmedia' || v === 'nextgensolutions'

const voornaam = (s: string | null | undefined) => (s ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
export const zelfdePersoon = (a: string | null | undefined, b: string | null | undefined) => !!voornaam(a) && voornaam(a) === voornaam(b)

/** Wie mag een klant stoppen of weigeren bij deze tak: de instelling, anders de verantwoordelijke van het domein. */
export function stopperVan(w: Pick<WerkingInstellingen, 'klanten' | 'domeinen'>, tak: Tak): string {
  return tak === 'nextgenmedia' ? (w.klanten.stoppen_media || w.domeinen.media) : (w.klanten.stoppen_solutions || w.domeinen.solutions)
}
/** Wie bewaakt de betalingen: de instelling, anders de verantwoordelijke van Financiën & legal. */
export const bewakerVan = (w: Pick<WerkingInstellingen, 'klanten' | 'domeinen'>) => w.klanten.betalingen_bewaker || w.domeinen.financien_legal

/** Het kwartaal van een datum, bv. 2026-Q4. */
export function kwartaalVan(d: string): string {
  const m = Number(d.slice(5, 7))
  return `${d.slice(0, 4)}-Q${Math.ceil(m / 3)}`
}

export type Gunst = { id: string; wat: string; normaal_bedrag: number | null; op: string; door: string | null }

/** Gunsten in hetzelfde kwartaal als `dag`. */
export const gunstenDitKwartaal = (gunsten: Gunst[], dag: string) => gunsten.filter((g) => kwartaalVan(g.op.slice(0, 10)) === kwartaalVan(dag))

export function controleerGunst(v: { wat?: unknown; normaal_bedrag?: unknown }): { ok: true; wat: string; normaal_bedrag: number | null } | { ok: false; fout: string } {
  const wat = typeof v.wat === 'string' ? v.wat.replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  if (wat.length < 3) return { ok: false, fout: 'Zeg wat je gratis doet.' }
  const ruw = v.normaal_bedrag
  if (ruw === null || ruw === undefined || ruw === '') return { ok: true, wat, normaal_bedrag: null }
  const n = typeof ruw === 'string' ? Number(ruw.replace(/\./g, '').replace(',', '.')) : Number(ruw)
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return { ok: false, fout: 'Het bedrag klopt niet.' }
  return { ok: true, wat, normaal_bedrag: Math.round(n * 100) / 100 }
}

export function controleerStop(v: { tak?: unknown; soort?: unknown; reden?: unknown }): { ok: true; tak: Tak; soort: 'gestopt' | 'geweigerd'; reden: string } | { ok: false; fout: string } {
  if (!isTak(v.tak)) return { ok: false, fout: 'Kies Media of Solutions.' }
  const soort = v.soort === 'geweigerd' ? 'geweigerd' : v.soort === 'gestopt' ? 'gestopt' : null
  if (!soort) return { ok: false, fout: 'Kies gestopt of geweigerd.' }
  const reden = typeof v.reden === 'string' ? v.reden.trim().slice(0, 1000) : ''
  if (reden.length < 5) return { ok: false, fout: 'Geef een reden (minstens vijf tekens).' }
  return { ok: true, tak: v.tak, soort, reden }
}

/** Een onbetaalde factuur: verstuurd, niet betaald en de betaaltermijn voorbij. */
export function isOnbetaald(f: { status: string | null; betaalstatus: string | null; due_date: string | null }, vandaag: string): boolean {
  return f.status === 'verstuurd' && f.betaalstatus !== 'betaald' && !!f.due_date && f.due_date.slice(0, 10) < vandaag
}
export const dagenTeLaat = (due: string, vandaag: string) => Math.round((Date.parse(`${vandaag}T12:00:00Z`) - Date.parse(`${due.slice(0, 10)}T12:00:00Z`)) / 86_400_000)
