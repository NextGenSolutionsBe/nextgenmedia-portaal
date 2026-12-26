// Een kleine nagebootste databank voor de tests: filters, volgorde en, zoals de echte
// API, nooit meer dan 1000 rijen per vraag, ook niet met .limit(5000). Een gekoppelde
// tabel (abm_bedrijven.bedrijf) staat als object in de rij.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Rij = Record<string, any>
type Opties = {
  /** Unieke index: geeft de sleutel van een rij, of null als ze er niet onder valt. */
  uniek?: Record<string, (r: Rij) => string | null>
  /** Loopt net voor een schrijfactie: hier kruipt een collega ertussen. */
  ervoor?: (tabel: string, soort: 'insert' | 'update' | 'delete', rij: Rij | null) => void
  /** Geeft een foutmelding terug als deze vraag moet mislukken. */
  fout?: (tabel: string, soort: 'select' | 'insert' | 'update' | 'delete', kolommen: string) => string | null | undefined | false
}
export const MAX_RIJEN = 1000

export function nepDatabank(t: Record<string, Rij[]>, o: Opties = {}) {
  let volg = 0
  const veld = (r: Rij, k: string) => k.split('.').reduce((x: any, d) => x?.[d], r) ?? null
  const vergelijk = (a: any, b: any) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? '')))
  return {
    from(tabel: string) {
      t[tabel] ??= []
      const filters: ((r: Rij) => boolean)[] = []
      const volgorde: { k: string; op: boolean }[] = []
      let bereik: [number, number] | null = null
      let actie: { soort: 'insert' | 'update' | 'delete'; rij: Rij | null } | null = null
      let kolommen = ''
      const doe = () => {
        if (actie) o.ervoor?.(tabel, actie.soort, actie.rij)
        const mis = o.fout?.(tabel, actie?.soort ?? 'select', kolommen)
        if (mis) return { data: null, error: { message: mis } }
        if (actie?.soort === 'insert') {
          const nieuw = { id: `id-${++volg}`, ...actie.rij }
          const s = o.uniek?.[tabel]
          const sleutel = s?.(nieuw)
          if (sleutel && t[tabel].some((r) => s!(r) === sleutel)) return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
          t[tabel].push(nieuw)
          return { data: [{ ...nieuw }], error: null }
        }
        let rijen = t[tabel].filter((r) => filters.every((f) => f(r)))
        if (actie?.soort === 'update') for (const r of rijen) Object.assign(r, actie.rij)
        if (actie?.soort === 'delete') t[tabel] = t[tabel].filter((r) => !rijen.includes(r))
        for (const v of [...volgorde].reverse()) rijen = [...rijen].sort((a, b) => (v.op ? 1 : -1) * vergelijk(veld(a, v.k), veld(b, v.k)))
        if (bereik) rijen = rijen.slice(bereik[0], bereik[1] + 1)
        return { data: rijen.slice(0, MAX_RIJEN).map((r) => ({ ...r })), error: null }
      }
      const een = async () => { const r = doe(); return { data: r.data?.[0] ?? null, error: r.error } }
      const f = (test: (r: Rij) => boolean) => { filters.push(test); return q }
      const q: any = {
        select: (k?: string) => { kolommen = k ?? '*'; return q },
        eq: (k: string, w: any) => f((r) => veld(r, k) === w), neq: (k: string, w: any) => f((r) => veld(r, k) !== w),
        is: (k: string, w: any) => f((r) => veld(r, k) === w), in: (k: string, w: any[]) => f((r) => w.includes(veld(r, k))),
        not: (k: string, _op: string, w: any) => f((r) => veld(r, k) !== w),
        gte: (k: string, w: any) => f((r) => veld(r, k) !== null && veld(r, k) >= w), gt: (k: string, w: any) => f((r) => veld(r, k) !== null && veld(r, k) > w),
        lte: (k: string, w: any) => f((r) => veld(r, k) !== null && veld(r, k) <= w), lt: (k: string, w: any) => f((r) => veld(r, k) !== null && veld(r, k) < w),
        contains: (k: string, w: Rij) => f((r) => Object.entries(w).every(([a, b]) => veld(r, k)?.[a] === b)),
        order: (k: string, x?: { ascending?: boolean }) => { volgorde.push({ k, op: x?.ascending !== false }); return q },
        limit: (n: number) => { bereik = [0, n - 1]; return q }, range: (a: number, b: number) => { bereik = [a, b]; return q },
        insert: (rij: Rij) => { actie = { soort: 'insert', rij }; return q }, update: (rij: Rij) => { actie = { soort: 'update', rij }; return q },
        upsert: (rij: Rij, x?: { onConflict?: string }) => {
          const sleutels = (x?.onConflict ?? 'id').split(',')
          const zelfde = (r: Rij) => sleutels.every((k) => r[k] === rij[k])
          if (t[tabel].some(zelfde)) { actie = { soort: 'update', rij }; return f(zelfde) }
          actie = { soort: 'insert', rij }; return q
        },
        delete: () => { actie = { soort: 'delete', rij: null }; return q },
        maybeSingle: een, single: een,
        then: (ok: any, nok: any) => Promise.resolve().then(doe).then(ok, nok),
      }
      return q
    },
  }
}
