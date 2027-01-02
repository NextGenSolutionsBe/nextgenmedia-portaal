// Bij drukte geen dubbele vragen meer, en rol en tweede stap kort onthouden (7 dec 2026).
// Uitvoeren: npx tsx --test tests/drukmeter.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesMetReserve, Drukmeter, KorteCache } from '../lib/supabase/lezing-reserve'

const na = <T>(ms: number, w: T) => new Promise<T>((los) => setTimeout(() => los(w), ms))
const nooit = () => new Promise<never>(() => {})

test('drukmeter: pas druk vanaf drie slechte lezingen in het venster', () => {
  const m = new Drukmeter(20_000, 3)
  m.noteer(1000, 20, true)
  m.noteer(1100, 30, true)
  assert.equal(m.druk(1200), false, 'snelle lezingen tellen niet')
  m.noteer(2000, 2000, true)
  m.noteer(2100, 100, false)
  assert.equal(m.druk(2200), false)
  m.noteer(2300, 5000, false)
  assert.equal(m.druk(2400), true)
  assert.equal(m.druk(2300 + 20_000), false, 'na het venster is het weer rustig')
})

test('niet druk: de reserve werkt zoals vroeger', async () => {
  const m = new Drukmeter()
  let vragen = 0
  const l = await leesMetReserve(() => { vragen++; return vragen === 1 ? nooit() : na(5, { data: { role: 'admin' } }) }, { reserveNaMs: 30, maxMs: 1000, meter: m })
  assert.deepEqual(l, { ok: true, data: { role: 'admin' } })
  assert.equal(vragen, 2)
})

test('druk: één vraag, geen reserve, geen herhaling na een fout', async () => {
  const m = new Drukmeter(20_000, 3)
  const nu = Date.now()
  m.noteer(nu, 5000, false); m.noteer(nu, 5000, false); m.noteer(nu, 5000, false)
  let vragen = 0
  const traag = await leesMetReserve(() => { vragen++; return na(80, { data: { role: 'admin' } }) }, { reserveNaMs: 20, maxMs: 1000, meter: m })
  assert.deepEqual(traag, { ok: true, data: { role: 'admin' } })
  assert.equal(vragen, 1, 'geen tweede vraag naast een trage eerste')

  vragen = 0
  const fout = await leesMetReserve<string>(() => { vragen++; return na(5, { data: null, error: { message: 'pool' }, status: 504 }) }, { reserveNaMs: 1000, maxMs: 3000, meter: m })
  assert.deepEqual(fout, { ok: false })
  assert.equal(vragen, 1, 'een 5xx wordt bij drukte niet meteen opnieuw gevraagd')
})

test('zonder meter: precies zoals vroeger (de middleware geeft er altijd een mee)', async () => {
  let vragen = 0
  const l = await leesMetReserve<string>(() => { vragen++; return na(5, { data: null, error: {}, status: 503 }) }, { reserveNaMs: 1000, maxMs: 3000 })
  assert.deepEqual(l, { ok: false })
  assert.equal(vragen, 2)
})

test('de meter noteert wat de lezing deed', async () => {
  const m = new Drukmeter(20_000, 1)
  await leesMetReserve(() => na(5, { data: 1 }), { meter: m })
  assert.equal(m.druk(Date.now()), false)
  await leesMetReserve(() => nooit(), { reserveNaMs: 10, maxMs: 40, meter: m })
  assert.equal(m.druk(Date.now()), true)
})

test('korte cache: verloopt, en groeit nooit boven de grens', () => {
  const c = new KorteCache<string>(3)
  c.zet('a', 'A', 1000)
  assert.deepEqual(c.get('a', 500), { w: 'A' })
  assert.equal(c.get('a', 1000), null, 'op het einde weg')
  c.zet('a', 'A', 5000); c.zet('b', 'B', 5000); c.zet('c', 'C', 5000); c.zet('d', 'D', 5000)
  assert.equal(c.get('a', 1), null, 'de oudste ging eruit')
  assert.deepEqual(c.get('d', 1), { w: 'D' })
  c.vergeet('d')
  assert.equal(c.get('d', 1), null)
})

test('korte cache: null is een geldig antwoord (geen rij)', () => {
  const c = new KorteCache<{ role?: string } | null>()
  c.zet('x', null, 100)
  assert.deepEqual(c.get('x', 50), { w: null })
})
