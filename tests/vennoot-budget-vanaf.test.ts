// Uitgaven vennoten: budget vanaf een maand (24 dec 2026, op vraag).
// "Vanaf januari € 1.000 per vennoot per maand, vanaf maart € 750": het
// maandbudget verandert vanaf die maand en blijft zo tot een volgende wijziging,
// pas met het akkoord van alle drie. Tegoed, rekening, volgende storting en de
// financiële planning rekenen er allemaal mee.
// Uitvoeren: npx tsx tests/vennoot-budget-vanaf.test.ts
import assert from 'node:assert/strict'
import {
  VENNOTEN, budgetVoor, controleerExtra, extraTekst, extraVoor, openAkkoorden, openAkkoordenTekst, periodeVan, rekeningIn, rekeningOverzicht, standPerVennoot,
  vanafStappen, volgendeStorting, wachtendExtra,
  type Budget, type BudgetExtra, type ExtraAkkoord, type Uitgave, type Vennoot,
} from '../lib/vennoot-uitgaven'
import { vennootBudgetKosten } from '../lib/financieel/planning/vennoten'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nUitgaven vennoten: budget vanaf een maand\n')

const budget: Budget = { maandbudget: 250, start_maand: '2026-11' }
const vanaf = (id: string, maand: string, bedrag: number, extra: Partial<BudgetExtra> = {}): BudgetExtra => ({
  id, soort: 'vanaf', vennoten: [...VENNOTEN], maand, bedrag, reden: '',
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: `${maand}-01T08:00:00Z`, created_by: 'Bram', ...extra,
})
const eenmalig = (id: string, maand: string, bedrag: number, extra: Partial<BudgetExtra> = {}): BudgetExtra => ({
  id, vennoten: ['marco'], maand, bedrag, reden: 'Klantbezoeken in Antwerpen deze maand',
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null, ...extra,
})
const akkoord = (e: BudgetExtra, wie: readonly Vennoot[] = VENNOTEN): ExtraAkkoord[] => wie.map((v) => ({ extra_id: e.id, vennoot: v, naam: v, akkoord_op: '2026-12-24T10:00:00Z', inhoud_tekst: extraTekst(e) }))
const u = (vennoot: Vennoot, datum: string, bedrag: number): Uitgave => ({
  id: `${vennoot}-${datum}-${bedrag}`, vennoot, datum, omschrijving: 'Broodje', doel: null, bedrag, bewijs_pad: null, bewijs_naam: null,
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null,
})

const jan = vanaf('v1', '2027-01', 1000)
const mrt = vanaf('v2', '2027-03', 750)
const extras = [jan, mrt]
const ak = [...akkoord(jan), ...akkoord(mrt)]

test('Het maandbudget volgt de laatste wijziging tot de volgende', () => {
  const stappen = vanafStappen(extras, ak)
  assert.deepEqual(['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-09'].map((m) => budgetVoor(budget, stappen, 'bram', m)), [0, 250, 250, 1000, 1000, 750, 750])
})

test('Zonder akkoord van alle drie verandert er niets', () => {
  const half = [...akkoord(jan, ['bram', 'marco']), ...akkoord(mrt)]
  const stappen = vanafStappen(extras, half)
  assert.equal(budgetVoor(budget, stappen, 'chiara', '2027-02'), 250)
  assert.equal(budgetVoor(budget, stappen, 'chiara', '2027-03'), 750)
  // Aangepast na het akkoord = opnieuw akkoord nodig.
  const aangepast = { ...jan, bedrag: 1200 }
  assert.equal(budgetVoor(budget, vanafStappen([aangepast], akkoord(jan)), 'bram', '2027-02'), 250)
})

test('Geschrapt telt niet: dan geldt weer het budget van daarvoor', () => {
  const weg = { ...mrt, gearchiveerd_op: '2027-02-10T10:00:00Z', archief_reden: 'Toch niet' }
  assert.equal(budgetVoor(budget, vanafStappen([jan, weg], ak), 'marco', '2027-05'), 1000)
})

test('Voor één vennoot: de anderen houden hun budget', () => {
  const bram = vanaf('v3', '2027-01', 500, { vennoten: ['bram'] })
  const stappen = vanafStappen([bram], akkoord(bram))
  assert.equal(budgetVoor(budget, stappen, 'bram', '2027-02'), 500)
  assert.equal(budgetVoor(budget, stappen, 'marco', '2027-02'), 250)
})

test('Tegoed: 2 × 250 + 2 × 1.000 + 2 × 750, min wat uitgegeven is', () => {
  const uitgaven = [u('bram', '2027-02-05', 300)]
  const s = standPerVennoot(uitgaven, budget, periodeVan('maand', '2027-04'), '2027-04', extras, ak)
  assert.equal(s.find((x) => x.vennoot === 'marco')!.tegoed, 4000)
  assert.equal(s.find((x) => x.vennoot === 'bram')!.tegoed, 3700)
  assert.equal(s.find((x) => x.vennoot === 'marco')!.budgetPeriode, 750)
  // Een budget vanaf telt niet als extra budget.
  assert.equal(s.find((x) => x.vennoot === 'marco')!.extraTotaal, 0)
  assert.equal(extraVoor(extras, 'marco'), 0)
})

