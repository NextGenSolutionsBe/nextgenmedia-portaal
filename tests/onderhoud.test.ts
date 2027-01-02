// Onderhoud bij een contract: één factuur per maand, in volgorde, en verschuift de start dan schuift alles wat openstaat mee.
// Uitvoeren: npx tsx --test tests/onderhoud.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isOnderhoudTekst, isOnderhoudReeks, laatOnderhoudWachten, schuifPlan, schuifTekst, schuifLos, komendeDatums, eersteOpen, overlapt, zelfdeOnderhoud, type OnderhoudMaand, type SchuifInvoer } from '../lib/facturatie/onderhoud'
import { maakPlan, type PlanPost } from '../lib/facturatie/contract-plan'
import { eindVoorReeks } from '../lib/contracten/aflettering'

const m = (maand: string, stand: OnderhoudMaand['stand'] = 'open', factuur: string | null = null, datum: string | null = null): OnderhoudMaand => ({ id: `r-${maand}`, maand, stand, datum, factuur })
const plan = (i: Partial<SchuifInvoer> & { naar: string }) => { const r = schuifPlan({ start: '2026-11', eind: null, maanden: [], ...i }); if ('fout' in r) throw new Error(r.fout); return r.plan }
const fout = (i: Partial<SchuifInvoer> & { naar: string }) => { const r = schuifPlan({ start: '2026-11', eind: null, maanden: [], ...i }); return 'fout' in r ? r.fout : null }

test('wat onderhoud is, en wat niet', () => {
  for (const t of ['Maandelijkse onderhoud shopify website', 'Hosting Q1 2027', 'Website-beheer', 'Beheer van de webshop', 'Technisch beheer']) assert.ok(isOnderhoudTekst(t), t)
  for (const t of ['Beheer van de sociale media', 'Website', 'Shopify-webshop', 'Advertentiebeheer', null, '']) assert.ok(!isOnderhoudTekst(t), String(t))
  assert.ok(isOnderhoudReeks({ soort: 'onderhoud', description: 'Zorgpakket' }))
})

