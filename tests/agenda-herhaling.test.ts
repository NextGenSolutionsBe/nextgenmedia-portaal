// Terugkerende taken (30 nov 2026). De databank doet het echte werk (trigger
// ag_items_herhaal); deze regels tonen hetzelfde in het scherm.
//   npx tsx tests/agenda-herhaling.test.ts
import assert from 'node:assert/strict'
import { plusStap, volgendeKeer, isHerhaling, herhalingLabel, HERHALINGEN } from '../lib/agenda/herhaling'
import { controleerItem } from '../lib/agenda/model'
import { SHOOT_STATUSSEN, shootStatusSleutel, shootStatusUit, shootBeslist } from '../lib/contentplanning/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('stappen: dag, week, maand (einde van de maand), jaar (schrikkeljaar)', () => {
  assert.equal(plusStap('2026-12-07', 'dag', 1), '2026-12-08')
  assert.equal(plusStap('2026-12-07', 'week', 1), '2026-12-14')
  assert.equal(plusStap('2026-12-28', 'week', 1), '2027-01-04')
  assert.equal(plusStap('2027-01-31', 'maand', 1), '2027-02-28')
  assert.equal(plusStap('2027-01-31', 'maand', 2), '2027-03-31')
  assert.equal(plusStap('2028-02-29', 'jaar', 1), '2029-02-28')
  assert.equal(plusStap('2026-12-07', 'jaar', 1), '2027-12-07')
})

test('Innerstance: maandag 7 december, wekelijks, afgevinkt op die maandag = maandag 14 december', () => {
  assert.equal(volgendeKeer('2026-12-07', 'week', '2026-12-07'), '2026-12-14')
  // Vooraf afgevinkt (bv. op vrijdag): nog altijd de maandag erna.
  assert.equal(volgendeKeer('2026-12-07', 'week', '2026-12-04'), '2026-12-14')
})

test('te laat afgevinkt: nooit in het verleden, wel op dezelfde weekdag', () => {
  assert.equal(volgendeKeer('2026-12-07', 'week', '2026-12-16'), '2026-12-21')
  assert.equal(volgendeKeer('2026-12-07', 'week', '2026-12-14'), '2026-12-14')
  assert.equal(volgendeKeer('2026-12-07', 'dag', '2026-12-10'), '2026-12-10')
  assert.equal(volgendeKeer('2026-01-15', 'maand', '2026-03-20'), '2026-04-15')
})

test('zonder datum: vanaf vandaag', () => {
  assert.equal(volgendeKeer(null, 'week', '2026-11-30'), '2026-12-07')
  assert.equal(volgendeKeer(null, 'dag', '2026-11-30'), '2026-12-01')
})

test('keuze en controle: enkel dag, week, maand, jaar of niets', () => {
  assert.deepEqual(HERHALINGEN.map((h) => h.label), ['Elke dag', 'Elke week', 'Elke maand', 'Elk jaar'])
  assert.equal(herhalingLabel('week'), 'Elke week')
  assert.equal(herhalingLabel(null), null)
  assert.ok(isHerhaling('jaar') && !isHerhaling('uur'))
  assert.equal(controleerItem({ herhaling: 'week' }, false).velden.herhaling, 'week')
  assert.equal(controleerItem({ herhaling: null }, false).velden.herhaling, null)
  assert.equal(controleerItem({ herhaling: '' }, false).velden.herhaling, null)
  assert.ok(controleerItem({ herhaling: 'elke uur' }, false).fout)
  assert.equal('herhaling' in controleerItem({ titel: 'x' }, false).velden, false)
})

test('contentshoots: drie keuzes zoals de meetings, de oude afvinking blijft Ingepland', () => {
  assert.deepEqual(SHOOT_STATUSSEN, ['nodig', 'ingepland', 'niet_nodig'])
  assert.equal(shootStatusSleutel('abc', '2027-01', 'ingepland'), 'shoot:abc:2027-01')
  assert.equal(shootStatusSleutel('abc', '2027-01', 'niet_nodig'), 'shoot:abc:2027-01:niet_nodig')
  assert.equal(shootStatusUit(new Set(['shoot:abc:2027-01']), 'abc', '2027-01'), 'ingepland')
  assert.equal(shootStatusUit(new Set(['shoot:abc:2027-01:nodig']), 'abc', '2027-01'), 'nodig')
  assert.equal(shootStatusUit(new Set(['shoot:abc:2027-02']), 'abc', '2027-01'), null)
  assert.ok(shootBeslist('ingepland') && shootBeslist('niet_nodig') && !shootBeslist('nodig') && !shootBeslist(null))
})

console.log(`\n${n} tests geslaagd`)
