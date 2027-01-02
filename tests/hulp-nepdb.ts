// Kleine nagebootste databank voor tests van serverbestanden: genoeg van supabase-js om een
// vraag te filteren, te bewaren en een leesfout na te doen.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Rij = Record<string, any>

export class NepDb {
  tabellen: Record<string, Rij[]> = {}
  /** Tabellen waarvan het lezen een fout geeft. */
  stuk = new Set<string>()
  /** Unieke kolommen per tabel. */
  uniek: Record<string, string[]> = {}
  bestanden: Record<string, Uint8Array> = {}
  weggehaald: string[] = []
  private volgId = 1

  from = (t: string) => new Vraag(this, t)
  storage = {
    from: () => ({
      list: async (map: string) => ({ data: Object.keys(this.bestanden).filter((p) => p.startsWith(`${map}/`)).map((p) => ({ name: p.slice(map.length + 1), created_at: '2020-01-01T00:00:00Z' })), error: null }),
      remove: async (paden: string[]) => { this.weggehaald.push(...paden); return { data: null, error: null } },
      download: async (p: string) => (this.bestanden[p] ? { data: new Blob([this.bestanden[p] as BlobPart]), error: null } : { data: null, error: { message: 'niet gevonden' } }),
      createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}?token=${Math.random()}` }, error: null }),
    }),
  }
  rijen(t: string) { return (this.tabellen[t] ??= []) }
  id() { return `00000000-0000-4000-9000-${String(this.volgId++).padStart(12, '0')}` }
}

class Vraag implements PromiseLike<any> {
  private op = 'select'; private f: ((r: Rij) => boolean)[] = []; private p: any = null
  private een = false; private bereik: [number, number] | null = null; private tel = false
  constructor(private db: NepDb, private t: string) {}
  select(_k?: string, o?: { count?: string }) { if (o?.count) this.tel = true; return this }
  insert(p: any) { this.op = 'insert'; this.p = p; return this }
  upsert(p: any) { this.op = 'insert'; this.p = p; return this }
  update(p: any) { this.op = 'update'; this.p = p; return this }
  delete() { this.op = 'delete'; return this }
  eq(k: string, v: unknown) { this.f.push((r) => String(r[k]) === String(v)); return this }
  neq(k: string, v: unknown) { this.f.push((r) => r[k] !== v); return this }
  is(k: string, v: unknown) { this.f.push((r) => (r[k] ?? null) === v); return this }
  in(k: string, l: unknown[]) { this.f.push((r) => l.includes(r[k])); return this }
  lt() { return this }
  gte(k: string, v: unknown) { this.f.push((r) => String(r[k]) >= String(v)); return this }
  not(k: string) { this.f.push((r) => r[k] !== null && r[k] !== undefined); return this }
  or() { return this }
  ilike(k: string, v: string) { const re = new RegExp(`^${v.replace(/\\([\\%_])|([.*+?^${}()|[\]])|(_)|(%)/g, (_m, esc, sp, een, veel) => (esc ? `\\${esc}`.replace('\\_', '_').replace('\\%', '%') : sp ? `\\${sp}` : een ? '.' : veel ? '.*' : ''))}$`, 'i'); this.f.push((r) => re.test(String(r[k] ?? ''))); return this }
  order() { return this }
  limit() { return this }
  range(a: number, b: number) { this.bereik = [a, b]; return this }
  single() { this.een = true; return this }
  maybeSingle() { this.een = true; return this }
  private doe() {
    const alle = this.db.rijen(this.t)
    if (this.op === 'insert') {
      const r = { id: this.db.id(), created_at: new Date().toISOString(), ...this.p }
      if ((this.db.uniek[this.t] ?? []).some((k) => r[k] != null && alle.some((x) => x[k] === r[k]))) return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
      alle.push(r)
      return { data: this.een ? r : [r], error: null }
    }
    if (this.db.stuk.has(this.t)) return { data: null, error: { message: 'databank bezet' }, count: null }
    const raak = alle.filter((r) => this.f.every((g) => g(r)))
    if (this.op === 'update') for (const r of raak) Object.assign(r, Object.fromEntries(Object.entries(this.p).filter(([, v]) => v !== undefined)))
    if (this.op === 'delete') this.db.tabellen[this.t] = alle.filter((r) => !raak.includes(r))
    const [a, b] = this.bereik ?? [0, 999]
    const data = raak.slice(a, Math.min(b, a + 999) + 1).map((r) => ({ ...r }))
    return { data: this.een ? data[0] ?? null : data, error: null, count: this.tel ? raak.length : null }
  }
  then(ok: any, nok?: any): any { return Promise.resolve().then(() => this.doe()).then(ok, nok) }
}
