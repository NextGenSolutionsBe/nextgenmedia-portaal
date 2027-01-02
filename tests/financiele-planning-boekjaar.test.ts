/**
 * Financiële planning per boekjaar (1 okt tot 30 sep), opbouw per maand,
 * vennootschapsbijdrage, voorwaarden voor 20%, VVPR-bis en de rekenmodule.
 * Draaien: npx tsx tests/financiele-planning-boekjaar.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boekjaren, leesInstellingen, vennootschapsbijdrageDag, vennootschapsbijdrageVrijAangevraagd, aanslagjaarVan } from '../lib/fiscaal/model'
import { paramsVoor, paramsVoorAanslagjaar, uitkeren } from '../lib/financieel/planning/belgie'
import { planJaar, leesPlan, voorwaardenKmo, simuleer, besteSimulatie, STANDAARD_PLAN, type MaandBasis } from '../lib/financieel/planning/model'
import { kostInMaand, kostenPosten, kostenVanMaand, perCategorie } from '../lib/financieel/planning/detail'
import { costForMonth, type CostEntry } from '../lib/finance'
import type { InvoiceRow } from '../lib/finance-data'
import { mergeFiscalSettings } from '../lib/finance'
import Module from 'node:module'

// finance-data laadt de databankclient; voor de pure berekening (computeCore) is die niet nodig.
type Laad = (req: string, ...rest: unknown[]) => unknown
const M = Module as unknown as { _load: Laad }
const origLaad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (/supabase\/server$/.test(req) || req === 'server-only') return { createAdminSupabaseClient: () => null, cache: (f: unknown) => f }
  return origLaad.call(this, req, ...rest)
}
const { computeCore } = require('../lib/finance-data') as typeof import('../lib/finance-data')
M._load = origLaad

const bijna = (a: number, b: number, d = 0.5) => assert.ok(Math.abs(a - b) <= d, `${a} ≈ ${b}`)
const NGA = leesInstellingen({ bv: { boekjaar_einde: '09-30', eerste_boekjaar_einde: '2027-09-30', eerste_boekjaar_start: '2026-10-01' } })

test('boekjaar 2027 loopt van 1 oktober 2026 tot 30 september 2027, daarna telkens oktober tot september', () => {
  const b = boekjaren(NGA, 2030)
  assert.deepEqual(b.slice(0, 3).map((x) => [x.nr, x.label, x.start, x.einde]), [
    [1, 2027, '2026-10-01', '2027-09-30'], [2, 2028, '2027-10-01', '2028-09-30'], [3, 2029, '2028-10-01', '2029-09-30'],
  ])
  assert.equal(b[0].maanden.length, 12)
  assert.equal(b[0].maanden[0], '2026-10')
  assert.equal(b[0].maanden[11], '2027-09')
  assert.equal(aanslagjaarVan(b[0].einde), 2027, 'afgesloten op 30 september 2027 = aanslagjaar 2027')
  // Zonder begin: het eerste boekjaar begint bij de oprichting.
  const standaard = boekjaren(leesInstellingen({}), 2028)
  assert.equal(standaard[0].start, '2026-11-06')
  // Een begin na de afsluiting telt niet.
  assert.equal(boekjaren(leesInstellingen({ bv: { eerste_boekjaar_start: '2028-01-01', eerste_boekjaar_einde: '2027-09-30', boekjaar_einde: '09-30' } }), 2028)[0].start, '2026-11-06')
})

test('vennootschapsbijdrage: eerste bijdrage drie maanden na de oprichting, daarna 30 juni (zoals Boekhouding & Fiscaal)', () => {
  assert.equal(vennootschapsbijdrageDag(2026), '2027-02-28')
  assert.equal(vennootschapsbijdrageDag(2027), '2027-06-30')
  assert.equal(vennootschapsbijdrageVrijAangevraagd(2028), true)
  assert.equal(vennootschapsbijdrageVrijAangevraagd(2029), false)
})

const basisBj = (omzet: number): MaandBasis[] => boekjaren(NGA, 2028)[0].maanden.map((maand) => ({
  maand, omzetGefactureerd: omzet, omzetTeFactureren: 0, btwGefactureerd: omzet * 0.21, btwTeFactureren: 0,
  interneKosten: 0, vasteKosten: 500, eenmaligeKosten: 0, andereKosten: 0, btwAftrekbaar: 105,
}))

test('planJaar over een boekjaar van oktober tot september: kwartalen per kalenderkwartaal, doel × 12, vennootschapsbijdrage als kost', () => {
  const p = paramsVoor(2027)
  const vb = [2026, 2027].map((j) => ({ jaar: j, dag: vennootschapsbijdrageDag(j), bedrag: 409.3, vrijAangevraagd: true }))
  // Zonder eigen jaardoel: doel per maand × 12 (het jaardoel heeft een eigen test in financiele-planning-doel).
  const plan = planJaar(2027, basisBj(20000), { ...STANDAARD_PLAN, doel_winst_jaar: {} }, p, { boekjaarNr: 1, vandaag: '2026-12-24', vvprNaInbreng: 0, pVenb: paramsVoorAanslagjaar(2027), vbijdragen: vb })
  assert.deepEqual(plan.kwartalen.map((k) => `Q${k.q} ${k.jaar}`), ['Q4 2026', 'Q1 2027', 'Q2 2027', 'Q3 2027'])
  assert.equal(plan.kwartalen[0].betalenOp, '2027-01-25')
  assert.equal(plan.kwartalen[3].betalenOp, '2027-10-25')
  assert.equal(plan.doel.jaar, 10000 * 12)
  assert.equal(plan.vbijdragen.length, 2)
  assert.equal(plan.maanden.find((m) => m.maand === '2027-02')!.vbijdrage, 409.3)
  assert.equal(plan.maanden.find((m) => m.maand === '2027-06')!.vbijdrage, 409.3)
  bijna(plan.vbijdrage, 818.6, 0.01)
  // Zonder lonen in oktober tot december 2026 (beginwaarde vanaf januari 2027).
  assert.equal(plan.maanden[0].loonkost, 0)
  assert.ok(plan.maanden[3].loonkost > 0)
  // Vrijstelling bevestigd: telt niet meer mee.
  const vrij = planJaar(2027, basisBj(20000), { ...STANDAARD_PLAN, vbijdrage_vrij: true }, p, { boekjaarNr: 1, vandaag: '2026-12-24', vbijdragen: vb })
  assert.equal(vrij.vbijdrage, 0)
  bijna(vrij.winst - plan.winst, 818.6, 0.01)
  assert.equal(leesPlan({}).vbijdrage_vrij, false)
  assert.equal(leesPlan({ vbijdrage_vrij: true }).vbijdrage_vrij, true)
})

const kosten: CostEntry[] = [
  { id: 'a', name: 'Boekhouder', category: 'Boekhouding', type: 'recurring', cost_date: null, start_date: '2026-10-01', end_date: null, billing_frequency: 'quarterly', amount_excl: 450, vat_pct: 21 },
  { id: 'b', name: 'Software', category: 'Software', type: 'recurring', cost_date: null, start_date: '2027-01-01', end_date: '2027-03-31', billing_frequency: 'monthly', amount_excl: 100, vat_pct: 21 },
  { id: 'c', name: 'Laptop', category: 'Materiaal', type: 'one_time', cost_date: '2027-02-14', start_date: null, end_date: null, billing_frequency: null, amount_excl: 1200, vat_pct: 21 },
]

test('opbouw van de kosten telt per maand op tot hetzelfde als Financiën', () => {
  for (const m of boekjaren(NGA, 2028)[0].maanden) {
    const j = Number(m.slice(0, 4)), mi = Number(m.slice(5, 7)) - 1
    const k = kostenVanMaand(kosten, m)
    bijna(k.vast + k.eenmalig, costForMonth(kosten, j, mi), 0.001)
    bijna(kosten.reduce((t, c) => t + kostInMaand(c, m), 0), costForMonth(kosten, j, mi), 0.001)
  }
  const posten = kostenPosten(kosten, boekjaren(NGA, 2028)[0].maanden)
  const boekhouder = posten.find((p) => p.id === 'a')!
  assert.equal(boekhouder.perMaand, 150)
  assert.equal(boekhouder.maanden.length, 12)
  assert.equal(boekhouder.totaal, 1800)
  assert.equal(posten.find((p) => p.id === 'b')!.totaal, 300)
  assert.equal(posten.find((p) => p.id === 'c')!.datum, '2027-02-14')
  const feb = kostenPosten(kosten, ['2027-02'])
  assert.deepEqual(feb.map((p) => p.id).sort(), ['a', 'b', 'c'])
  bijna(feb.reduce((t, p) => t + p.btw, 0), (150 + 100 + 1200) * 0.21, 0.001)
  assert.equal(perCategorie(feb).length, 3)
})

test('omzet per factuur telt op tot de omzet van de maand; geannuleerd en een eigen item van een reeks tellen niet', () => {
  const invoices: InvoiceRow[] = [
    { id: 'f1', description: 'Website', extern_factuurnummer: '2027-0018', invoice_month: '2027-01', amount_excl: 1000, vat_pct: 21, amount_incl: 1210, status: 'verstuurd', client_id: 'k1', service_slug: null, kind: 'client' },
    { id: 'f2', description: 'Hosting', invoice_month: '2027-01', amount_excl: 90, vat_pct: 21, amount_incl: null, status: 'te_versturen', client_id: 'k2', service_slug: null, kind: 'client' },
    { id: 'f3', description: 'Weg', invoice_month: '2027-01', amount_excl: 500, vat_pct: 21, amount_incl: 605, status: 'geannuleerd', client_id: 'k1', service_slug: null, kind: 'client' },
    { id: 'f4', description: 'Setter', invoice_month: '2027-01', amount_excl: 300, vat_pct: 0, amount_incl: 300, status: 'verstuurd', client_id: null, service_slug: null, kind: 'setter_hours' },
  ]
  const recurring = [
    { id: 'r1', client_id: 'k3', service_slug: null, start_month: '2026-10', end_month: null, description: 'Social media', amount_excl: 595, vat_pct: 21, amount_incl: 719.95, active: true, revenue_id: null },
    { id: 'r2', client_id: 'k4', service_slug: null, start_month: '2027-01', end_month: null, description: 'Onderhoud', amount_excl: 65, vat_pct: 21, amount_incl: 78.65, active: true, revenue_id: null },
  ]
  const status = new Map([['r2|2027-01', 'eigen_item']])
  const core = computeCore([], [], mergeFiscalSettings(2027, null), 2027, new Map(), invoices, recurring, status)
  const jan = core.omzetRegels.filter((r) => r.maand === '2027-01')
  assert.deepEqual(jan.map((r) => r.id).sort(), ['f1', 'f2', 'r1'])
  const m = core.monthly[0]
  bijna(jan.reduce((t, r) => t + r.bedrag, 0), m.omzetInvoiced + m.omzetOpen, 0.001)
  bijna(jan.reduce((t, r) => t + r.btw, 0), m.btwInvoiced + m.btwOpen, 0.001)
  assert.equal(jan.find((r) => r.id === 'f1')!.gefactureerd, true)
  assert.equal(jan.find((r) => r.id === 'f1')!.nummer, '2027-0018')
  assert.equal(jan.find((r) => r.id === 'r1')!.bron, 'recurring')
})

test('VVPR-bis: 30% tot het 3e boekjaar na de inbreng, dan 18%; € 100.000 winst geeft 56.000, 65.600 en 65.600', () => {
  const p = paramsVoor(2027)
  const nu = uitkeren(80000, 'vvpr_bis', p, { vvprNaInbreng: 0 })
  assert.equal(nu.tarief, 0.30)
  assert.equal(nu.later?.tarief, 0.18)
  assert.equal(nu.later?.naInbreng, 3)
  bijna(nu.later!.netto, 65600, 0.01)
  assert.equal(uitkeren(80000, 'vvpr_bis', p, { vvprNaInbreng: 3 }).later, undefined)
  bijna(uitkeren(80000, 'dividend', p).netto, 56000, 0.01)
  bijna(uitkeren(80000, 'liquidatiereserve', p).netto, 65600, 0.01)
})

test('minimumbezoldiging per aanslagjaar: 51.000 voor aanslagjaar 2027', () => {
  assert.equal(paramsVoorAanslagjaar(2027).venb.min_bezoldiging, 51000)
  assert.equal(paramsVoorAanslagjaar(2028).venb.min_bezoldiging, 53000)
})

test('voorwaarden voor 20%: starter = let op (eenmanszaak), boekjaar 5 met te laag loon = niet in orde', () => {
  const p = paramsVoor(2027), pv = paramsVoorAanslagjaar(2027)
  const plan = planJaar(2027, basisBj(20000), STANDAARD_PLAN, p, { boekjaarNr: 1, vandaag: '2026-12-24', pVenb: pv })
  const v1 = voorwaardenKmo(plan, STANDAARD_PLAN, pv, 1)
  assert.equal(v1.find((x) => x.key === 'loon')!.stand, 'let_op')
  assert.match(v1.find((x) => x.key === 'loon')!.uitleg, /eenmanszaak/)
  assert.equal(v1.find((x) => x.key === 'aandelen')!.stand, 'ok')
  assert.equal(v1.find((x) => x.key === 'klein')!.stand, 'ok')
  const v5 = voorwaardenKmo(plan, STANDAARD_PLAN, pv, 5)
  assert.equal(v5.find((x) => x.key === 'loon')!.stand, 'niet')
  const weinigAandelen = { ...STANDAARD_PLAN, vennoten: { ...STANDAARD_PLAN.vennoten, bram: { ...STANDAARD_PLAN.vennoten.bram, aandeel_pct: 0.1 }, marco: { ...STANDAARD_PLAN.vennoten.marco, aandeel_pct: 0.1 }, chiara: { ...STANDAARD_PLAN.vennoten.chiara, aandeel_pct: 0.1 } } }
  assert.equal(voorwaardenKmo(plan, weinigAandelen, pv, 1).find((x) => x.key === 'aandelen')!.stand, 'niet')
})

test('rekenmodule: privé + belastingen + wat in de BV blijft = de winst vóór lonen, en het voorstel is het beste', () => {
  const p = paramsVoor(2027), pv = paramsVoorAanslagjaar(2027)
  for (const route of ['dividend', 'vvpr_bis', 'liquidatiereserve', 'sparen'] as const) {
    const u = simuleer({ winstVoorLonen: 100000, nettoMaand: 1000, route, boekjaarNr: 1, vvprNaInbreng: 0 }, STANDAARD_PLAN, p, pv)
    assert.ok(u.haalbaar)
    bijna(u.prive + u.belasting.totaal + u.inBv, 100000, 1)
  }
  // 3 × € 2.000 netto kost meer dan € 100.000: niet haalbaar.
  assert.equal(simuleer({ winstVoorLonen: 100000, nettoMaand: 2000, route: 'dividend', boekjaarNr: 1, vvprNaInbreng: 0 }, STANDAARD_PLAN, p, pv).haalbaar, false)
  // Met twee vennoten met loon wel.
  assert.equal(simuleer({ winstVoorLonen: 100000, nettoMaand: 2000, route: 'dividend', boekjaarNr: 1, vvprNaInbreng: 0, metLoon: ['bram', 'marco'] }, STANDAARD_PLAN, p, pv).haalbaar, true)
  // Zonder loon: toch de minimumbijdrage.
  const nul = simuleer({ winstVoorLonen: 100000, nettoMaand: 0, route: 'dividend', boekjaarNr: 1, vvprNaInbreng: 0 }, STANDAARD_PLAN, p, pv)
  bijna(nul.perVennoot[0].minSociaal, p.sociaal.min_kwartaal * 4 * 1.0305, 0.01)
  const beste = besteSimulatie({ winstVoorLonen: 100000, boekjaarNr: 1, vvprNaInbreng: 0 }, ['dividend', 'vvpr_bis', 'liquidatiereserve'], STANDAARD_PLAN, p, pv)!
  for (const n of [0, 500, 1000, 1500]) for (const route of ['dividend', 'vvpr_bis', 'liquidatiereserve'] as const) {
    assert.ok(beste.prive >= simuleer({ winstVoorLonen: 100000, nettoMaand: n, route, boekjaarNr: 1, vvprNaInbreng: 0 }, STANDAARD_PLAN, p, pv).prive - 0.5)
  }
})
