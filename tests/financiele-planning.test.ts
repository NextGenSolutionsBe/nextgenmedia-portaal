/**
 * Financiële planning: Belgische rekenregels en het maandmodel.
 * Draaien: npx tsx tests/financiele-planning.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  paramsVoor, schijfBelasting, personenbelasting, socialeBijdragen, vanBruto, brutoVoorNetto, kmoTarief,
  vennootschapsbelasting, uitkeren, marginaalLoon, omslagpunt, nettoPerEuroDividend,
} from '../lib/financieel/planning/belgie'
import { leesPlan, nettoIn, planJaar, advies, boekjaarVan, STANDAARD_PLAN, type MaandBasis } from '../lib/financieel/planning/model'

const p27 = paramsVoor(2027)
const o = { gemeentePct: 0.07, beheerskostPct: 0.0305 }
const bijna = (a: number, b: number, d = 0.5) => assert.ok(Math.abs(a - b) <= d, `${a} ≈ ${b}`)

test('parameters: 2027 heeft een eigen set, 2029 valt terug op 2027 en zegt dat', () => {
  assert.equal(p27.eigenJaar, true)
  assert.equal(p27.pb.belastingvrije_som, 12080)
  const p29 = paramsVoor(2029)
  assert.equal(p29.eigenJaar, false)
  assert.equal(p29.jaar, 2027)
  assert.equal(paramsVoor(2026).venb.min_bezoldiging, 51000)
})

test('schijven 2027: 25% tot 17.320, 40% tot 30.570', () => {
  bijna(schijfBelasting(17320, p27), 4330, 0.01)
  bijna(schijfBelasting(20000, p27), 4330 + 2680 * 0.4, 0.01)
  assert.equal(schijfBelasting(-5, p27), 0)
})

test('personenbelasting: onder de belastingvrije som niets, gemeentebelasting erbovenop', () => {
  assert.equal(personenbelasting(11000, p27, 0.07).totaal, 0)
  const pb = personenbelasting(30000, p27, 0.07)
  const fed = schijfBelasting(30000, p27) - schijfBelasting(12080, p27)
  bijna(pb.federaal, fed, 0.01)
  bijna(pb.totaal, fed * 1.07, 0.01)
})

test('sociale bijdragen: minimumbijdrage, 20,5% en 14,16% tot het plafond, niets daarboven', () => {
  const min = socialeBijdragen(5000, p27, 0)
  assert.equal(min.minimum, true)
  bijna(min.perKwartaal, 890.42, 0.01)
  const mid = socialeBijdragen(50000, p27, 0)
  bijna(mid.bijdrage, 50000 * 0.205, 0.01)
  const hoog = socialeBijdragen(200000, p27, 0)
  bijna(hoog.bijdrage, 75024.54 * 0.205 + (110562.42 - 75024.54) * 0.1416, 0.01)
  bijna(socialeBijdragen(50000, p27, 0.0305).totaal, 50000 * 0.205 * 1.0305, 0.01)
})

test('netto naar bruto en terug: het netto klopt tot op de cent', () => {
  for (const n of [1000, 1500, 2000, 2500, 3000]) {
    const l = brutoVoorNetto(n * 12, p27, o)
    bijna(l.netto, n * 12, 0.05)
    bijna(vanBruto(l.bruto, p27, o).netto, n * 12, 0.05)
    assert.ok(l.bruto > l.netto, 'bruto is meer dan netto')
  }
  // Meer netto kost altijd meer bruto.
  assert.ok(brutoVoorNetto(30000, p27, o).bruto > brutoVoorNetto(24000, p27, o).bruto)
})

test('€ 1.000 netto per maand: minimumbijdrage, geen personenbelasting', () => {
  const l = brutoVoorNetto(12000, p27, o)
  assert.equal(l.sociaal.minimum, true)
  assert.equal(l.pb.totaal, 0)
  bijna(l.brutoMaand, 1000 + (890.42 * 4 * 1.0305) / 12, 1)
})

test('kmo-tarief: vrijgesteld de eerste 4 boekjaren, daarna minimumbezoldiging of minstens de winst', () => {
  assert.equal(kmoTarief({ boekjaarNr: 2, hoogsteBezoldiging: 15000, winst: 200000 }, p27).kmo, true)
  assert.equal(kmoTarief({ boekjaarNr: 5, hoogsteBezoldiging: 15000, winst: 200000 }, p27).kmo, false)
  assert.equal(kmoTarief({ boekjaarNr: 5, hoogsteBezoldiging: 53000, winst: 200000 }, p27).kmo, true)
  assert.equal(kmoTarief({ boekjaarNr: 5, hoogsteBezoldiging: 30000, winst: 20000 }, p27).kmo, true)
  // De afzonderlijke aanslag van 5% bestaat niet meer.
  assert.equal(kmoTarief({ boekjaarNr: 5, hoogsteBezoldiging: 0, winst: 200000 }, p27).afzonderlijkeAanslag, 0)
})

test('vennootschapsbelasting: 20% op de eerste 100.000, 25% daarboven; verlies = 0', () => {
  bijna(vennootschapsbelasting({ boekjaarNr: 2, hoogsteBezoldiging: 0, winst: 150000 }, p27).belasting, 20000 + 12500, 0.01)
  bijna(vennootschapsbelasting({ boekjaarNr: 6, hoogsteBezoldiging: 0, winst: 150000 }, p27).belasting, 37500, 0.01)
  assert.equal(vennootschapsbelasting({ boekjaarNr: 2, hoogsteBezoldiging: 0, winst: -5000 }, p27).belasting, 0)
})

test('uitkeren: 30% gewoon, VVPR-bis 30% de eerste twee boekjaren na de inbreng en 18% daarna, liquidatiereserve 10% + 9,8%', () => {
  assert.equal(uitkeren(10000, 'dividend', p27).netto, 7000)
  assert.equal(uitkeren(10000, 'vvpr_bis', p27, { vvprNaInbreng: 1 }).netto, 7000)
  assert.equal(uitkeren(10000, 'vvpr_bis', p27, { vvprNaInbreng: 2 }).netto, 7000)
  bijna(uitkeren(10000, 'vvpr_bis', p27, { vvprNaInbreng: 3 }).netto, 8200, 0.01)
  const lr = uitkeren(11000, 'liquidatiereserve', p27)
  bijna(lr.belasting, 1000 + 10000 * 0.098, 0.01)
  bijna(lr.netto, 10000 * 0.902, 0.01)
})

test('advies: rond € 1.000 netto is loon voordeliger dan dividend; hoger niet meer', () => {
  const div = nettoPerEuroDividend('liquidatiereserve', 0.2, p27)
  bijna(div, 0.8 / 1.1 * 0.902, 0.001)
  assert.ok(marginaalLoon(brutoVoorNetto(12000, p27, o).bruto, p27, o) > div)
  assert.ok(marginaalLoon(brutoVoorNetto(36000, p27, o).bruto, p27, o) < div)
  const omslag = omslagpunt(div, p27, o)
  assert.ok(omslag !== null && omslag > 15000 && omslag < 40000, `omslag ${omslag}`)
})

test('instellingen: beginwaarden (€ 1.000 vanaf jan 2027, doel € 10.000) en rommel valt weg', () => {
  const s = leesPlan(null)
  assert.equal(s.doel_winst_maand, 10000)
  assert.equal(s.vennoten.bram.lonen[0].netto, 1000)
  const r = leesPlan({ doel_winst_maand: 'abc', vennoten: { marco: { lonen: [{ vanaf: '2027-03', netto: 2000 }, { vanaf: 'mrt', netto: 5 }, { vanaf: '2027-01', netto: 1000 }] } } })
  assert.equal(r.doel_winst_maand, 10000)
  assert.deepEqual(r.vennoten.marco.lonen, [{ vanaf: '2027-01', netto: 1000 }, { vanaf: '2027-03', netto: 2000 }])
  assert.equal(nettoIn(r.vennoten.marco.lonen, '2027-02'), 1000)
  assert.equal(nettoIn(r.vennoten.marco.lonen, '2027-04'), 2000)
  assert.equal(nettoIn(r.vennoten.marco.lonen, '2026-12'), 0)
})

const basis = (omzet: number, kosten = 0): MaandBasis[] => Array.from({ length: 12 }, (_, i) => ({
  maand: `2027-${String(i + 1).padStart(2, '0')}`, omzetGefactureerd: i < 6 ? omzet : 0, omzetTeFactureren: i < 6 ? 0 : omzet,
  btwGefactureerd: i < 6 ? omzet * 0.21 : 0, btwTeFactureren: i < 6 ? 0 : omzet * 0.21,
  interneKosten: 1000, vasteKosten: kosten, eenmaligeKosten: 0, andereKosten: 0, btwAftrekbaar: kosten * 0.21,
}))

test('maandplan: winst = omzet − kosten − lonen, doel per maand, btw per kwartaal', () => {
  // Zonder eigen jaardoel: het doel per maand (het jaardoel heeft een eigen test in financiele-planning-doel).
  const plan = planJaar(2027, basis(20000, 1200), { ...STANDAARD_PLAN, doel_winst_jaar: {} }, p27, { boekjaarNr: 2, vandaag: '2027-06-15', vvprNaInbreng: 1 })
  const loon = brutoVoorNetto(12000, p27, o).brutoMaand
  bijna(plan.maanden[0].loonkost, loon * 3, 0.05)
  bijna(plan.maanden[0].winst, 20000 - 1000 - 1200 - loon * 3, 0.05)
  assert.equal(plan.maanden[0].doelGehaald, true)
  assert.equal(plan.maanden.filter((m) => m.voorbij).length, 6)
  bijna(plan.kwartalen[0].teBetalen, 3 * (20000 * 0.21 - 1200 * 0.21), 0.01)
  assert.equal(plan.kwartalen[3].betalenOp, '2028-01-25')
  assert.equal(plan.venb.kmo.kmo, true)
  bijna(plan.maanden[11].cumulatief, plan.winst, 0.05)
  const a = advies(plan, STANDAARD_PLAN, p27, { boekjaarNr: 2, vvprNaInbreng: 1 })
  assert.ok(a.zinnen.length >= 4)
  assert.ok(a.scenarios.some((s) => s.nettoMaand === 2500))
  // VVPR-bis is in boekjaar 2 nog 30%: de liquidatiereserve is de beste route.
  assert.equal(a.besteRoute, 'liquidatiereserve')
})

test('boekjaar van de BV: eerste boekjaar sluit eind 2026 af, of eind 2027 bij een verlengd eerste boekjaar', () => {
  assert.equal(boekjaarVan(2026, ['2026-12-31', '2027-12-31', '2028-12-31'], '2026-11-06'), 1)
  assert.equal(boekjaarVan(2027, ['2026-12-31', '2027-12-31', '2028-12-31'], '2026-11-06'), 2)
  assert.equal(boekjaarVan(2027, ['2027-12-31', '2028-12-31'], '2026-11-06'), 1)
  assert.equal(boekjaarVan(2025, ['2026-12-31'], '2026-11-06'), 0)
})
