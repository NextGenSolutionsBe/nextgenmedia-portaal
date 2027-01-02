/**
 * Teller van Peppol-verzendingen per maand (Recommand: 25 per maand).
 * Draaien: npx tsx tests/peppol-teller.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maandBrussel, peppolTeller, PEPPOL_MAAND_MAX } from '../lib/facturen/peppol-teller'

test('maand in Belgische tijd: 31 dec 23:30 UTC is al januari', () => {
  assert.equal(maandBrussel('2026-12-31T23:30:00Z'), '2027-01')
  assert.equal(maandBrussel('2026-12-31T22:30:00Z'), '2026-12')
  assert.equal(maandBrussel(null), null)
  assert.equal(maandBrussel('geen datum'), null)
})

test('telt verstuurd in de maand van vertrek, bezig telt mee, mislukt niet', () => {
  const t = peppolTeller([
    { status: 'verstuurd', verstuurd_op: '2026-12-20T10:00:00Z', created_at: '2026-12-20T10:00:00Z' },
    { status: 'verstuurd', verstuurd_op: '2026-12-21T09:00:00Z', created_at: '2026-12-21T09:00:00Z' },
    { status: 'verstuurd', verstuurd_op: '2026-11-30T10:00:00Z', created_at: '2026-11-30T10:00:00Z' },
    { status: 'bezig', verstuurd_op: null, created_at: '2026-12-21T12:00:00Z' },
    { status: 'mislukt', verstuurd_op: null, created_at: '2026-12-21T12:00:00Z' },
  ], '2026-12')
  assert.equal(PEPPOL_MAAND_MAX, 25)
  assert.deepEqual(t, { maand: '2026-12', aantal: 3, bezig: 1, max: 25, over: 22, vol: false, bijna: false })
})

test('bijna vol vanaf 20, vol op 25, nooit een negatief aantal over', () => {
  const rij = { status: 'verstuurd', verstuurd_op: '2027-01-10T10:00:00Z', created_at: '2027-01-10T10:00:00Z' }
  assert.equal(peppolTeller(Array(19).fill(rij), '2027-01').bijna, false)
  assert.equal(peppolTeller(Array(20).fill(rij), '2027-01').bijna, true)
  const vol = peppolTeller(Array(26).fill(rij), '2027-01')
  assert.equal(vol.vol, true); assert.equal(vol.bijna, false); assert.equal(vol.over, 0)
})
