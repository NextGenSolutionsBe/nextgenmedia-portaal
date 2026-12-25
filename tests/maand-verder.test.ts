// Een maand verder in een kalender: februari wordt nooit overgeslagen.
import test from 'node:test'
import assert from 'node:assert/strict'
import { maandSleutel, maandVerder } from '../lib/maand-verder'

const dag = (d: Date) => `${maandSleutel(d)}-${String(d.getDate()).padStart(2, '0')}`

test('vanaf 31 december: januari, februari, maart', () => {
  let d = new Date(2026, 11, 31)
  const gezien: string[] = []
  for (let i = 0; i < 4; i++) { d = maandVerder(d, 1); gezien.push(maandSleutel(d)) }
  assert.deepEqual(gezien, ['2027-01', '2027-02', '2027-03', '2027-04'])
})

test('terug vanaf 31 december en 31 mei', () => {
  assert.equal(maandSleutel(maandVerder(new Date(2026, 11, 31), -1)), '2026-11')
  assert.equal(maandSleutel(maandVerder(new Date(2027, 4, 31), 1)), '2027-06')
  assert.equal(maandSleutel(maandVerder(new Date(2027, 2, 31), -1)), '2027-02')
})

test('zelfde dag, of de laatste dag van een kortere maand; schrikkeljaar', () => {
  assert.equal(dag(maandVerder(new Date(2027, 0, 15), 1)), '2027-02-15')
  assert.equal(dag(maandVerder(new Date(2027, 0, 31), 1)), '2027-02-28')
  assert.equal(dag(maandVerder(new Date(2028, 0, 31), 1)), '2028-02-29')
  assert.equal(dag(maandVerder(new Date(2026, 10, 30), 3)), '2027-02-28')
})

test('elke dag van het jaar: precies één maand verder, nooit meer', () => {
  for (let i = 0; i < 800; i++) {
    const d = new Date(2026, 0, 1 + i, 9, 30)
    for (const n of [-13, -1, 1, 2, 12]) {
      const u = maandVerder(d, n)
      assert.equal(u.getFullYear() * 12 + u.getMonth(), d.getFullYear() * 12 + d.getMonth() + n)
      assert.equal(u.getHours(), 9)
    }
  }
})
