// Een contract komt vanzelf enkel op een lopende kaart van hetzelfde bedrijf (7 dec 2026).
// Uitvoeren: npx tsx --test tests/contract-kaart-bedrijf.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kaartPastBijContract } from '../lib/opdrachten-kanban'

const media = { bedrijf: 'nextgenmedia' }
const solutions = { bedrijf: 'nextgensolutions' }

test('Media-contract niet op een Solutions-kaart', () => {
  assert.equal(kaartPastBijContract({ merk: 'nextgensolutions', bedrijf: 'nextgensolutions', diensten: ['ngs'] }, media), false)
  assert.equal(kaartPastBijContract({ diensten: ['ngs'] }, media), false, 'ook enkel op de dienst')
})

test('Solutions-contract niet op een Media-kaart', () => {
  assert.equal(kaartPastBijContract({ merk: 'nextgenmedia', diensten: ['social_media'] }, solutions), false)
  assert.equal(kaartPastBijContract({ merk: 'nextgenmedia' }, { bedrijf: null, ngs_deal_id: 'deal-1' }), false, 'een deal = Solutions')
})

test('zelfde bedrijf mag', () => {
  assert.equal(kaartPastBijContract({ merk: 'nextgenmedia', diensten: [] }, media), true)
  assert.equal(kaartPastBijContract({ bedrijf: 'nextgensolutions' }, solutions), true)
  assert.equal(kaartPastBijContract({ diensten: ['social_media', 'advertising'] }, media), true)
})

test('onbekend bedrijf blokkeert niets', () => {
  assert.equal(kaartPastBijContract({ merk: 'nextgensolutions' }, { bedrijf: null }), true, 'contract zonder bedrijf')
  assert.equal(kaartPastBijContract({ merk: 'nextgenmedia' }, { bedrijf: 'algemeen' }), true, 'contract van Algemeen')
  assert.equal(kaartPastBijContract({ merk: null, bedrijf: null, diensten: [] }, media), true, 'kaart zonder bedrijf of dienst')
  assert.equal(kaartPastBijContract({ merk: null, bedrijf: null, diensten: null }, solutions), true)
})