test('drie facturen die samen in januari stonden, staan vanaf februari één per maand', () => {
  const maanden = [m('2026-11', 'open', 'a', '2027-01-04'), m('2026-12', 'open', 'b', '2027-01-04'), m('2027-01', 'open', null, '2027-01-04')]
  const p = plan({ maanden, naar: '2027-02' })
  assert.deepEqual([p.start, p.eind, p.delta], ['2027-02', null, 3])
  assert.deepEqual(p.rijen.map((r) => [r.maand, r.datum, r.factuur]), [['2027-02', '2027-02-28', 'a'], ['2027-03', '2027-03-31', 'b'], ['2027-04', '2027-04-30', null]])
  const na = { start: p.start, eind: p.eind, maanden: p.rijen.map((r) => m(r.maand, 'open', r.factuur, r.datum)) }
  assert.deepEqual(komendeDatums(na).map((k) => k.datum), ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30', '2027-07-31'])
})

test('dezelfde start nog eens kiezen zet gestapelde facturen terug op hun eigen maand', () => {
  const p = plan({ start: '2027-02', maanden: [m('2027-02', 'open', 'a', '2027-02-28'), m('2027-03', 'open', 'b', '2027-02-28')], naar: '2027-02' })
  assert.deepEqual(p.rijen.map((r) => [r.maand, r.datum]), [['2027-03', '2027-03-31']])
  // Een eigen dag binnen de juiste maand blijft.
  assert.deepEqual(plan({ start: '2027-02', maanden: [m('2027-02', 'open', 'a', '2027-02-15')], naar: '2027-02' }).rijen, [])
})

test('wat al gefactureerd is blijft staan, en de start kan er niet voor', () => {
  const maanden = [m('2026-11', 'vast', 'a', '2026-11-30'), m('2026-12', 'open', 'b', '2026-12-31')]
  const p = plan({ maanden, naar: '2027-03' })
  assert.deepEqual([p.start, p.delta, p.rijen.map((r) => r.id)], ['2027-03', 3, ['r-2026-12']])
  assert.match(fout({ maanden, naar: '2026-11' })!, /november 2026 is al gefactureerd/)
  assert.equal(eersteOpen({ start: '2026-11', eind: '2026-11', maanden }), null)
})

test('een vaste looptijd schuift mee, tenzij je zelf een einde kiest', () => {
  assert.equal(plan({ eind: '2027-10', naar: '2027-02' }).eind, '2028-01')
  assert.equal(plan({ eind: '2027-10', naar: '2027-02', nieuwEind: '2027-12' }).eind, '2027-12')
  assert.equal(plan({ eind: '2027-10', naar: '2027-02', nieuwEind: null }).eind, null)
  assert.match(fout({ naar: '2027-02', nieuwEind: '2027-01' })!, /einde ligt vóór/)
  assert.match(fout({ maanden: [m('2026-11', 'open', 'a'), m('2026-12', 'open', 'b')], naar: '2027-02', nieuwEind: '2027-02' })!, /maart 2027 staat al klaar/)
})

test('één factuur naar een andere maand: de volgende schuiven mee, nooit twee in één maand', () => {
  const basis = { start: '2027-02', maanden: [m('2027-02', 'open', 'a', '2027-02-28'), m('2027-03', 'open', 'b', '2027-03-31')] }
  const p = plan({ ...basis, vanaf: '2027-03', naar: '2027-05', datum: '2027-05-12' })
  assert.deepEqual([p.start, p.rijen.map((r) => [r.maand, r.datum]), p.overslaan], ['2027-02', [['2027-05', '2027-05-12']], ['2027-03', '2027-04']])
  assert.match(fout({ ...basis, vanaf: '2027-03', naar: '2027-02' })!, /In februari 2027 staat al een onderhoudsfactuur/)
  // Ongedaan maken: terug naar maart, de lege maanden zijn weer gewone maanden.
  const na = [m('2027-02', 'open', 'a', '2027-02-28'), m('2027-03', 'weg'), m('2027-04', 'weg'), m('2027-05', 'open', 'b', '2027-05-12')]
  const terug = plan({ start: '2027-02', maanden: na, vanaf: '2027-05', naar: '2027-03', datum: '2027-03-31' })
  assert.deepEqual([terug.rijen.map((r) => [r.maand, r.datum]), terug.wegMarkering, terug.overslaan], [[['2027-03', '2027-03-31']], ['r-2027-03', 'r-2027-04'], []])
  // De eerste factuur verzetten is de start verzetten.
  assert.deepEqual([plan({ ...basis, vanaf: '2027-02', naar: '2027-03' }).start, plan({ ...basis, vanaf: '2027-02', naar: '2027-03' }).overslaan], ['2027-03', []])
})

test('een maand zonder eigen rij krijgt de dag die je koos', () => {
  const p = plan({ start: '2027-02', maanden: [], vanaf: '2027-04', naar: '2027-06', datum: '2027-06-12' })
  assert.deepEqual([p.rijen, p.overslaan], [[{ id: null, van: '2027-04', maand: '2027-06', datum: '2027-06-12', factuur: null }], ['2027-04', '2027-05']])
})

test('hetzelfde onderhoud loopt maar één keer, hosting en onderhoud mogen naast elkaar', () => {
  const o = (naam: string, bedrag: number) => ({ naam, bedrag })
  assert.ok(zelfdeOnderhoud(o('Onderhoud website', 145), o('Maandelijkse onderhoud shopify website', 200)))
  assert.ok(zelfdeOnderhoud(o('Zorgpakket', 145), o('Onderhoud', 145)))
  assert.ok(!zelfdeOnderhoud(o('Hosting', 30), o('Onderhoud website', 65)))
})

test('periodes in titels en losse facturen schuiven mee', () => {
  assert.equal(schuifTekst('Hosting Q1 2027', 3, { van: '2027-01-01', tot: '2027-03-31' }), 'Hosting Q2 2027')
  assert.equal(schuifTekst('Hosting Q1 2027', 1, { van: '2027-01-01', tot: '2027-03-31' }), 'Hosting februari – april 2027')
  assert.equal(schuifTekst('Onderhoud voor de periode december 2026.', 2), 'Onderhoud voor de periode februari 2027.')
  const los = schuifLos([{ id: 'b', datum: '2028-06-30' }, { id: 'a', datum: '2027-06-30', van: '2027-06-01', tot: '2028-05-31' }], '2027-09')
  assert.deepEqual(los.rijen.map((r) => [r.id, r.datum, r.van, r.tot]), [['a', '2027-09-30', '2027-09-01', '2028-08-31'], ['b', '2028-09-30', null, null]])
})

test('overlappende looptijden', () => {
  assert.ok(overlapt({ start: '2027-01', eind: null }, { start: '2028-01', eind: null }))
  assert.ok(!overlapt({ start: '2027-01', eind: '2027-06' }, { start: '2027-07', eind: null }))
})

const post = (d: Partial<PlanPost>): PlanPost => ({ naam: 'Website', soort: 'eenmalig', frequentie: 'eenmalig', bedrag: 1000, perioden: 1, start: '2026-10-01', inbegrepen: [], ...d })
const ond = post({ naam: 'Onderhoud website', soort: 'terugkerend', frequentie: 'maandelijks', bedrag: 145, perioden: null })

test('onderhoud naast een website plant de app niet vanzelf; enkel onderhoud wel', () => {
  const p = maakPlan({ contractTitel: 'x', getekendOp: '2026-10-09', posten: laatOnderhoudWachten([post({}), ond]), btwPct: 21, moment: 'eerste' })
  assert.deepEqual([p.facturen.length, p.totaal, p.onderhoud?.map((o) => o.naam), p.ontbreekt], [1, 1000, ['Onderhoud website'], []])
  assert.ok(p.opmerkingen.some((o) => /Onderhoud website staat ook in het contract \(€ 145 maandelijks\)/.test(o)))
  assert.equal(maakPlan({ contractTitel: 'x', getekendOp: null, posten: laatOnderhoudWachten([ond]), btwPct: 21, moment: 'eerste' }).facturen.length, 12)
  assert.equal(laatOnderhoudWachten([post({ naam: 'Sociale media', soort: 'terugkerend', frequentie: 'maandelijks' }), ond]).some((x) => x.wacht), false)
})

test('onderhoud dat later start telt even veel maanden bij het contract', () => {
  const r = { id: 'x', contract_id: 'c', description: 'Onderhoud website', start_month: '2027-02', end_month: null, amount_excl: 145 }
  const c = { start_date: '2026-10-01', end_date: '2027-10-01' }
  assert.equal(eindVoorReeks(r, [], c), '2028-01')
  assert.equal(eindVoorReeks(r, [{ recurring_id: 'x', month: '2026-12', status: 'verstuurd' }], c), '2027-12')
  assert.equal(eindVoorReeks({ ...r, description: 'Sociale media' }, [], c), '2027-09')
})
