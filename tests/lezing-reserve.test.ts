// De lezingen van de middleware: reservepoging bij traagheid of een tijdelijke
// fout, en de browser die een 503 van de middleware stil opnieuw probeert.
// Uitvoeren: npx tsx --test tests/lezing-reserve.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesMetReserve, isTijdelijkeFout, type DbAntwoord } from '../lib/supabase/lezing-reserve'
import { isHerkansbaar, kanOpnieuw, HERKANS_HEADER, HERKANS_PAUZES_MS } from '../lib/snel-laden-regels'

const na = <T>(ms: number, waarde: T) => new Promise<T>((los) => setTimeout(() => los(waarde), ms))
const nooit = <T>() => new Promise<T>(() => {})

test('een gewoon antwoord: één vraag, meteen terug', async () => {
  let vragen = 0
  const l = await leesMetReserve(() => { vragen++; return na(5, { data: { role: 'admin' } }) }, { reserveNaMs: 100, maxMs: 500 })
  assert.deepEqual(l, { ok: true, data: { role: 'admin' } })
  assert.equal(vragen, 1)
})

test('geen rij is een geldig antwoord (geen tweede vraag)', async () => {
  let vragen = 0
  const l = await leesMetReserve(() => { vragen++; return na(5, { data: null }) }, { reserveNaMs: 100, maxMs: 500 })
  assert.deepEqual(l, { ok: true, data: null })
  assert.equal(vragen, 1)
})

test('blijft de eerste hangen, dan antwoordt de reserve', async () => {
  let vragen = 0
  const t0 = Date.now()
  const l = await leesMetReserve<{ role: string }>(() => {
    vragen++
    return vragen === 1 ? nooit() : na(5, { data: { role: 'admin' } })
  }, { reserveNaMs: 50, maxMs: 1000 })
  assert.deepEqual(l, { ok: true, data: { role: 'admin' } })
  assert.equal(vragen, 2)
  assert.ok(Date.now() - t0 < 500)
})

test('de eerste komt toch nog eerst terug: die telt, geen derde vraag', async () => {
  let vragen = 0
  const l = await leesMetReserve<string>(() => {
    vragen++
    return vragen === 1 ? na(80, { data: 'eerste' }) : na(400, { data: 'tweede' })
  }, { reserveNaMs: 30, maxMs: 1000 })
  assert.deepEqual(l, { ok: true, data: 'eerste' })
  assert.equal(vragen, 2)
})

test('geen verbinding (status 0): meteen een tweede vraag, niet wachten', async () => {
  let vragen = 0
  const t0 = Date.now()
  const l = await leesMetReserve<string>(() => {
    vragen++
    return vragen === 1
      ? na(5, { data: null, error: { message: 'TypeError: fetch failed' }, status: 0 })
      : na(5, { data: 'admin' })
  }, { reserveNaMs: 1000, maxMs: 3000 })
  assert.deepEqual(l, { ok: true, data: 'admin' })
  assert.ok(Date.now() - t0 < 500, 'wachtte niet op de reservetijd')
})

test('een 5xx van de databank wordt nooit "geen rij" (vroeger: Geen toegang)', async () => {
  const fout: DbAntwoord<string> = { data: null, error: { message: 'upstream' }, status: 503 }
  const l = await leesMetReserve<string>(() => na(5, fout), { reserveNaMs: 1000, maxMs: 3000 })
  assert.deepEqual(l, { ok: false })
})

test('een gewone fout (4xx) blijft "geen rij", zoals altijd', async () => {
  let vragen = 0
  const l = await leesMetReserve<string>(() => { vragen++; return na(5, { data: null, error: { code: 'PGRST116' }, status: 406 }) }, { reserveNaMs: 100, maxMs: 500 })
  assert.deepEqual(l, { ok: true, data: null })
  assert.equal(vragen, 1)
})

test('een vraag die gooit, telt als tijdelijke fout', async () => {
  let vragen = 0
  const l = await leesMetReserve<string>(() => {
    vragen++
    if (vragen === 1) throw new Error('stuk')
    return na(5, { data: 'ok' })
  }, { reserveNaMs: 1000, maxMs: 3000 })
  assert.deepEqual(l, { ok: true, data: 'ok' })
})

test('allebei stuk: niet ok (de middleware zegt dan eerlijk dat het even niet lukt)', async () => {
  let vragen = 0
  const l = await leesMetReserve<string>(() => { vragen++; return Promise.reject(new Error('weg')) }, { reserveNaMs: 1000, maxMs: 3000 })
  assert.deepEqual(l, { ok: false })
  assert.equal(vragen, 2, 'nooit meer dan twee vragen')
})

test('allebei hangen: na de maximale tijd niet ok', async () => {
  const t0 = Date.now()
  const l = await leesMetReserve<string>(() => nooit(), { reserveNaMs: 20, maxMs: 120 })
  assert.deepEqual(l, { ok: false })
  const duur = Date.now() - t0
  assert.ok(duur >= 110 && duur < 600, `duur ${duur}`)
})

test('tijdelijke fouten herkennen', () => {
  assert.equal(isTijdelijkeFout({ data: null }), false)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' }, status: 0 }), true)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' } }), true)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' }, status: 500 }), true)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' }, status: 544 }), true)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' }, status: 404 }), false)
  assert.equal(isTijdelijkeFout({ error: { message: 'x' }, status: 401 }), false)
})

test('browser: enkel een 503 van de middleware stil opnieuw proberen', () => {
  assert.equal(HERKANS_HEADER, 'x-ngm-herkansbaar')
  assert.equal(isHerkansbaar(503, '1'), true)
  assert.equal(isHerkansbaar(503, null), false, 'een 503 van een route zelf niet (die kan al iets gedaan hebben)')
  assert.equal(isHerkansbaar(500, '1'), false)
  assert.equal(isHerkansbaar(200, '1'), false)
  assert.equal(HERKANS_PAUZES_MS.length, 2)
})

test('browser: enkel opnieuw versturen wat nog eens kan', () => {
  assert.equal(kanOpnieuw('GET', undefined, false), true)
  assert.equal(kanOpnieuw('POST', JSON.stringify({ a: 1 }), false), true)
  assert.equal(kanOpnieuw('POST', new ReadableStream(), false), false)
  assert.equal(kanOpnieuw('POST', undefined, true), false)
  assert.equal(kanOpnieuw('GET', undefined, true), true)
})
