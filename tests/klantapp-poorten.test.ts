// Klantapp: welk pad een upload mag bevestigen en welke shoots de klant ziet
// (security review, 25 dec 2026). Uitvoeren: npx tsx --test tests/klantapp-poorten.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bouwPad, isUploadPad, typeVanBestand, ACCEPT } from '../lib/client-uploads'
import { klantZietShoot } from '../lib/shoots/klant'

const K = '00000000-0000-4000-8000-000000000001', ANDER = '00000000-0000-4000-8000-000000000002', U = 'a1b2c3d4-0000-4000-8000-0123456789ab'

test('elk pad dat bouwPad maakt mag, een andere vorm niet', () => {
  for (const ext of ACCEPT.split(',')) assert.equal(isUploadPad(bouwPad(K, typeVanBestand(`x${ext}`, '') ?? '', U), K), true, ext)
  assert.equal(isUploadPad(`${K}/${U}.bin`, K), true)
  // Een afgekapte naam of een omweg zou langs "bestaat dit pad al?" glippen.
  for (const p of [`${ANDER}/${U}.jpg`, `${K}/${U}`, `${K}/${U}.`, `${K}/${U.slice(0, 8)}.jpg`, `${K}//${U}.jpg`, `${K}/./${U}.jpg`, `${K}/map/${U}.jpg`, `${K}/${U}.jpg/`, `${K}/${U.toUpperCase()}.jpg`, null]) assert.equal(isUploadPad(p, K), false, String(p))
})

test('een concept ziet de klant pas als hij het plan kreeg', () => {
  assert.equal(klantZietShoot({ status: 'concept' }), false)
  assert.equal(klantZietShoot({ status: 'concept', laatst_verstuurd_op: '2026-12-01T10:00:00Z' }), true)
  for (const status of ['gepland', 'afgerond', 'geannuleerd', null, undefined]) assert.equal(klantZietShoot({ status }), true)
})
