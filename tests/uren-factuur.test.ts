/**
 * Facturen per uur (9 dec 2026): één factuur per maand met een regel per werkdag.
 * Draaien: npx tsx tests/uren-factuur.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dagRegels, dagTotaal, dagLang, projectNaamVoorFactuur, regelsVingerafdruk } from '../lib/uitvoering/tijd'

const P = 'Software op maat Steegmans Construct'

test('één regel per werkdag per persoon, stukken van dezelfde dag opgeteld', () => {
  const r = dagRegels([
    { id: 'b', datum: '2026-12-08', minuten: 33, wie: 'Marco Castermans', start_op: '2026-12-08T14:00:00Z' },
    { id: 'a', datum: '2026-12-08', minuten: 95, wie: 'Marco Castermans', start_op: '2026-12-08T08:00:00Z' },
    { id: 'c', datum: '2026-12-01', minuten: 95, wie: 'Marco Castermans', start_op: '2026-12-01T09:00:00Z' },
  ], '2026-12', 85, P)
  assert.deepEqual(r.map((x) => [x.datum, x.minuten, x.delen, x.uren, x.bedrag]), [
    ['2026-12-01', 95, [95], 1.58, 134.3],
    ['2026-12-08', 128, [95, 33], 2.13, 181.05],
  ])
  assert.equal(r[1].artikel, 'Uren di 8 december 2026 · Marco Castermans')
  assert.equal(r[1].omschrijving, `${P}: 2u 08 gewerkt (1u 35 + 33 min)`)
  assert.equal(r[0].omschrijving, `${P}: 1u 35 gewerkt`)
})

test('twee mensen op dezelfde dag = twee regels; het totaal is de som van de regels', () => {
  const r = dagRegels([
    { id: 'a', datum: '2026-12-07', minuten: 60, wie: 'Marco Castermans' },
    { id: 'b', datum: '2026-12-07', minuten: 30, wie: 'Jonathan De Prest' },
  ], '2026-12', 85, P)
  assert.deepEqual(r.map((x) => x.wie), ['Jonathan De Prest', 'Marco Castermans'])
  const t = dagTotaal(r)
  assert.deepEqual(t, { bedrag: 127.5, minuten: 90, uren: 1.5 })
  // Elke regel klopt op zich: aantal × prijs = bedrag.
  for (const x of r) assert.equal(Math.round(x.uren * 85 * 100) / 100, x.bedrag)
})

test('uren uit een vorige maand heten nagekomen; nul minuten tellen niet', () => {
  const r = dagRegels([
    { id: 'a', datum: '2026-11-28', minuten: 45, wie: 'Marco Castermans' },
    { id: 'b', datum: '2026-12-02', minuten: 0, wie: 'Marco Castermans' },
  ], '2026-12', 100, P)
  assert.equal(r.length, 1)
  assert.equal(r[0].nagekomen, true)
  assert.equal(r[0].artikel, 'Nagekomen uren za 28 november 2026 · Marco Castermans')
  assert.match(r[0].omschrijving, /, na de vorige factuur$/)
})

test('notities komen nooit op de factuur', () => {
  const r = dagRegels([{ id: 'a', datum: '2026-12-08', minuten: 60, wie: 'Marco', notitie: 'intern: klant traag' } as never], '2026-12', 85, P)
  assert.doesNotMatch(`${r[0].artikel} ${r[0].omschrijving}`, /intern/)
})

test('projectnaam: de titel als de klant er al in staat, anders klant (titel)', () => {
  assert.equal(projectNaamVoorFactuur('Steegmans Construct', P), P)
  assert.equal(projectNaamVoorFactuur('Democo', 'Dashboard'), 'Democo (Dashboard)')
  assert.equal(projectNaamVoorFactuur(null, 'Dashboard'), 'Dashboard')
  assert.equal(projectNaamVoorFactuur('Democo', null), 'Democo')
})

test('vingerafdruk: zelfde regels in een andere volgorde = hetzelfde', () => {
  const a = [{ artikel: 'x', aantal: 1.5, prijs_excl: 85 }, { artikel: 'y', aantal: '2', prijs_excl: '85' }]
  const b = [{ artikel: 'y', aantal: 2, prijs_excl: 85 }, { artikel: 'x', aantal: 1.5, prijs_excl: 85 }]
  assert.equal(regelsVingerafdruk(a), regelsVingerafdruk(b))
  assert.notEqual(regelsVingerafdruk(a), regelsVingerafdruk([{ artikel: 'x', aantal: 1.55, prijs_excl: 85 }]))
})

test('dagLang', () => {
  assert.equal(dagLang('2026-12-01'), 'di 1 december 2026')
})
