/**
 * Een kleine nagebootste databank voor tests: tabellen in het geheugen, hoogstens 1000 rijen per vraag
 * (zoals PostgREST) en fouten op vraag. `.or(...)` filtert niet: de code moet zelf ook kijken.
 */
export type Rij = Record<string, any>
type Vraag = { tabel: string; soort: 'select' | 'update' | 'delete' | 'insert'; waarden?: Rij }

export function nepDatabank(tabellen: Record<string, Rij[]>, opties: { fout?: (v: Vraag) => string | null } = {}) {
  const log: Vraag[] = []
  const from = (tabel: string) => {
    const v: Vraag = { tabel, soort: 'select' }
    const filters: ((r: Rij) => boolean)[] = []
    const volgorde: { kolom: string; op: boolean }[] = []
    let van = 0, tot = 999, telling = false
    const voer = () => {
      log.push(v)
      const fout = opties.fout?.(v)
      if (fout) return { data: null, error: { message: fout }, count: null }
      const alle = (tabellen[tabel] ??= [])
      if (v.soort === 'insert') { const n = { id: `nieuw-${alle.length + 1}`, ...v.waarden }; alle.push(n); return { data: [n], error: null, count: 1 } }
      const raak = alle.filter((r) => filters.every((f) => f(r)))
      if (v.soort === 'update') raak.forEach((r) => Object.assign(r, v.waarden))
      if (v.soort === 'delete') tabellen[tabel] = alle.filter((r) => !raak.includes(r))
      const s = [...raak].sort((x, y) => {
        for (const o of volgorde) { const a = x[o.kolom] ?? '', b = y[o.kolom] ?? ''; if (a !== b) return (a < b ? -1 : 1) * (o.op ? 1 : -1) }
        return 0
      })
      return { data: s.slice(van, Math.min(tot + 1, van + 1000)).map((r) => ({ ...r })), error: null, count: telling ? raak.length : null }
    }
    const q: any = {
      select: (_k?: string, o?: { count?: string }) => { telling = !!o?.count; return q },
      insert: (w: Rij) => { v.soort = 'insert'; v.waarden = w; return q },
      update: (w: Rij) => { v.soort = 'update'; v.waarden = w; return q },
      delete: () => { v.soort = 'delete'; return q },
      eq: (k: string, w: unknown) => { filters.push((r) => r[k] === w); return q },
      in: (k: string, w: unknown[]) => { filters.push((r) => w.includes(r[k])); return q },
      is: (k: string, w: unknown) => { filters.push((r) => (r[k] ?? null) === w); return q },
      not: (k: string) => { filters.push((r) => r[k] != null); return q },
      lt: (k: string, w: any) => { filters.push((r) => r[k] != null && r[k] < w); return q },
      gte: (k: string, w: any) => { filters.push((r) => r[k] != null && r[k] >= w); return q },
      /** Enkel zonder jokers, zoals ilikeExact in lib/supabase/filters: hoofdletters tellen niet. */
      ilike: (k: string, w: string) => { const zonder = w.replace(/\\([%_\\])/g, '$1').toLowerCase(); filters.push((r) => String(r[k] ?? '').toLowerCase() === zonder); return q },
      or: () => q,
      order: (kolom: string, o?: { ascending?: boolean }) => { volgorde.push({ kolom, op: o?.ascending !== false }); return q },
      range: (a: number, b: number) => { van = a; tot = b; return q },
      limit: (n: number) => { tot = n - 1; return q },
      maybeSingle: async () => { const r = voer(); return { ...r, data: r.data?.[0] ?? null } },
      single: async () => { const r = voer(); return { ...r, data: r.data?.[0] ?? null } },
      then: (ok: any, nok: any) => Promise.resolve().then(voer).then(ok, nok),
    }
    return q
  }
  return { from, log, tabellen }
}
