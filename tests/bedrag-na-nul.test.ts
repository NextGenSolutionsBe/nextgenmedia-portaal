// "0.125" is een achtste, geen 125: een punt scheidt enkel duizendtallen als er geen 0 voor staat.
// Uitvoeren: npx tsx --test tests/bedrag-na-nul.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesGetal } from '../lib/getal'
import { leesBedrag as offerteBedrag } from '../lib/offertes'
import { leesBedrag as tijdBedrag } from '../lib/uitvoering/tijd'
import { leesBedrag as fiscaalBedrag } from '../lib/fiscaal/model'
import { bedragVan } from '../lib/offerte-fiche'
import { leesPrijs } from '../lib/events'
import { leesEuro } from '../lib/contracten/waarde-voorstel'
import { getallenInTekst } from '../lib/offerte-inspreken'

test('getal na een 0', () => {
  assert.equal(leesGetal('0.125'), 0.125)
  assert.equal(leesGetal('-0.125'), -0.125)
  assert.equal(leesGetal('0.430'), 0.43)
  assert.equal(leesGetal('0,125'), 0.125)
})

test('een 0 voor een ander cijfer telt niet: zo typ je achter een ingevulde 0', () => {
  for (const [t, n] of [['01.250', 1250], ['012.500', 12_500], ['0100.000', 100_000], ['001.250', 1250], ['-01.250', -1250], ['€ 01.250', 1250], ['01.250,50', 1250.5], ['086,88', 86.88], ['05.5', 5.5]] as const) assert.equal(leesGetal(t), n, t)
  for (const [t, n] of [['0', 0], ['00', 0], ['0.125', 0.125], ['0,125', 0.125], ['00,5', 0.5], ['0.0', 0]] as const) assert.equal(leesGetal(t), n, t)
})

test('duizendtallen blijven zoals ze waren', () => {
  for (const [t, n] of [['1.250', 1250], ['12.500.000', 12_500_000], ['1.250,50', 1250.5], ['100.000', 100_000]] as const) {
    assert.equal(leesGetal(t), n)
    assert.equal(fiscaalBedrag(t), n)
    if (n <= 1_000_000) assert.equal(tijdBedrag(t), n)
    assert.equal(offerteBedrag(t), n)
    assert.equal(bedragVan(t), n)
    assert.equal(leesPrijs(t), n * 100)
    assert.equal(leesEuro(t), n)
    assert.ok(getallenInTekst(`voor ${t} euro`).has(n))
  }
})

test('bedragen na een 0: op de cent, of geweigerd zoals met een komma', () => {
  assert.equal(offerteBedrag('0.430'), 0.43)
  assert.equal(tijdBedrag('0.430'), 0.43)
  assert.equal(fiscaalBedrag('0.430'), fiscaalBedrag('0,430'))
  assert.equal(fiscaalBedrag('0.43'), 0.43)
  assert.equal(bedragVan('0.500'), 0.5)
  assert.equal(bedragVan('0.125'), bedragVan('0,125'))
  assert.equal(leesPrijs('0.500'), leesPrijs('0,500'))
  assert.equal(leesEuro('0.500'), 0.5)
  assert.ok(getallenInTekst('voor 0.500 euro').has(0.5))
})
