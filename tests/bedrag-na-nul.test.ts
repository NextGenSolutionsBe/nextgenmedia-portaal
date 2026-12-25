// "0.125" is een achtste, geen 125: een punt scheidt enkel duizendtallen als er geen 0 voor staat.
// Uitvoeren: npx tsx --test tests/bedrag-na-nul.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesGetal } from '../lib/getal'
import { leesBedrag as offerteBedrag } from '../lib/offertes'
import { leesBedrag as tijdBedrag } from '../lib/uitvoering/tijd'
import { leesBedrag as fiscaalBedrag } from '../lib/fiscaal/model'

test('getal na een 0', () => {
  assert.equal(leesGetal('0.125'), 0.125)
  assert.equal(leesGetal('-0.125'), -0.125)
  assert.equal(leesGetal('0.430'), 0.43)
  assert.equal(leesGetal('0,125'), 0.125)
})

test('duizendtallen blijven zoals ze waren', () => {
  for (const [t, n] of [['1.250', 1250], ['12.500.000', 12_500_000], ['1.250,50', 1250.5], ['100.000', 100_000]] as const) {
    assert.equal(leesGetal(t), n)
    assert.equal(fiscaalBedrag(t), n)
    if (n <= 1_000_000) assert.equal(tijdBedrag(t), n)
    assert.equal(offerteBedrag(t), n)
  }
})

test('bedragen na een 0: op de cent, of geweigerd zoals met een komma', () => {
  assert.equal(offerteBedrag('0.430'), 0.43)
  assert.equal(tijdBedrag('0.430'), 0.43)
  assert.equal(fiscaalBedrag('0.430'), fiscaalBedrag('0,430'))
  assert.equal(fiscaalBedrag('0.43'), 0.43)
})
