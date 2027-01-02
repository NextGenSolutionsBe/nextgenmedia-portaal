// Voor tests van de factuurroutes: een collega met alle rechten, en de databank van de test.
// Na './hulp-nepdatabank' importeren: die vervangt de algemene server-only modules.
/* eslint-disable @typescript-eslint/no-explicit-any */
import Module from 'module'
import type { nepDatabank, Rij } from './hulp-nepdatabank'

export type Db = ReturnType<typeof nepDatabank>
const wie = { id: 'u', userId: 'u', email: ['jan', 'voorbeeld.test'].join('@') }
let bank: Db

const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank, requireStaff: async () => wie },
  '@/lib/instellingen/laden': { magIk: async () => wie, leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 } }) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKlantZien: async () => true, magKlantKoppelen: async () => true, vastVoor: async () => null, klantenVoor: async () => new Set() },
  '@/lib/facturatie/factuur-taken-server': { metFactuurTaken: (f: unknown) => f },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({}) },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain) }

/** Een route onder /api/admin/invoices aanroepen met deze databank. */
export async function roep(db: Db, pad: string, methode: 'GET' | 'POST' | 'PATCH' | 'DELETE', o: { id?: string; qs?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  bank = db
  const { NextRequest } = await import('next/server')
  const route = await import(`../app/api/admin/invoices${pad}/route`)
  const r: Response = await route[methode](new NextRequest(`http://app.test/x${o.qs ?? ''}`, { method: methode, ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }) }), { params: Promise.resolve({ id: o.id }) })
  return { status: r.status, body: await r.json() }
}

/** Zoals de echte databank: enkel de gevraagde kolommen komen terug (een vergeten kolom is leeg), en filters op een bereik. */
export function metKolommen(db: Db): Db {
  const from = db.from.bind(db)
  db.from = (tabel: string) => {
    const q = from(tabel), { select, then } = q
    let kolommen = '*'
    const enkel = (r: Rij) => (kolommen === '*' || kolommen.includes('(') ? r : Object.fromEntries(kolommen.split(',').map((k) => [k.trim(), r[k.trim()] ?? null])))
    const waarden = (k: string, past: (v: any) => boolean) => q.in(k, (db.tabellen[tabel] ?? []).map((r) => r[k]).filter((v) => v !== null && v !== undefined && past(v)))
    q.select = (k?: string, o?: { count?: string }) => { kolommen = k ?? '*'; return select(k, o) }
    q.gte = (k: string, v: any) => waarden(k, (x) => x >= v)
    q.lte = (k: string, v: any) => waarden(k, (x) => x <= v)
    q.gt = (k: string, v: any) => waarden(k, (x) => x > v)
    q.then = (ok: any, nee: any) => then((r: any) => ({ ...r, data: Array.isArray(r.data) ? r.data.map(enkel) : r.data && enkel(r.data) })).then(ok, nee)
    return q
  }
  return db
}
