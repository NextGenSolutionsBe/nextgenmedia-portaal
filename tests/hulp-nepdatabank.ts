// Kleine databank in het geheugen voor servertests: hoogstens 1000 rijen per vraag (zoals de
// echte API), updated_at op invoices bij elke wijziging (zoals de trigger), een unieke
// voorstel_sleutel, fouten op vraag en een haakje vlak voor een vraag loopt.
// Moet als EERSTE geïmporteerd worden: vervangt server-only modules.
/* eslint-disable @typescript-eslint/no-explicit-any */
import Module from 'module'
import { randomUUID } from 'crypto'

export type Rij = Record<string, any>
type Soort = 'select' | 'insert' | 'update' | 'delete' | 'upsert'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 } }) }
  return origineel.call(this, req, parent, isMain)
}

export function nepDatabank(tabellen: Record<string, Rij[]>) {
  let teller = 0
  // Elke wijziging krijgt een eigen tijdstip van nu; wat er al stond is van een tijd geleden.
  const tijd = () => `${new Date().toISOString().slice(0, -1)}${String(++teller % 1000).padStart(3, '0')}+00:00`
  for (const r of tabellen.invoices ?? []) r.updated_at ??= '2026-01-05T10:00:00.000000+00:00'
  const db = {
    tabellen,
    /** Fout voor een vraag: geef een tekst terug, of niets als ze mag lukken. */
    fout: null as null | ((tabel: string, soort: Soort, kolommen: string) => string | undefined),
    /** Loopt vlak voor een vraag uitgevoerd wordt (om iemand anders er tussen te laten komen). */
    voor: null as null | ((tabel: string, soort: Soort) => void | Promise<void>),
    /** Elke schrijfactie, om na te gaan dat er niets veranderde. */
    schrijf: [] as string[],
    tijd,
    from(tabel: string) {
      const filters: ((r: Rij) => boolean)[] = []
      const volgorde: { kol: string; op: boolean }[] = []
      let soort: Soort = 'select', data: any = null, kolommen = '', conflict = '', enkel: '' | 'single' | 'maybe' = '', bereik: [number, number] | null = null, max = 1000, telt = false
      const rijen = () => (tabellen[tabel] ??= [])
      const voerUit = async () => {
        await db.voor?.(tabel, soort)
        const f = db.fout?.(tabel, soort, kolommen)
        if (f) return { data: null, error: { message: f } }
        if (soort !== 'select') db.schrijf.push(`${tabel}.${soort}`)
        const past = rijen().filter((r) => filters.every((x) => x(r)))
        let uit: Rij[] = past
        if (soort === 'insert' || soort === 'upsert') {
          uit = []
          for (const d of (Array.isArray(data) ? data : [data]) as Rij[]) {
            const sleutels = conflict.split(',').filter(Boolean)
            const al = soort === 'upsert' ? rijen().find((r) => sleutels.every((s) => r[s] === d[s])) : undefined
            if (al) { Object.assign(al, d); uit.push(al); continue }
            if (tabel === 'invoices' && d.voorstel_sleutel && rijen().some((r) => r.voorstel_sleutel === d.voorstel_sleutel && r.status !== 'geannuleerd')) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } }
            }
            if (tabel === 'recurring_invoice_months' && rijen().some((r) => r.recurring_id === d.recurring_id && r.month === d.month)) return { data: null, error: { code: '23505', message: 'duplicate key value' } }
            if (soort === 'insert' && d.id && rijen().some((r) => r.id === d.id)) return { data: null, error: { code: '23505', message: 'duplicate key value' } }
            const nieuw = { id: randomUUID(), ...d, ...(tabel === 'invoices' ? { updated_at: tijd() } : {}) }
            rijen().push(nieuw); uit.push(nieuw)
          }
        } else if (soort === 'update') {
          for (const r of past) Object.assign(r, data, tabel === 'invoices' ? { updated_at: tijd() } : {})
        } else if (soort === 'delete') {
          tabellen[tabel] = rijen().filter((r) => !past.includes(r))
        } else {
          uit = [...past].sort((a, b) => {
            for (const v of volgorde) { const x = String(a[v.kol] ?? ''), y = String(b[v.kol] ?? ''); if (x !== y) return (x < y ? -1 : 1) * (v.op ? 1 : -1) }
            return 0
          })
          uit = bereik ? uit.slice(bereik[0], Math.min(bereik[1] + 1, bereik[0] + 1000)) : uit.slice(0, Math.min(max, 1000))
        }
        const kopie = uit.map((r) => ({ ...r }))
        if (enkel === 'single') return kopie.length === 1 ? { data: kopie[0], error: null } : { data: null, error: { message: 'geen rij' } }
        return { data: enkel === 'maybe' ? kopie[0] ?? null : kopie, error: null, ...(telt ? { count: past.length } : {}) }
      }
      const q: any = {
        select(k?: string, o?: { count?: string }) { kolommen = k ?? ''; telt = !!o?.count; return q },
        insert(d: any) { soort = 'insert'; data = d; return q },
        update(d: any) { soort = 'update'; data = d; return q },
        upsert(d: any, o?: { onConflict?: string }) { soort = 'upsert'; data = d; conflict = o?.onConflict ?? 'id'; return q },
        delete() { soort = 'delete'; return q },
        eq(k: string, v: any) { filters.push((r) => r[k] === v); return q },
        neq(k: string, v: any) { filters.push((r) => r[k] !== v); return q },
        in(k: string, v: any[]) { filters.push((r) => v.includes(r[k])); return q },
        is(k: string, v: any) { filters.push((r) => (r[k] ?? null) === v); return q },
        not(k: string, op: string, v: any) { filters.push((r) => (op === 'is' ? (r[k] ?? null) !== v : !String(v).slice(1, -1).split(',').includes(String(r[k])))); return q },
        or(f: string) {
          const delen = (f.match(/[^,(]+(\([^)]*\))?/g) ?? []).map((d) => { const [k, op, ...w] = d.split('.'); return { k, op, w: w.join('.').replace(/^"|"$/g, '') } })
          filters.push((r) => delen.some(({ k, op, w }) => {
            const v = r[k] ?? null
            if (op === 'is') return String(v) === w
            if (v === null) return false
            if (op === 'in') return w.slice(1, -1).split(',').includes(String(v))
            if (op === 'lt' || op === 'gt') return op === 'lt' ? String(v) < w : String(v) > w
            if (op !== 'eq') throw new Error(`or: ${op} kent deze databank niet`)
            return String(v) === w
          }))
          return q
        },
        like(k: string, v: string) { filters.push((r) => String(r[k] ?? '').startsWith(v.replace(/%$/, ''))); return q },
        gte(k: string, v: any) { filters.push((r) => (r[k] ?? null) !== null && r[k] >= v); return q },
        lte(k: string, v: any) { filters.push((r) => (r[k] ?? null) !== null && r[k] <= v); return q },
        order(kol: string, o?: { ascending?: boolean }) { volgorde.push({ kol, op: o?.ascending !== false }); return q },
        range(a: number, b: number) { bereik = [a, b]; return q },
        limit(n: number) { max = n; return q },
        single() { enkel = 'single'; return q },
        maybeSingle() { enkel = 'maybe'; return q },
        then(ok: (x: any) => any, nee?: (x: any) => any) { return voerUit().then(ok, nee) },
      }
      return q
    },
  }
  return db
}
