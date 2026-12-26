/**
 * Budget van de vennoten als kost in de financiële planning (24 dec 2026).
 * Draaien: npx tsx tests/financiele-planning-vennoten.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { vennootBudgetKosten, uitgavenInKosten } from '../lib/financieel/planning/vennoten'
import type { Uitgave, BudgetExtra, ExtraAkkoord, Terugkerend } from '../lib/vennoot-uitgaven'

const u = (id: string, vennoot: 'bram' | 'marco' | 'chiara', datum: string, bedrag: number, extra: Partial<Uitgave> = {}): Uitgave => ({
  id, vennoot, datum, omschrijving: 'x', doel: null, bedrag, bewijs_pad: null, bewijs_naam: null,
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null, ...extra,
} as Uitgave)
const basis = { terugkerend: [] as Terugkerend[], extras: [] as BudgetExtra[], extraAkkoorden: [] as ExtraAkkoord[] }
const voor = (rijen: ReturnType<typeof vennootBudgetKosten>, v: string) => rijen.filter((r) => r.vennoot === v)

test('voorbij = wat uitgegeven werd, de rest schuift door naar de lopende maand (het hele budget)', () => {
  // Het voorbeeld: € 1.000 budget, in oktober € 800 uitgegeven → oktober € 800, november € 200 + € 1.000.
  const r = vennootBudgetKosten({ ...basis, maanden: ['2026-10', '2026-11', '2026-12'], lopend: '2026-11', budget: { maandbudget: 1000, start_maand: '2026-10' }, uitgaven: [u('a', 'bram', '2026-10-12', 800)] })
  const b = voor(r, 'bram')
  assert.deepEqual(b.map((x) => x.kost), [800, 1200, 1000])
  assert.equal(b[0].soort, 'besteed')
  assert.equal(b[1].soort, 'budget')
  assert.equal(b[1].over, 200)
  // Wie niets uitgaf in oktober: € 0 in oktober, € 2.000 in november.
  assert.deepEqual(voor(r, 'marco').map((x) => x.kost), [0, 2000, 1000])
})

test('te veel uitgegeven = minder budget de maand erna, nooit een negatieve kost', () => {
  const r = vennootBudgetKosten({ ...basis, maanden: ['2026-11', '2026-12', '2027-01'], lopend: '2026-12', budget: { maandbudget: 250, start_maand: '2026-11' }, uitgaven: [u('a', 'marco', '2026-11-05', 600)] })
  const m = voor(r, 'marco')
  assert.equal(m[0].kost, 600)
  assert.equal(m[1].over, -350)
  assert.equal(m[1].kost, 0)        // -350 + 250 = -100: niets meer te besteden
  assert.equal(m[2].over, -100)
  assert.equal(m[2].kost, 150)
})

test('lopende maand: al meer uitgegeven dan het budget = dat bedrag', () => {
  const r = vennootBudgetKosten({ ...basis, maanden: ['2026-12'], lopend: '2026-12', budget: { maandbudget: 250, start_maand: '2026-12' }, uitgaven: [u('a', 'chiara', '2026-12-03', 400)] })
  assert.equal(voor(r, 'chiara')[0].kost, 400)
})

test('verdeeld bonnetje telt per vennoot zijn deel; extra budget enkel met akkoord van alle drie', () => {
  const extra: BudgetExtra = { id: 'e1', vennoten: ['bram'], maand: '2026-12', bedrag: 100, reden: 'test test test', bewijs_pad: null, bewijs_naam: null, gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null }
  const zonder = vennootBudgetKosten({ ...basis, extras: [extra], maanden: ['2026-12'], lopend: '2026-12', budget: { maandbudget: 250, start_maand: '2026-12' }, uitgaven: [u('a', 'bram', '2026-12-01', 100, { verdeling: { bram: 50, chiara: 50 } } as Partial<Uitgave>)] })
  assert.equal(voor(zonder, 'bram')[0].extra, 0)
  assert.equal(voor(zonder, 'bram')[0].besteed, 50)
  assert.equal(voor(zonder, 'chiara')[0].besteed, 50)
})

test('een uitgave die ook bij de kosten staat, telt één keer', () => {
  const uitg = [u('a', 'marco', '2026-12-05', 75), u('b', 'marco', '2026-12-10', 5.2)]
  const dubbel = uitgavenInKosten(uitg, [{ datum: '2026-12-05', bedrag: 75 }, { datum: '2026-12-10', bedrag: 81.3 }])
  assert.deepEqual([...dubbel], ['a'])
  const r = vennootBudgetKosten({ ...basis, maanden: ['2026-11', '2026-12'], lopend: '2027-01', budget: { maandbudget: 250, start_maand: '2026-11' }, uitgaven: uitg, inKosten: dubbel })
  const m = voor(r, 'marco')
  assert.equal(m[1].besteed, 80.2)
  assert.equal(m[1].inKosten, 75)
  assert.equal(m[1].kost, 5.2)
})

test('een boekjaar dat nog moet beginnen: het budget van het jaar ervoor telt niet nog eens mee', () => {
  const maandenVan = (jaar: number) => Array.from({ length: 12 }, (_, i) => (i < 3 ? `${jaar - 1}-${i + 10}` : `${jaar}-0${i - 2}`))
  const kosten = (maanden: string[]) => vennootBudgetKosten({
    ...basis, maanden, lopend: '2026-12', budget: { maandbudget: 250, start_maand: '2026-11' },
    uitgaven: [u('a', 'bram', '2026-11-05', 100), u('b', 'marco', '2026-12-02', 900)],
  })
  const samen = kosten([...maandenVan(2027), ...maandenVan(2028), ...maandenVan(2029)])
  for (const jaar of [2027, 2028, 2029]) assert.deepEqual(kosten(maandenVan(jaar)), samen.filter((x) => maandenVan(jaar).includes(x.maand)), String(jaar))
  // Oktober 2027 kost gewoon het maandbudget, ook al staat het hele vorige jaar nog open.
  assert.deepEqual(kosten(maandenVan(2028)).filter((x) => x.maand === '2027-10').map((x) => x.kost), [250, 250, 250])
})

test('zonder budget (geen regels): niets', () => {
  assert.deepEqual(vennootBudgetKosten({ ...basis, maanden: ['2026-12'], lopend: '2026-12', budget: null, uitgaven: [] }), [])
})
