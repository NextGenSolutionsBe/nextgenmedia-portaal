/**
 * De klanten in een keuzelijst: een hapering is nooit "geen klanten".
 * Draaien: npx tsx --test tests/klanten-lijst.test.ts
 */
import { meldingen } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { haalKlanten } from '../lib/klanten-lijst'

/** Antwoorden na elkaar; een Error = geen verbinding. */
const antwoorden = (...lijst: (Response | Error)[]) => {
  let n = 0
  globalThis.fetch = (async () => { const a = lijst[Math.min(n++, lijst.length - 1)]; if (a instanceof Error) throw a; return a.clone() }) as typeof fetch
  return () => n
}
const goed = () => Response.json({ clients: [{ id: 'k', company_name: 'Bakkerij' }] })
const stuk = () => Response.json({ error: 'De databank reageert even niet.' }, { status: 503 })

test('hapert het, dan probeert de lijst zelf opnieuw', { concurrency: true }, async () => {
  meldingen.length = 0
  const aantal = antwoorden(stuk(), new Error('geen verbinding'), goed())
  assert.deepEqual((await haalKlanten()).map((k) => k.id), ['k'])
  assert.equal(aantal(), 3)
  assert.deepEqual(meldingen, [])
})

test('lukt het echt niet, dan staat dat er', async () => {
  meldingen.length = 0
  antwoorden(stuk())
  assert.deepEqual(await haalKlanten(), [])
  assert.match(meldingen.join(), /De klanten konden niet geladen worden/)
})

test('geen toegang is geen storing: niet opnieuw vragen, geen melding', async () => {
  meldingen.length = 0
  const aantal = antwoorden(Response.json({ error: 'Geen toegang' }, { status: 403 }))
  assert.deepEqual(await haalKlanten(), [])
  assert.equal(aantal(), 1)
  assert.deepEqual(meldingen, [])
})
