/**
 * Een venster stuurt enkel wat je zelf veranderde: wat een collega intussen aanpaste, blijft staan.
 * Draaien: npx tsx --test tests/enkel-gewijzigd.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { enkelGewijzigd } from '../lib/enkel-gewijzigd'

test('enkel de velden die anders zijn dan bij het openen', () => {
  const begin = { naam: 'Bakkerij', notitie: null as string | null, bedrag: 5000, diensten: ['social'], adres: { straat: 'Kerkstraat 1' } }
  assert.deepEqual(enkelGewijzigd({ ...begin }, begin), {})
  assert.deepEqual(enkelGewijzigd({ ...begin, notitie: 'Belt vrijdag' }, begin), { notitie: 'Belt vrijdag' })
  assert.deepEqual(enkelGewijzigd({ ...begin, diensten: ['social', 'website'], adres: { straat: 'Kerkstraat 2' } }, begin), { diensten: ['social', 'website'], adres: { straat: 'Kerkstraat 2' } })
})

test('leegmaken is een wijziging, nooit ingevuld is er geen', () => {
  const begin: { notitie: string | null; telefoon?: string | null; bedrag: number | null } = { notitie: 'Oud', bedrag: 0 }
  assert.deepEqual(enkelGewijzigd({ notitie: null, telefoon: null, bedrag: 0 }, begin), { notitie: null })
  assert.deepEqual(enkelGewijzigd({ notitie: 'Oud', bedrag: null }, begin), { bedrag: null }) // nul is niet hetzelfde als leeg
})
