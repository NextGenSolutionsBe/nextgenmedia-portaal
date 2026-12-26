/**
 * Nakijken wat het venster Beschikbaarheid bewaart (geen databank, dus te testen).
 * Alles wordt gecontroleerd vóór er iets geschreven wordt: anders zou één foute
 * dag de bestaande werkuren wissen zonder dat er nieuwe komen.
 */

export type RegelRij = { weekday: number; start_time: string; end_time: string }
export type UitzonderingRij = { date: string; closed: boolean; start_time: string | null; end_time: string | null; note: string | null }
type Uit<T> = { ok: true; rijen: T[] } | { ok: false; fout: string }

const TIJD = /^([01]\d|2[0-3]):[0-5]\d(:\d{2})?$/
const echteDag = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d

/** Blokken zonder tijden of met een einde vóór het begin vallen stil weg, zoals in het scherm. */
export function leesWerkuren(ruw: unknown[]): Uit<RegelRij> {
  const rijen: RegelRij[] = []
  for (const r of ruw as { weekday?: unknown; start_time?: unknown; end_time?: unknown }[]) {
    const van = String(r?.start_time ?? ''), tot = String(r?.end_time ?? '')
    if (!van || !tot || tot <= van) continue
    const dag = Number(r.weekday)
    if (!Number.isInteger(dag) || dag < 0 || dag > 6) return { ok: false, fout: 'Een blok werkuren heeft geen geldige dag.' }
    if (!TIJD.test(van) || !TIJD.test(tot)) return { ok: false, fout: 'Een blok werkuren heeft geen geldig uur (bv. 09:00).' }
    rijen.push({ weekday: dag, start_time: van, end_time: tot })
  }
  return { ok: true, rijen }
}

export function leesUitzonderingen(ruw: unknown[]): Uit<UitzonderingRij> {
  const rijen: UitzonderingRij[] = []
  const gezien = new Set<string>()
  for (const e of ruw as { date?: unknown; closed?: unknown; start_time?: unknown; end_time?: unknown; note?: unknown }[]) {
    if (!e?.date) continue
    const dag = String(e.date)
    if (!echteDag(dag)) return { ok: false, fout: 'Een uitzondering heeft geen geldige datum.' }
    if (gezien.has(dag)) return { ok: false, fout: `${dag.split('-').reverse().join('/')} staat er twee keer in.` }
    gezien.add(dag)
    const open = e.closed === false
    const van = open ? String(e.start_time ?? '') || null : null
    const tot = open ? String(e.end_time ?? '') || null : null
    if ((van && !TIJD.test(van)) || (tot && !TIJD.test(tot))) return { ok: false, fout: 'Een uitzondering heeft geen geldig uur (bv. 09:00).' }
    rijen.push({ date: dag, closed: !open, start_time: van, end_time: tot, note: e.note ? String(e.note) : null })
  }
  return { ok: true, rijen }
}

/**
 * Is er voor deze weekdag of datum iets veranderd in het venster, tegenover wat het toonde (`toen`)? Enkel die dagen worden
 * bewaard, de rest blijft zoals een collega ze intussen zette. Zonder `toen` telt elke dag.
 */
export function dagVeranderd<T>(toen: Uit<T> | null, nieuw: T[], dagVan: (rij: T) => number | string): (dag: number | string) => boolean {
  const op = (rijen: T[], dag: number | string) => JSON.stringify(rijen.filter((r) => dagVan(r) === dag))
  return (dag) => !toen?.ok || op(toen.rijen, dag) !== op(nieuw, dag)
}

export function isTijdzone(v: string): boolean {
  try { new Intl.DateTimeFormat('nl', { timeZone: v }); return true } catch { return false }
}
