/**
 * Op een wettelijke feestdag kan een klant geen meeting boeken en een prospect geen afspraak aanvragen.
 * Draaien: npx tsx --test tests/feestdagen.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { feestdagen, isFeestdag } from '../lib/feestdagen'
import { kandidaatSlots } from '../lib/meetings/klantboeking'
import { aanvraagKandidaten } from '../lib/bellijsten/mail'

const NU = new Date('2026-12-27T09:00:00Z')
const dagen = (slots: string[]) => [...new Set(slots.map((s) => s.slice(0, 10)))]

test('de tien wettelijke feestdagen, ook de beweeglijke', () => {
  assert.deepEqual([...feestdagen(2027)].sort(), ['2027-01-01', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-17', '2027-07-21', '2027-08-15', '2027-11-01', '2027-11-11', '2027-12-25'])
  assert.deepEqual(['2027-01-01', '2027-01-02', '2028-04-17'].map(isFeestdag), [true, false, true])
})

test('een klant boekt niet op 1 januari, de dagen ernaast wel', () => {
  const d = dagen(kandidaatSlots(NU))
  assert.equal(d.includes('2027-01-01'), false)
  for (const x of ['2026-12-31', '2027-01-04']) assert.equal(d.includes(x), true, x)
})

test('een prospect vraagt niet op 1 januari', () => {
  const d = dagen(aanvraagKandidaten(NU))
  assert.equal(d.includes('2027-01-01'), false)
  for (const x of ['2026-12-28', '2026-12-31', '2027-01-04']) assert.equal(d.includes(x), true, x)
})
