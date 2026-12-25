// Uitnodigingen uit de mail: een kapot agendabestand mag het lezen nooit tegenhouden, en één
// keer uit een reeks is niet de hele reeks (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/agenda-uitnodiging-robuust.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesIcs, reeksSleutel } from '../lib/agenda/ics'

const ics = (...regels: string[]) => ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:reeks-1', 'SUMMARY:Overleg', ...regels, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

test('een onzinnige duur geeft een meeting zonder einde, geen fout', () => {
  for (const d of ['P999999999D', 'P99999999999999999999999D', 'P3000000D', 'PT99999999999H']) {
    const [e] = leesIcs(ics('DTSTART:20270101T100000Z', `DURATION:${d}`))
    assert.equal(e.start_op, '2027-01-01T10:00:00.000Z', d)
    assert.equal(e.eind_op, null, d)
  }
  assert.equal(leesIcs(ics('DTSTART:20270101T100000Z', 'DURATION:PT1H'))[0].eind_op, '2027-01-01T11:00:00.000Z')
  assert.equal(leesIcs(ics('DTSTART:20270101T100000Z', 'DURATION:P2DT30M'))[0].eind_op, '2027-01-03T10:30:00.000Z')
})

test('één keer uit een reeks krijgt een eigen sleutel, behalve de keer die we al kennen', () => {
  const eerste = '2027-01-04T09:00:00.000Z', later = '2027-01-11T09:00:00.000Z'
  const [gewoon] = leesIcs(ics('DTSTART:20270104T090000Z'))
  assert.equal(gewoon.herhaling_van, null)
  assert.equal(reeksSleutel(gewoon, [eerste]), 'reeks-1')
  const [keer] = leesIcs(ics('RECURRENCE-ID;TZID=Romance Standard Time:20270111T100000', 'DTSTART:20270112T090000Z'))
  assert.equal(keer.uid, 'reeks-1')
  assert.equal(keer.herhaling_van, later)
  assert.equal(reeksSleutel(keer, [eerste]), `reeks-1#${later}`)
  assert.equal(reeksSleutel(keer, []), `reeks-1#${later}`)
  // De databank schrijft tijden anders (+00:00), het moment telt.
  assert.equal(reeksSleutel(keer, [null, '2027-01-11T09:00:00+00:00']), 'reeks-1')
})
