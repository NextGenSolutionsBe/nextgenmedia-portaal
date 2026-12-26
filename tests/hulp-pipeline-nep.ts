// Een kleine nagebootste databank en sessie voor de tests van de Pipeline.
// Moet als EERSTE geïmporteerd worden: vervangt modules die enkel in Next werken.
import Module from 'node:module'

export type Rij = Record<string, unknown>
export type Db = Record<string, Rij[]>
const UUID = /^[0-9a-f-]{36}$/i
type Faal = (modus: string, tabel: string, waarden: Rij) => boolean

export const stand: { db: Db; ik: string; staffLeesbaar: boolean; faal: Faal } = { db: {}, ik: 'jonathan', staffLeesbaar: true, faal: () => false }

export function maakAdmin() {
  return {
    storage: { from: () => ({ createSignedUrl: async (pad: string) => ({ data: { signedUrl: `https://opslag.test/${pad}` }, error: null }) }) },
    from(tabel: string) {
      const filters: ((r: Rij) => boolean)[] = []
      let modus: 'select' | 'update' | 'delete' | 'insert' = 'select'
      let waarden: Rij = {}
      let van = 0, tot = Infinity
      const q = {
        select() { return q },
        // Zoals Postgres: een id met hoofdletters is hetzelfde id.
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v || (UUID.test(String(v)) && String(r[k]) === String(v).toLowerCase())); return q },
        neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return q },
        is(k: string, v: unknown) { filters.push((r) => (r[k] ?? null) === v); return q },
        in(k: string, vs: unknown[]) { filters.push((r) => vs.includes(r[k])); return q },
        not(k: string, op: string, v: unknown) {
          if (op === 'is') filters.push((r) => (r[k] ?? null) !== v)
          else { const vs = String(v).replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, '')); filters.push((r) => !vs.includes(String(r[k]))) }
          return q
        },
        like(k: string, p: string) { const [begin, ...rest] = p.split('%'); filters.push((r) => (rest.length ? String(r[k] ?? '').startsWith(begin) : String(r[k] ?? '') === p)); return q },
        ilike(k: string, p: string) { const s = p.replace(/%/g, '').toLowerCase(); filters.push((r) => String(r[k] ?? '').toLowerCase().includes(s)); return q },
        gte() { return q }, lte() { return q }, or() { return q }, order() { return q },
        limit(n: number) { tot = n - 1; return q },
        range(a: number, b: number) { van = a; tot = b; return q },
        update(v: Rij) { modus = 'update'; waarden = v; return q },
        delete() { modus = 'delete'; return q },
        insert(v: Rij) { modus = 'insert'; waarden = v; return q },
        async maybeSingle() { const r = await q.uitvoer(); return { ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data } },
        single() { return q.maybeSingle() },
        async uitvoer(): Promise<{ data: unknown; error: { message: string } | null; count?: number }> {
          if (stand.faal(modus, tabel, waarden)) return { data: null, error: { message: 'kapot' } }
          const rijen = stand.db[tabel] ?? (stand.db[tabel] = [])
          const pas = (r: Rij) => filters.every((f) => f(r))
          if (modus === 'insert') { const r = { id: `nieuw-${tabel}-${rijen.length + 1}`, ...waarden }; rijen.push(r); return { data: [{ ...r }], error: null } }
          if (modus === 'update') { const raak = rijen.filter(pas); for (const r of raak) Object.assign(r, waarden); return { data: raak.map((r) => ({ ...r })), error: null } }
          if (modus === 'delete') { stand.db[tabel] = rijen.filter((r) => !pas(r)); return { data: null, error: null } }
          const uit = rijen.filter(pas)
          return { data: uit.slice(van, tot + 1).map((r) => ({ ...r })), error: null, count: uit.length }
        },
        then(ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) { return q.uitvoer().then(ok, nok) },
      }
      return q
    },
  }
}

const rol = (id: string) => (id === 'baas' ? 'admin' : undefined)
const staffRij = (id: string) => stand.db.staff_members?.find((r) => r.auth_user_id === id) ?? null

const nep: Record<string, unknown> = {
  'server-only': {},
  '@vercel/functions': { waitUntil: () => {} },
  'next/cache': { revalidatePath: () => {} },
  'next/headers': { headers: () => new Headers(), cookies: () => ({ get: () => undefined }) },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: maakAdmin,
    requireStaff: async () => ({ id: stand.ik, email: null }),
    getUserRole: async (id: string) => rol(id),
    getStaffRow: async (id: string) => (stand.staffLeesbaar ? staffRij(id) : null),
  },
  '@/lib/instellingen/laden': {
    magIk: async () => ({ userId: stand.ik, isAdmin: rol(stand.ik) === 'admin', email: null, naam: 'Test' }),
    leesInstellingen: async () => ({ werking: { domeinen: { media: 'Bram', solutions: 'Marco' } } }),
    leesVoorkeurRij: async () => ({ verborgen: [], bedrijfFilter: null }),
  },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ naam: 'Test', role: rol(stand.ik) }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({ ip: null, userAgent: null }) },
}

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in nep) return nep[req]
  // In een route onthoudt React niets (geen dispatcher); in Node bestaat cache() niet.
  if (req === 'react') return { ...(origineel.call(this, req, parent, isMain) as object), cache: (f: unknown) => f }
  return origineel.call(this, req, parent, isMain)
}
