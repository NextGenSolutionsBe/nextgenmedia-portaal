// Tekens die Postgres weigert gaan uit wat we naar de databank sturen (25 dec 2026).
// Uitvoeren: npx tsx --test tests/schone-json.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { schoneJson } from '../lib/schone-json'
import { veiligeFetch } from '../lib/supabase/admin-client'

const NUL = String.fromCharCode(0), HALF = '\ud83d', rond = (x: unknown) => JSON.parse(schoneJson(JSON.stringify(x)))

test('nulteken en halve emoji verdwijnen, de rest blijft exact', () => {
  assert.deepEqual(rond({ onderwerp: `Factuur${NUL} december`, tekst: `Vers brood ${HALF}`, n: 1.5, leeg: null }), { onderwerp: 'Factuur december', tekst: 'Vers brood ', n: 1.5, leeg: null })
  assert.deepEqual(rond([{ a: `\udc00begin` }, { [`sleutel${NUL}`]: 'x' }]), [{ a: 'begin' }, { sleutel: 'x' }])
})
test('een hele emoji, accenten en getypte schuine strepen blijven staan', () => {
  const v = { a: 'Lekker 😀 brood', b: 'crème brûlée €', c: 'C:\\u0000\\ud83d', d: 'regel 1\nregel 2\t"x"', e: '\\\\u0000' }
  assert.deepEqual(rond(v), v)
  // Ook als er ergens anders in dezelfde tekst wél iets weg moet.
  assert.deepEqual(rond({ ...v, f: `x${NUL}` }), { ...v, f: 'x' })
})
test('zonder zulke tekens komt exact dezelfde tekst terug', () => {
  const s = JSON.stringify({ a: 'gewoon', b: [1, 2, 3] })
  assert.equal(schoneJson(s), s)
})
test('de service-role client stuurt enkel schone tekst, een bestand blijft onaangeroerd', async () => {
  const oud = globalThis.fetch, bodies: unknown[] = []
  globalThis.fetch = (async (_: unknown, i?: RequestInit) => { bodies.push(i?.body); return new Response('[]') }) as typeof fetch
  try {
    const bestand = new Uint8Array([0, 1, 2])
    await veiligeFetch('https://proef.supabase.test/rest/v1/mail_berichten', { method: 'POST', body: JSON.stringify([{ onderwerp: `a${NUL}b` }]) })
    await veiligeFetch('https://proef.supabase.test/storage/v1/object/contracts/x.pdf', { method: 'POST', body: bestand })
    await veiligeFetch('https://proef.supabase.test/rest/v1/clients?select=id')
  } finally { globalThis.fetch = oud }
  assert.equal(bodies[0], '[{"onderwerp":"ab"}]')
  assert.ok(bodies[1] instanceof Uint8Array)
  assert.equal(bodies[2], undefined)
})
