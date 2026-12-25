// Een nieuw contract aan een klant, kaart en deal hangen, en de paden van een offertepdf.
// Uitvoeren: npx tsx --test tests/contract-koppeling.test.ts
import './hulp-meetings-nep'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { idOf, redenAndereKlant } from '../lib/contracten/koppeling'
import { leesDocBron } from '../lib/clients/uit-document-server'

const A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002'
const kijk = (clientId: string | null, kaart: string | null | undefined, deal?: string | null | 'weg') =>
  redenAndereKlant({ clientId, kaart: kaart === undefined ? null : { client_id: kaart }, dealGevraagd: deal !== undefined, deal: deal === undefined || deal === 'weg' ? null : { client_id: deal } })

test('kaart en deal van dezelfde klant, of nog zonder klant: in orde', () => {
  assert.equal(kijk(A, undefined), null)
  assert.equal(kijk(null, undefined), null)
  assert.equal(kijk(A, A), null)
  assert.equal(kijk(B, null), null)
  assert.equal(kijk(A, undefined, A), null)
  assert.equal(kijk(B, undefined, null), null)
})

test('een kaart van een andere klant krijgt nooit dit contract', () => {
  assert.deepEqual(kijk(B, A), { error: 'Die kaart hoort bij een andere klant.', status: 422, code: 'pipeline' })
  assert.equal(kijk(null, A)?.status, 422)
})

test('een deal van een andere klant of die er niet meer is: geweigerd', () => {
  assert.equal(kijk(B, undefined, A)?.status, 422)
  assert.equal(kijk(null, undefined, A)?.status, 422)
  assert.equal(kijk(A, undefined, 'weg')?.status, 422)
})

test('enkel een echt id telt', () => {
  assert.equal(idOf(A), A)
  for (const v of [null, undefined, '', 'x', 5, `${A}/x`]) assert.equal(idOf(v), null)
})

test('de pdf van een offerte: enkel een gewoon pad in de eigen map', () => {
  const goed = `offertes/${A}/Offerte-website.pdf`
  assert.deepEqual(leesDocBron({ soort: 'offerte_upload', pad: goed }), { soort: 'offerte_upload', pad: goed })
  for (const naam of ['..%2f..%2fcontracts%2fx.pdf', '%2e%2e\\x.pdf', 'x#.pdf', 'x?y.pdf', '../x.pdf']) assert.equal(leesDocBron({ soort: 'offerte_upload', pad: `offertes/${A}/${naam}` }), null, naam)
})
