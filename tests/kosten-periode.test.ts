/**
 * Interne kosten bij facturen tellen één keer, en in de juiste periode: het kostenrapport telt enkel de
 * maanden van de gekozen periode, en een maand van een reeks met een eigen factuur telt via die factuur.
 * Draaien: npx tsx --test tests/kosten-periode.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const { laadKosten } = require('../lib/boekhouding/server') as typeof import('../lib/boekhouding/server')
const { directeKostenPerJaar, laadFactuurMetKosten } = require('../lib/facturen/kosten-data') as typeof import('../lib/facturen/kosten-data')

const REEKS = '22222222-2222-4222-8222-222222222222', KLANT = '33333333-3333-4333-8333-333333333333'
const factuur = (id: string, maand: string, d: Rij = {}): Rij => ({ id, kind: 'client', status: 'verstuurd', invoice_month: maand, amount_excl: 5000, vat_pct: 21, amount_incl: 6050, client_id: KLANT, contract_id: null, gebundeld_in: null, ...d })
const kost = (id: string, bedrag: number, d: Rij): Rij => ({ id, status: 'actief', omschrijving: 'Videograaf', kostprijs_excl: bedrag, invoice_id: null, recurring_id: null, maand: null, line_id: null, ...d })
const reeks = (d: Rij = {}): Rij => ({ id: REEKS, client_id: KLANT, description: 'Beheer', amount_excl: 500, vat_pct: 21, amount_incl: 605, start_month: '2026-10', end_month: '2026-12', active: true, invoice_day: 'last', ...d })
const maand = (month: string, d: Rij = {}): Rij => ({ id: month, recurring_id: REEKS, month, status: 'te_versturen', invoice_id: null, verwijderd_op: null, ...d })
const wereld = (t: Record<string, Rij[]>) => metKolommen(nepDatabank({ clients: [{ id: KLANT }], ...t }))

// ── Het kostenrapport per periode ────────────────────────────────────────────

const metJaar = () => {
  const per: [string, number][] = [['2026-07', 3000], ['2026-10', 850], ['2026-11', 275], ['2026-12', 50], ['2027-01', 40]]
  return wereld({ invoices: per.map(([m]) => factuur(`f${m}`, m)), invoice_costs: per.map(([m, b]) => kost(`k${m}`, b, { invoice_id: `f${m}` })) })
}
const rapport = async (van: string, tot: string) => {
  const { regels, waarschuwingen } = await laadKosten(metJaar() as never, van, tot)
  assert.deepEqual(waarschuwingen, [])
  return regels.map((r) => [r.datum, r.bedrag_excl]).sort()
}

test('één maand, een kwartaal of een heel jaar: enkel de kosten van die maanden', async () => {
  assert.deepEqual(await rapport('2026-11-01', '2026-11-30'), [['2026-11-01', 275]])
  assert.deepEqual(await rapport('2026-12-01', '2026-12-31'), [['2026-12-01', 50]])
  assert.deepEqual(await rapport('2026-10-01', '2026-12-31'), [['2026-10-01', 850], ['2026-11-01', 275], ['2026-12-01', 50]])
  assert.deepEqual((await rapport('2026-01-01', '2026-12-31')).map((r) => r[1]), [3000, 850, 275, 50])
  assert.deepEqual(await rapport('2026-08-01', '2026-09-30'), [])
})

test('begint de periode midden in een maand, dan telt die maand mee; een periode over twee jaar telt elk jaar één keer', async () => {
  assert.deepEqual(await rapport('2026-11-15', '2026-12-20'), [['2026-11-15', 275], ['2026-12-01', 50]])
  assert.deepEqual(await rapport('2026-12-10', '2027-01-31'), [['2026-12-10', 50], ['2027-01-01', 40]])
})

// ── Een maand van een reeks met een eigen factuur ────────────────────────────

test('een maand met een eigen factuur telt één keer, een weggehaalde maand niet', async () => {
  const db = wereld({
    recurring_invoices: [reeks()],
    recurring_invoice_months: [maand('2026-11', { invoice_id: 'eigen' }), maand('2026-12', { verwijderd_op: '2026-12-01T10:00:00Z' })],
    invoices: [factuur('eigen', '2026-11', { amount_excl: 500, amount_incl: 605 })],
    invoice_costs: [kost('k1', 20, { recurring_id: REEKS, maand: '2026-10' }), kost('k2', 120, { invoice_id: 'eigen' }), kost('k3', 30, { recurring_id: REEKS, maand: '2026-12' })],
  })
  const j = await directeKostenPerJaar(db as never, 2026)
  assert.deepEqual(j.omzetPerMaand.slice(9), [500, 500, 0])
  assert.deepEqual(j.perMaand.slice(9), [20, 120, 0])
  assert.equal(j.aantalFacturen, 2)
})

test('wat al gefactureerd is, blijft tellen als de reeks later korter werd', async () => {
  const db = wereld({ recurring_invoices: [reeks({ end_month: '2026-10' })], recurring_invoice_months: [maand('2026-11', { status: 'verstuurd' })], invoices: [] })
  assert.deepEqual((await directeKostenPerJaar(db as never, 2026)).omzetPerMaand.slice(9), [500, 500, 0])
})

test('een maand van een reeks telt met haar kost in de maand van haar factuurdatum, in precies één jaar', async () => {
  // Januari wordt op 31 december gefactureerd; maart staat met de hand op 30 april, juni op 1 juli van het jaar erna.
  const db = wereld({
    recurring_invoices: [reeks({ start_month: '2027-01', end_month: '2027-12', invoice_day: 'prev_last' })],
    recurring_invoice_months: [maand('2027-03', { billing_date: '2027-04-30' }), maand('2027-06', { billing_date: '2028-07-01' })],
    invoices: [], invoice_costs: [kost('k1', 400, { recurring_id: REEKS, maand: '2027-01' }), kost('k2', 30, { recurring_id: REEKS, maand: '2027-03' })],
  })
  const [j26, j27, j28] = await Promise.all([2026, 2027, 2028].map((y) => directeKostenPerJaar(db as never, y)))
  assert.deepEqual([j26.omzetPerMaand[11], j26.perMaand[11], j26.totaal], [500, 400, 400])
  // April telt mei (vooraf) en de verzette maart; mei telt niets meer (juni verhuisde naar 2028); december 2027 is de maand van januari 2028: geen.
  assert.deepEqual(j27.omzetPerMaand, [500, 0, 500, 1000, 0, 500, 500, 500, 500, 500, 500, 0])
  assert.deepEqual([j27.perMaand[3], j27.totaal], [30, 30])
  assert.deepEqual([j28.omzetPerMaand[6], j28.aantalFacturen], [500, 1])
  assert.equal([j26, j27, j28].reduce((t, j) => t + j.aantalFacturen, 0), 12)
  const { regels } = await laadKosten(db as never, '2026-12-01', '2027-12-31')
  assert.deepEqual(regels.map((r) => [r.datum, r.bedrag_excl]).sort(), [['2026-12-01', 400], ['2027-04-01', 30]])
})

/** Eigen artikelen voor november: de maand wordt een eigen factuur. */
const maakEigen = (db: Db) => roep(db, '', 'POST', { body: {
  action: 'aanmaken', client_id: KLANT, invoice_date: '2026-11-30', payment_term_days: 30, description: 'Beheer november',
  regels: [{ artikel: 'Beheer', aantal: 1, prijs_excl: 500, btw_pct: 21 }], recurring_maand: { recurring_id: REEKS, maand: '2026-11' },
} })
const metReeks = () => wereld({
  recurring_invoices: [reeks()], recurring_invoice_months: [], invoices: [],
  invoice_lines: [{ id: 'l1', recurring_id: REEKS, invoice_id: null, volgnr: 1, omschrijving: 'Beheer', aantal: 1, prijs_excl: 500, btw_pct: 21 }],
  invoice_costs: [kost('k10', 20, { recurring_id: REEKS, maand: '2026-10' }), kost('k11', 120, { recurring_id: REEKS, maand: '2026-11', line_id: 'l1' })],
})

