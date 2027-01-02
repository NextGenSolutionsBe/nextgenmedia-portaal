// Vast aan één bedrijf: welke rijen en meetings iemand ziet, en lezen voorbij de 1000 rijen (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/afscherming-regels.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rijVanVast, meetingVanVast } from '../lib/bedrijven/afscherming'
import { alleRijen, inBlokken, rijenBijIds } from '../lib/alle-rijen'

const S = 'nextgensolutions', M = 'nextgenmedia', IK = 'u1'
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')

test('zonder vast bedrijf mag alles', () => {
  assert.equal(rijVanVast(null, IK, { bedrijf: M }), true)
  assert.equal(meetingVanVast(null, { id: IK }, { bedrijf: M }), true)
})

test('vast aan Solutions: enkel wat zeker van Solutions is', () => {
  assert.equal(rijVanVast(S, IK, { bedrijf: S }), true)
  assert.equal(rijVanVast(S, IK, { bedrijf: M, created_by: IK }), false, 'van het andere bedrijf nooit, ook niet zelf gemaakt')
  assert.equal(rijVanVast(S, IK, { bedrijf: null, merk: M }), false)
  assert.equal(rijVanVast(S, IK, { bedrijf: null, merk: S }), true)
  assert.equal(rijVanVast(S, IK, { bedrijf: null }), false)
  assert.equal(rijVanVast(S, IK, { bedrijf: 'algemeen' }), false)
  assert.equal(rijVanVast(S, IK, { bedrijf: null, created_by: IK }), true)
  assert.equal(rijVanVast(S, IK, { bedrijf: 'algemeen', aangemaakt_door: IK }), true)
  assert.equal(rijVanVast(S, null, { bedrijf: null, created_by: null }), false, 'leeg is niet gelijk aan leeg')
})

test('een meeting ook als hij ze plande, organisator is of erbij staat', () => {
  const ik = { id: IK, email: adres('Jan').toUpperCase() }
  assert.equal(meetingVanVast(S, ik, { bedrijf: M }), false)
  assert.equal(meetingVanVast(S, ik, { bedrijf: null }), false)
  assert.equal(meetingVanVast(S, ik, { bedrijf: null, created_by: IK }), true)
  assert.equal(meetingVanVast(S, ik, { bedrijf: M, organisator_email: adres('jan') }), true)
  assert.equal(meetingVanVast(S, ik, { bedrijf: M, deelnemers: [{ naam: 'x' }, { email: `${adres('jan')} ` }] }), true)
  assert.equal(meetingVanVast(S, ik, { bedrijf: M, klant_ontvangers: [{ email: adres('jan') }] }), true)
  assert.equal(meetingVanVast(S, { id: IK, email: null }, { bedrijf: M, deelnemers: [{ email: '' }], organisator_email: null }), false, 'geen adres is geen match')
  assert.equal(meetingVanVast(S, ik, { bedrijf: M, deelnemers: 'kapot' }), false)
})

test('alleRijen leest door tot het einde en gooit bij een fout', async () => {
  const alles = Array.from({ length: 2345 }, (_, i) => ({ id: i }))
  const uit = await alleRijen<{ id: number }>(async (a, b) => ({ data: alles.slice(a, b + 1), error: null }))
  assert.equal(uit.length, 2345)
  assert.equal(uit[2344].id, 2344)
  await assert.rejects(alleRijen(async (a) => (a === 0 ? { data: alles.slice(0, 1000), error: null } : { data: null, error: { message: 'weg' } })), /weg/)
})

test('ids in blokken van 150, zonder dubbele of lege', async () => {
  assert.deepEqual(inBlokken([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  assert.deepEqual(inBlokken([], 2), [])
  const blokken: number[] = []
  const rijen = await rijenBijIds<{ id: string }>([...Array.from({ length: 310 }, (_, i) => `k${i}`), 'k1', null, undefined, ''], async (blok) => {
    blokken.push(blok.length)
    return { data: blok.map((id) => ({ id })), error: null }
  })
  assert.deepEqual(blokken.sort((a, b) => b - a), [150, 150, 10])
  assert.equal(rijen.length, 310)
  assert.deepEqual(await rijenBijIds([], async () => assert.fail('niets te vragen')), [])
})
