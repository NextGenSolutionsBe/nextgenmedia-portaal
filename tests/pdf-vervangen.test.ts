// PDF vervangen in hetzelfde contract (30 nov 2026).
//   npx tsx tests/pdf-vervangen.test.ts
import assert from 'node:assert/strict'
import { waaromNietVervangen, nieuwPdfPad, veldenPassen, vervangRegel, isVeldenKeuze } from '../lib/contracten/pdf-vervangen'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('mag zolang de klant niet tekende: klaar, verzonden, geopend, ingevuld, verlopen', () => {
  for (const status of ['klaar_voor_verzenden', 'verzonden', 'geopend', 'ingevuld', 'verlopen']) assert.equal(waaromNietVervangen({ status, handtekeningen: 0 }), null, status)
})

test('nooit na een handtekening, bij een template of een contract dat niet doorging', () => {
  assert.match(waaromNietVervangen({ status: 'getekend', handtekeningen: 0 })!, /tekende/)
  assert.match(waaromNietVervangen({ status: 'geopend', handtekeningen: 1 })!, /tekende/)
  assert.match(waaromNietVervangen({ status: 'template', handtekeningen: 0 })!, /template/i)
  for (const status of ['geannuleerd', 'niet_geaccepteerd', 'vervangen']) assert.match(waaromNietVervangen({ status, handtekeningen: 0 })!, /niet door/)
})

test('elke versie een eigen pad: de oude pdf blijft staan', () => {
  const a = nieuwPdfPad('c1', 'k1', new Date('2026-11-30T10:15:30.123Z'))
  const b = nieuwPdfPad('c1', 'k1', new Date('2026-11-30T10:15:31.000Z'))
  assert.equal(a, 'c1/k1-20261130T101530Z.pdf')
  assert.notEqual(a, b)
  assert.equal(nieuwPdfPad(null, 'k1', new Date('2026-11-30T10:15:30Z')), 'algemeen/k1-20261130T101530Z.pdf')
  assert.notEqual(a, 'c1/k1.pdf')
})

test('velden passen enkel als hun pagina er nog is', () => {
  assert.equal(veldenPassen([{ page_number: 1 }, { page_number: 3 }], [2, null], 3), true)
  assert.equal(veldenPassen([{ page_number: 4 }], [1], 3), false)
  assert.equal(veldenPassen([], [5], 3), false)
  assert.equal(veldenPassen([], [undefined, null], 1), true)
  assert.equal(veldenPassen([{ page_number: 1 }], [], 0), false)
})

test('regel in de tijdlijn', () => {
  assert.equal(vervangRegel('behouden', 4, false), 'PDF vervangen. 4 velden staan opnieuw op de lijnen van de nieuwe versie.')
  assert.equal(vervangRegel('behouden', 1, false), 'PDF vervangen. 1 veld staat opnieuw op de lijnen van de nieuwe versie.')
  assert.equal(vervangRegel('behouden', 0, false), 'PDF vervangen. De handtekeningen staan opnieuw op hun plek.')
  assert.match(vervangRegel('opnieuw', 0, false), /opnieuw gezocht/)
  assert.match(vervangRegel('behouden', 3, true), /pasten niet meer/)
  assert.ok(isVeldenKeuze('opnieuw') && isVeldenKeuze('behouden') && !isVeldenKeuze('iets'))
})

console.log(`\n${n} tests geslaagd`)
