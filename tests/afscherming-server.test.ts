// De controles per record voor wie aan één bedrijf vastzit: hoofdletters in een id helpen niet, en een
// databank die niet antwoordt is nooit "geen beperking" (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/afscherming-server.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

const SOL = '11111111-aaaa-4aaa-8aaa-111111111111', MED = '22222222-bbbb-4bbb-8bbb-222222222222', NIEUW = '33333333-cccc-4ccc-8ccc-333333333333', IK = 'gebruiker-1'
type Rij = Record<string, unknown>
let db: Record<string, Rij[]> = {}, stuk = new Set<string>(), gelezen: string[] = [], koppen: Record<string, string> = {}, staffRij: Rij | null = null, rol: string | undefined

function vraag(tabel: string) {
  gelezen.push(tabel)
  const filters: ((r: Rij) => boolean)[] = []
  let van = 0, tot = 999
  const uit = () => stuk.has(tabel) ? { data: null, error: { message: 'even niet' } } : { data: (db[tabel] ?? []).filter((r) => filters.every((f) => f(r))).slice(van, tot + 1), error: null }
  const q = {
    select: () => q, order: () => q, not: () => q,
    eq: (k: string, v: unknown) => { filters.push((r) => String(r[k]).toLowerCase() === String(v).toLowerCase()); return q },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
    range: (a: number, b: number) => { van = a; tot = b; return q },
    maybeSingle: async () => { const r = uit(); return { data: r.data?.[0] ?? null, error: r.error } },
    then: (ok: (x: unknown) => unknown, fout?: (e: unknown) => unknown) => Promise.resolve(uit()).then(ok, fout),
  }
  return q
}
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  const n = String(naam)
  if (n === 'server-only') return {}
  if (n === 'react') return { ...(laad.call(this, naam, ...rest) as object), cache: (f: unknown) => f }
  if (n === 'next/headers') return { headers: () => ({ get: (k: string) => koppen[k] ?? null }), cookies: () => ({ get: () => undefined }) }
  if (/supabase\/server$/.test(n)) return { createAdminSupabaseClient: () => ({ from: vraag }), getStaffRow: async () => staffRij, getUserRole: async () => rol }
  return laad.call(this, naam, ...rest)
}
const S = () => import('../lib/bedrijven/afscherming-server')

beforeEach(() => {
  stuk = new Set(); gelezen = []; koppen = {}; rol = undefined; staffRij = { active: true, bedrijven: ['nextgensolutions'] }
  db = {
    opdrachten: [{ id: '1', client_id: SOL, bedrijf: 'nextgensolutions', merk: 'nextgensolutions', diensten: [] }, { id: '2', client_id: MED, bedrijf: 'nextgenmedia', merk: 'nextgenmedia', diensten: [] }],
    clients: [{ id: SOL, ngs_diensten: null, created_by: null }, { id: MED, ngs_diensten: null, created_by: IK }, { id: NIEUW, ngs_diensten: null, created_by: IK }],
    staff_members: [{ auth_user_id: IK, bedrijven: ['nextgensolutions'] }],
  }
})

test('een klant van het andere bedrijf blijft dicht, ook met het id in hoofdletters of tussen accolades', async () => {
  const { magKlantZien, magKlantKoppelen } = await S()
  for (const id of [MED, MED.toUpperCase(), `{${MED}}`, MED.replace(/-/g, '')]) {
    assert.equal(await magKlantZien(IK, id), false, id); assert.equal(await magKlantKoppelen(IK, id), false, id)
  }
  for (const id of [SOL, SOL.toUpperCase(), NIEUW]) { assert.equal(await magKlantZien(IK, id), true, id); assert.equal(await magKlantKoppelen(IK, id), true, id) }
  assert.equal(await magKlantKoppelen(IK, null), true, 'zonder klant valt er niets te controleren')
})

test('de middleware gaf het vaste bedrijf mee: geen enkele extra lezing', async () => {
  const { vastVoor } = await S()
  koppen = { 'x-ngm-vast': `${IK}:nextgenmedia` }; staffRij = null
  assert.equal(await vastVoor(IK), 'nextgenmedia')
  koppen = { 'x-ngm-vast': `${IK}:geen` }; assert.equal(await vastVoor(IK), null)
  assert.deepEqual(gelezen, [])
  koppen = { 'x-ngm-vast': 'iemand-anders:geen' }; staffRij = { active: true, bedrijven: ['nextgensolutions'] }
  assert.equal(await vastVoor(IK), 'nextgensolutions', 'een header van iemand anders telt niet')
})

test('de medewerkersrij niet kunnen lezen is een fout, geen vrije toegang', async () => {
  const { vastVoor, magKaartZien, magKlantZien } = await S()
  staffRij = null
  assert.equal(await vastVoor(IK), 'nextgensolutions', 'de tweede lezing lukte')
  stuk.add('staff_members')
  await assert.rejects(vastVoor(IK)); await assert.rejects(magKaartZien(IK, '1')); await assert.rejects(magKlantZien(IK, SOL))
  rol = 'admin'; assert.equal(await vastVoor(IK), null, 'een zaakvoerder heeft geen medewerkersrij nodig')
})

test('een kaart die niet gelezen kan worden, toont of wijzigt hij niet', async () => {
  const { magKaartZien } = await S()
  assert.equal(await magKaartZien(IK, '1'), true); assert.equal(await magKaartZien(IK, '2'), false); assert.equal(await magKaartZien(IK, 'bestaat-niet'), true)
  stuk.add('opdrachten'); assert.equal(await magKaartZien(IK, '1'), false)
})
