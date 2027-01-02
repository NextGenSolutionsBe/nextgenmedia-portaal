import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesWerkuren, leesUitzonderingen, isTijdzone } from '../lib/sales/werkuren'

test('werkuren: geldige blokken blijven, lege of omgekeerde vallen stil weg', () => {
  const r = leesWerkuren([
    { weekday: 1, start_time: '09:00', end_time: '17:00' },
    { weekday: '2', start_time: '09:00:00', end_time: '12:00:00' },
    { weekday: 3, start_time: '', end_time: '17:00' },
    { weekday: 4, start_time: '17:00', end_time: '09:00' },
  ])
  assert.deepEqual(r, { ok: true, rijen: [{ weekday: 1, start_time: '09:00', end_time: '17:00' }, { weekday: 2, start_time: '09:00:00', end_time: '12:00:00' }] })
  assert.deepEqual(leesWerkuren([]), { ok: true, rijen: [] })
})

test('werkuren: een foute dag of een fout uur wordt geweigerd vóór er iets gewist wordt', () => {
  assert.equal(leesWerkuren([{ weekday: 9, start_time: '09:00', end_time: '17:00' }]).ok, false)
  assert.equal(leesWerkuren([{ weekday: 1.5, start_time: '09:00', end_time: '17:00' }]).ok, false)
  assert.equal(leesWerkuren([{ weekday: 1, start_time: '09:00', end_time: '25:00' }]).ok, false)
})

test('uitzonderingen: gesloten dag zonder uren, open dag met uren', () => {
  assert.deepEqual(leesUitzonderingen([
    { date: '2027-01-01', closed: true, start_time: 'xx', end_time: '' },
    { date: '2027-01-02', closed: false, start_time: '10:00', end_time: '', note: 'halve dag' },
    { date: '' },
  ]), { ok: true, rijen: [
    { date: '2027-01-01', closed: true, start_time: null, end_time: null, note: null },
    { date: '2027-01-02', closed: false, start_time: '10:00', end_time: null, note: 'halve dag' },
  ] })
})

test('uitzonderingen: dubbele dag, onbestaande dag of fout uur geeft een melding', () => {
  const dubbel = leesUitzonderingen([{ date: '2027-01-01' }, { date: '2027-01-01' }])
  assert.equal(dubbel.ok ? '' : dubbel.fout, '01/01/2027 staat er twee keer in.')
  assert.equal(leesUitzonderingen([{ date: '2027-02-30' }]).ok, false)
  assert.equal(leesUitzonderingen([{ date: '2027-01-01', closed: false, start_time: '9u' }]).ok, false)
})

test('tijdzone', () => {
  assert.equal(isTijdzone('Europe/Brussels'), true)
  assert.equal(isTijdzone('Europe/Nergens'), false)
})