test('wordt een maand een eigen factuur, dan verhuizen de interne kosten van die maand mee', async () => {
  const db = metReeks()
  const r = await maakEigen(db)
  assert.deepEqual([r.status, r.body.warning ?? null], [200, null])
  const k = (id: string) => db.tabellen.invoice_costs.find((x) => x.id === id)!
  assert.deepEqual([k('k11').invoice_id, k('k11').recurring_id, k('k11').maand, k('k11').line_id], [r.body.id, null, null, null])
  assert.deepEqual([k('k10').invoice_id, k('k10').recurring_id, k('k10').maand], [null, REEKS, '2026-10'], 'een andere maand blijft bij de reeks')
  // De databank weigert een kost die aan een factuur én aan een reeks hangt.
  for (const x of db.tabellen.invoice_costs) assert.equal(Number(!!x.invoice_id) + Number(!!x.recurring_id), 1)
  const f = (await laadFactuurMetKosten(db as never, { invoice_id: r.body.id }))!
  assert.deepEqual([f.berekend.directeKosten, f.berekend.winst], [120, 380])
  const j = await directeKostenPerJaar(db as never, 2026)
  assert.deepEqual([j.omzetPerMaand[10], j.perMaand[10]], [500, 120])
})

test('lukt het verhuizen van de kosten niet, dan staat de factuur er en zegt de app het', async () => {
  const db = metReeks()
  db.fout = (t, s) => (t === 'invoice_costs' && s === 'update' ? 'even niet bereikbaar' : undefined)
  const r = await maakEigen(db)
  assert.equal(r.status, 200)
  assert.match(r.body.warning, /interne kosten/i)
  assert.equal(db.tabellen.invoices.length, 1)
  assert.equal(db.tabellen.recurring_invoice_months[0].invoice_id, r.body.id)
})

test('een maand krijgt nooit een tweede factuur, ook niet als de app even niet kan nakijken of er al een is', async () => {
  const db = metReeks()
  const eerste = await maakEigen(db)
  assert.equal((await maakEigen(db)).status, 409)
  db.schrijf = []
  db.fout = (t, s) => (t === 'recurring_invoice_months' && s === 'select' ? 'even niet bereikbaar' : undefined)
  assert.equal((await maakEigen(db)).status, 400)
  assert.deepEqual(db.schrijf, [])
  assert.deepEqual([db.tabellen.invoices.length, db.tabellen.recurring_invoice_months[0].invoice_id], [1, eerste.body.id])
})

test('een maand die al gefactureerd is, wordt geen nieuwe factuur (ook met een oude status)', async () => {
  for (const status of ['verstuurd', 'gefactureerd', 'betaald']) {
    const db = metReeks()
    db.tabellen.recurring_invoice_months.push(maand('2026-11', { status }))
    assert.equal((await maakEigen(db)).status, 409, status)
    assert.deepEqual(db.schrijf, [])
  }
})
