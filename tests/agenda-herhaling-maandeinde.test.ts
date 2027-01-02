// Een maandtaak op de 31ste blijft op de laatste dag van de maand, ook na februari (25 dec 2026).
// Uitvoeren: npx tsx --test tests/agenda-herhaling-maandeinde.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { herhaalDag, volgendeKeer } from '../lib/agenda/herhaling'

test('na een te korte maand terug naar de eigen dag', () => {
  assert.equal(volgendeKeer('2027-01-31', 'maand', '2027-01-31'), '2027-02-28')
  assert.equal(volgendeKeer('2027-02-28', 'maand', '2027-02-28', { herhaal_dag: 31 }), '2027-03-31')
  assert.equal(volgendeKeer('2027-04-30', 'maand', '2027-04-30', { herhaal_dag: 31 }), '2027-05-31')
  assert.equal(volgendeKeer('2031-02-28', 'jaar', '2031-02-28', { herhaal_dag: 29 }), '2032-02-29')
  // Laat afgevinkt: 31 maart is nog niet voorbij op 30 maart.
  assert.equal(volgendeKeer('2027-02-28', 'maand', '2027-03-30', { herhaal_dag: 31 }), '2027-03-31')
})

test('zonder bewaarde dag, of als iemand de taak verzette, telt de eigen dag', () => {
  assert.equal(volgendeKeer('2027-02-28', 'maand', '2027-02-28'), '2027-03-28')
  assert.equal(volgendeKeer('2027-03-15', 'maand', '2027-03-15', { herhaal_dag: 31 }), '2027-04-15')
  assert.equal(volgendeKeer('2027-02-28', 'week', '2027-02-28', { herhaal_dag: 31 }), '2027-03-07')
  assert.equal(herhaalDag('2027-02-28', { herhaal_dag: 'x' }), 28)
  assert.equal(herhaalDag('2027-02-28', null), 28)
})