test('Rekening: elke 1e het budget van die maand, saldo = tegoed', () => {
  const uitgaven = [u('bram', '2027-02-05', 300)]
  const extra = eenmalig('e1', '2027-02', 200)
  const alle = [...extras, extra]
  const alleAk = [...ak, ...akkoord(extra)]
  for (const v of VENNOTEN) {
    const r = rekeningOverzicht({ uitgaven, budget, huidigeMaand: '2027-04', extras: alle, extraAkkoorden: alleAk }, v)
    const s = standPerVennoot(uitgaven, budget, periodeVan('maand', '2027-04'), '2027-04', alle, alleAk).find((x) => x.vennoot === v)!
    assert.equal(r[0].saldo, s.tegoed, `saldo ${v}`)
    assert.equal(rekeningIn(r, null).bij, s.budgetTotaal, `bij ${v}`)
    // Geen aparte regel voor het budget vanaf: het zit in het maandbudget.
    assert.ok(!r.some((x) => x.extra?.id === 'v1' || x.extra?.id === 'v2'))
  }
  const bram = rekeningOverzicht({ uitgaven, budget, huidigeMaand: '2027-04', extras: alle, extraAkkoorden: alleAk }, 'bram')
  assert.deepEqual(bram.filter((x) => x.soort === 'budget').map((x) => [x.datum, x.bedrag]).reverse(),
    [['2026-11-01', 250], ['2026-12-01', 250], ['2027-01-01', 1000], ['2027-02-01', 1000], ['2027-03-01', 750], ['2027-04-01', 750]])
})

test('Volgende storting: in december zegt het al dat januari € 1.000 is', () => {
  const v = volgendeStorting(budget, '2026-12', extras, ak, 'chiara')
  assert.equal(v.maand, '2027-01')
  assert.equal(v.budget, 1000)
  assert.equal(v.extra, 0)
  assert.deepEqual(v.later, [], 'een budget vanaf staat niet bij het extra budget van later')
  assert.equal(volgendeStorting(budget, '2026-12', extras, ak, null).budget, 3000)
})

test('Wacht een budget vanaf op akkoord, dan is dat geen extra budget dat wacht', () => {
  assert.equal(wachtendExtra([jan], [], null, '2027-06'), 0)
  const open = openAkkoorden({ uitgaven: [], akkoorden: [], extras: [jan], extraAkkoorden: [] }, 'bram')
  assert.equal(open.totaal, 1)
  assert.equal(openAkkoordenTekst(open), 'een budget vanaf een maand')
})

test('Invoer: een budget vanaf mag € 0 en zonder reden, extra budget niet', () => {
  const v = controleerExtra({ soort: 'vanaf', vennoten: ['bram'], maand: '2027-01', bedrag: '0', reden: '' })
  assert.ok(v.ok && v.waarde.soort === 'vanaf' && v.waarde.bedrag === 0)
  assert.equal(controleerExtra({ vennoten: ['bram'], maand: '2027-01', bedrag: '0', reden: 'Een goede reden hier' }).ok, false)
  assert.equal(controleerExtra({ vennoten: ['bram'], maand: '2027-01', bedrag: '200', reden: '' }).ok, false)
  const e = controleerExtra({ vennoten: ['bram'], maand: '2027-01', bedrag: '200', reden: 'Een goede reden hier' })
  assert.ok(e.ok && !('soort' in e.waarde), 'een gewoon extra budget: dezelfde invoer als vroeger')
})

test('De tekst van een gewoon extra budget bleef exact dezelfde (oude akkoorden blijven geldig)', () => {
  const e = eenmalig('e9', '2026-11', 200)
  assert.equal(extraTekst(e), 'Extra budget e9\nVoor: marco\nMaand: 2026-11\nBedrag per vennoot: 200.00\nWaarom: Klantbezoeken in Antwerpen deze maand')
  assert.equal(extraTekst({ ...e, soort: 'eenmalig' }), extraTekst(e))
  assert.ok(extraTekst(jan).startsWith('Vast budget vanaf v1\nVoor: marco, bram, chiara\nVanaf maand: 2027-01\nBudget per vennoot per maand: 1000.00'))
})

test('Financiële planning: het budget vennoten volgt het budget vanaf', () => {
  const r = vennootBudgetKosten({ maanden: ['2026-12', '2027-01', '2027-02', '2027-03'], lopend: '2026-12', budget, uitgaven: [], terugkerend: [], extras, extraAkkoorden: ak })
  const marco = r.filter((x) => x.vennoot === 'marco')
  assert.deepEqual(marco.map((x) => x.budget), [250, 1000, 1000, 750])
  // December: wat van november overbleef (250) + 250; daarna het hele budget van die maand.
  assert.deepEqual(marco.map((x) => x.kost), [500, 1000, 1000, 750])
})

console.log(`\n${n} tests geslaagd\n`)
