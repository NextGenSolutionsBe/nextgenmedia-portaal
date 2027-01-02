// Instellingen aanpassen terwijl de databank hapert: nooit bewaren op basis van een lege lezing,
// want dan is alles weg wat iemand eerder koos (25 dec 2026).
// Uitvoeren: npx tsx --test tests/app-instelling.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

let waarden: Record<string, unknown> = {}, leesFout = false, geschreven: string[] = []
const db: any = {
  from: () => {
    let sleutel = ''
    const q: any = {
      select: () => q, eq: (_k: string, v: string) => { sleutel = v; return q },
      in: () => Promise.resolve(leesFout ? { data: null, error: { message: 'even niet' } } : { data: Object.entries(waarden).map(([key, value]) => ({ key, value })), error: null }),
      maybeSingle: async () => (leesFout ? { data: null, error: { message: 'even niet' } } : { data: sleutel in waarden ? { value: waarden[sleutel] } : null, error: null }),
      upsert: async (r: { key: string; value: unknown }) => { waarden[r.key] = r.value; geschreven.push(r.key); return { error: null } },
    }
    return q
  },
}
const wie = { userId: 'u', id: 'u', email: 'u@voorbeeld.test', isAdmin: true, rol: 'hoofdbeheerder', modules: null }
const NEP: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => wie, requireStaff: async () => wie, getSessionUser: async () => wie, getUserRole: async () => 'admin', getStaffRow: async () => null },
  '@/lib/facturatie/afscherming-server': { magItemZien: async () => true },
  '@/lib/instellingen/api': { eisBeheer: async () => ({ ok: true, persoon: wie }) },
  '@/lib/instellingen/edge': { vergeetInstellingenCache: () => {} },
  '@/lib/audit': { logAudit: async () => null, requestMeta: () => ({}) },
}
const M = Module as unknown as { _load: (r: string, p: unknown, m: boolean) => unknown }
const echt = M._load
M._load = function (r: string, p: unknown, m: boolean) {
  if (r in NEP) return NEP[r]
  return r === 'react' ? { ...(echt.call(this, r, p, m) as object), cache: (f: unknown) => f } : echt.call(this, r, p, m)
}
const { leesOmTeWijzigen } = require('../lib/app-instelling') as typeof import('../lib/app-instelling')
const verzoek = (body: unknown, method = 'POST') => new (require('next/server').NextRequest)('https://app.test/x', { method, body: JSON.stringify(body) })

beforeEach(() => { waarden = {}; leesFout = false; geschreven = [] })

test('lezen om te wijzigen: niets bewaard is null, een storing is een fout', async () => {
  assert.equal(await leesOmTeWijzigen(db, 'x'), null)
  waarden.x = { a: 1 }
  assert.deepEqual(await leesOmTeWijzigen(db, 'x'), { a: 1 })
  leesFout = true
  await assert.rejects(leesOmTeWijzigen(db, 'x'), /even niet/)
})

test('btw-regime en Clearfacts-adres: het ene wist het andere nooit, ook niet bij een storing', async () => {
  const A = require('../lib/aankoopfacturen/server') as typeof import('../lib/aankoopfacturen/server')
  await A.zetRegime(db, 'bv', 'normaal', null)
  await A.zetClearfacts(db, 'bv', { adres: 'aankoop-1@kantoor.clearfacts.be' }, null)
  const vol = structuredClone(waarden)
  assert.equal(Object.keys(Object.values(vol)[0] as object).sort().join(), 'clearfacts,regimes')
  leesFout = true; geschreven = []
  await assert.rejects(A.zetRegime(db, 'bv', 'normaal', null))
  await assert.rejects(A.zetClearfacts(db, 'bv', { aan: false }, null))
  assert.deepEqual([waarden, geschreven], [vol, []])
})

test('"Geen dubbel": de eerdere keuzes blijven staan als de lijst niet gelezen kon worden', async () => {
  const route = require('../app/api/admin/invoices/dubbels/route') as typeof import('../app/api/admin/invoices/dubbels/route')
  const paar = (a: string, b: string) => [`inv:${a.repeat(8)}-1111-4111-8111-111111111111`, `inv:${b.repeat(8)}-1111-4111-8111-111111111111`].sort().join('|')
  assert.equal((await route.POST(verzoek({ paar: paar('1', '2') }))).status, 200)
  const vol = structuredClone(waarden)
  leesFout = true
  assert.equal((await route.POST(verzoek({ paar: paar('3', '4') }))).status, 400)
  assert.deepEqual(waarden, vol)
  leesFout = false
  assert.equal((await route.POST(verzoek({ paar: paar('3', '4') }))).status, 200)
  assert.equal((waarden.factuur_geen_dubbel as { paren: unknown[] }).paren.length, 2)
})

test('instellingen: na een leesfout toont en bewaart het scherm geen beginwaarden', async () => {
  const route = require('../app/api/admin/instellingen/route') as typeof import('../app/api/admin/instellingen/route')
  waarden.documenten = { logo_path: 'logos/eigen.png' }
  leesFout = true
  assert.equal((await route.GET()).status, 503)
  assert.equal((await route.PUT(verzoek({ sleutel: 'documenten', waarde: {} }, 'PUT'))).status, 503)
  assert.deepEqual([waarden.documenten, geschreven], [{ logo_path: 'logos/eigen.png' }, []])
})
