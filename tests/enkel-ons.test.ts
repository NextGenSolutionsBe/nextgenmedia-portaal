// Contract van de klant of een andere partij: enkel wij tekenen in de app (3 dec 2026).
// Uitvoeren: npx tsx tests/enkel-ons.test.ts
import assert from 'node:assert/strict'
import { isEnkelOns, redenNietTegentekenen, wachtOpOnsEnkel, moetTegentekenen } from '../lib/contracten/tegenhandtekening'
import { waaromNietVervangen } from '../lib/contracten/pdf-vervangen'
import { tegentekenTaken } from '../lib/te-tekenen'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nEnkel wij tekenen\n')

const pdf = { pdf_path: 'klant/c.pdf' }

test('Gewoon contract: niets veranderd, de klant tekent eerst', () => {
  assert.equal(redenNietTegentekenen({ status: 'draft', ...pdf }), 'De klant moet het contract eerst ondertekenen.')
  assert.equal(redenNietTegentekenen({ status: 'sent', ...pdf }), 'De klant moet het contract eerst ondertekenen.')
  assert.equal(redenNietTegentekenen({ status: 'draft', enkel_ons: false, ...pdf }), 'De klant moet het contract eerst ondertekenen.')
  assert.equal(redenNietTegentekenen({ status: 'signed', ...pdf }), null)
  assert.equal(redenNietTegentekenen({ status: 'signed', tegengetekend_op: '2026-12-01', ...pdf }), 'Dit contract is al door ons ondertekend.')
})

test('Enkel wij: tekenen mag zonder dat de andere partij in de app tekende', () => {
  assert.equal(isEnkelOns({ enkel_ons: true }), true)
  assert.equal(isEnkelOns({ enkel_ons: null }), false)
  assert.equal(isEnkelOns({}), false)
  assert.equal(redenNietTegentekenen({ status: 'draft', enkel_ons: true, ...pdf }), null)
  assert.equal(redenNietTegentekenen({ status: 'signed', enkel_ons: true, ...pdf }), null, 'de andere partij tekende al: wij ook')
  assert.equal(redenNietTegentekenen({ status: 'draft', enkel_ons: true, tegengetekend_op: '2026-12-03' , ...pdf }), 'Dit contract is al door ons ondertekend.')
})

test('Enkel wij: niet als het contract niet doorging, een template is of geen pdf heeft', () => {
  assert.match(String(redenNietTegentekenen({ status: 'cancelled', enkel_ons: true, ...pdf })), /ging niet door/)
  assert.match(String(redenNietTegentekenen({ status: 'niet_geaccepteerd', enkel_ons: true, ...pdf })), /ging niet door/)
  assert.match(String(redenNietTegentekenen({ status: 'vervangen', enkel_ons: true, ...pdf })), /ging niet door/)
  assert.match(String(redenNietTegentekenen({ status: 'template', enkel_ons: true, ...pdf })), /template/)
  assert.match(String(redenNietTegentekenen({ status: 'draft', enkel_ons: true })), /geen PDF/)
})

test('Wacht op ons: enkel de open contracten waar enkel wij tekenen', () => {
  assert.equal(wachtOpOnsEnkel({ status: 'draft', enkel_ons: true, ...pdf }), true)
  assert.equal(wachtOpOnsEnkel({ status: 'draft', enkel_ons: true, tegengetekend_op: '2026-12-03', ...pdf }), false)
  assert.equal(wachtOpOnsEnkel({ status: 'cancelled', enkel_ons: true, ...pdf }), false)
  assert.equal(wachtOpOnsEnkel({ status: 'signed', ...pdf }), false, 'gewone contracten volgen de bestaande lijst')
  // De taak na het tekenen van de klant blijft enkel voor getekende contracten.
  assert.equal(moetTegentekenen({ status: 'draft', enkel_ons: true } as never), false)
})

test('PDF vervangen kan niet meer zodra wij tekenden', () => {
  assert.equal(waaromNietVervangen({ status: 'klaar_voor_verzenden', handtekeningen: 0 }), null)
  assert.equal(waaromNietVervangen({ status: 'klaar_voor_verzenden', handtekeningen: 0, tegengetekend: false }), null)
  assert.match(String(waaromNietVervangen({ status: 'klaar_voor_verzenden', handtekeningen: 0, tegengetekend: true })), /Wij tekenden/)
})

test('Command Center: "enkel wij tekenen" in de lijst, de rest zoals vroeger', () => {
  const taken = tegentekenTaken([
    { id: 'a', titel: 'Dienstverleningsovereenkomst', klant: 'Klant A', signed_at: null, verantwoordelijke: 'Bram', enkel_ons: true },
    { id: 'b', titel: 'Social media', klant: 'Klant B', signed_at: '2026-12-02T10:00:00Z', verantwoordelijke: 'Bram' },
  ], new Date('2026-12-03T10:00:00Z'))
  const bram = taken.find((t) => t.voor.includes('Bram'))
  assert.ok(bram)
  assert.equal(bram!.lijst?.length, 2)
  assert.equal(bram!.lijst?.find((c) => c.id === 'a')?.sub, 'enkel wij tekenen')
  assert.match(String(bram!.lijst?.find((c) => c.id === 'b')?.sub), /klant tekende/)
})

console.log(`\n${n} tests geslaagd\n`)
