/**
 * Boekhouding & Fiscaal: ook een gefactureerde maand van een reeks (hosting, maandcontract)
 * krijgt de taak "Betaling opvolgen", niet enkel de gewone facturen.
 * Uitvoeren: npx tsx --test tests/fiscaal-reeksmaand.test.ts
 */
import { KLANT, KLANT2, U, dag, wereld, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MODULE_START, factuurOpvolging, leesInstellingen, plusDagen } from '../lib/fiscaal/model'
import { billingDateFor } from '../lib/invoices'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { synchroniseer } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')

const HOSTING = U(200), KORT = U(201), FACTUUR = U(202)
const maand = (id: number, recurring_id: string, factuurdag: string | null, extra: Rij = {}): Rij => ({
  id: U(id), recurring_id, month: (factuurdag ?? dag(0)).slice(0, 7), status: 'verstuurd', billing_date: factuurdag, amount_excl: 100, vat_pct: 21, amount_incl: 121,
  extern_factuurnummer: `2027-0${id}`, invoice_id: null, betaald_op: null, verwijderd_op: null, ...extra,
})
const metMaanden = (maanden: Rij[]): Db => wereld({
  recurring_invoices: [
    { id: HOSTING, client_id: KLANT, payment_term_days: null, invoice_day: 'last', amount_incl: 60.5 },
    { id: KORT, client_id: KLANT2, payment_term_days: 14, invoice_day: 'first', amount_incl: 242 },
  ],
  recurring_invoice_months: maanden, invoices: [], fiscale_taken: [],
})
const opvolging = (db: Db) => db.tabellen.fiscale_taken.filter((t) => t.sleutel.startsWith('factuur:')).sort((a, b) => a.sleutel.localeCompare(b.sleutel))

test('een gefactureerde maand die vervalt, krijgt een eigen opvolgtaak, naast de gewone facturen', async () => {
  const db = metMaanden([maand(210, HOSTING, dag(-30)), maand(211, KORT, dag(-14), { amount_incl: null })])
  db.tabellen.invoices.push({ id: FACTUUR, extern_factuurnummer: '2027-0100', due_date: dag(0), invoice_date: dag(-30), amount_incl: 1210, client_id: KLANT, status: 'verstuurd' })
  assert.deepEqual((await synchroniseer(db as never)).fouten, [])
  const [gewoon, hosting, kort] = opvolging(db)
  assert.deepEqual([gewoon.sleutel, gewoon.factuur_id], [`factuur:${FACTUUR}`, FACTUUR])
  // Geen verzonnen factuur-id: in de databank is dat een verwijzing naar een factuur.
  assert.deepEqual([hosting.sleutel, hosting.factuur_id], [`factuur:reeks:${HOSTING}:${dag(-30).slice(0, 7)}`, null])
  assert.deepEqual([hosting.titel, hosting.bron, hosting.soort, hosting.status], ['Betaling opvolgen: Klant A · 2027-0210', 'factuur', 'opvolging', 'openstaand'])
  assert.deepEqual([hosting.startdatum, hosting.interne_deadline], [dag(0), dag(0)])
  assert.match(hosting.uitleg, /€\s?121,00 incl\. btw/)
  // De betaaltermijn van de reeks telt, en zonder eigen bedrag het bedrag van de reeks.
  assert.deepEqual([kort.sleutel, kort.startdatum], [`factuur:reeks:${KORT}:${dag(-14).slice(0, 7)}`, dag(0)])
  assert.match(kort.uitleg, /€\s?242,00 incl\. btw/)
  // Nog een ronde: geen tweede taak, niets gewijzigd.
  const vooraf = structuredClone(opvolging(db))
  const r = await synchroniseer(db as never)
  assert.deepEqual([r.nieuw, r.bijgewerkt], [0, 0])
  assert.deepEqual(opvolging(db), vooraf)
})

test('geen opvolgtaak voor wat betaald, weg, nog te factureren of nog niet vervallen is, of een eigen factuur heeft', async () => {
  const db = metMaanden([
    maand(220, HOSTING, dag(-30), { betaald_op: dag(-1) }),
    maand(221, HOSTING, dag(-30), { verwijderd_op: '2026-12-26T10:00:00Z' }),
    maand(222, HOSTING, dag(-30), { status: 'te_versturen' }),
    maand(223, HOSTING, dag(-30), { status: 'geannuleerd' }),
    maand(224, HOSTING, dag(-30), { invoice_id: FACTUUR }),
    maand(225, HOSTING, dag(-29)),
    maand(226, HOSTING, plusDagen(MODULE_START, -31)),
    maand(227, U(999), dag(-30)),
  ])
  await synchroniseer(db as never)
  assert.deepEqual(opvolging(db), [])
})

test('kreeg de reeks daarna een andere betaaltermijn, dan geldt die van op de factuur', async () => {
  const kopie = (betaaltermijn: number) => ({ factuur_inhoud: { titel: 'Hosting', regels: [], klant_referentie: null, betaaltermijn, mededeling: null } })
  // De reeks staat nu op 14 dagen: de klant had er 30, en is op dag 20 dus nog niet te laat.
  const db = metMaanden([maand(250, KORT, dag(-20), kopie(30)), maand(251, HOSTING, dag(-15), kopie(14))])
  await synchroniseer(db as never)
  assert.deepEqual(opvolging(db).map((t) => [t.sleutel, t.startdatum]), [[`factuur:reeks:${HOSTING}:${dag(-15).slice(0, 7)}`, dag(-1)]])
})

test('zonder eigen factuurdatum geldt de factuurdag van de reeks', async () => {
  const db = metMaanden([maand(230, KORT, null, { month: '2027-01' })])
  // Vervalt op 15 januari 2027 (de 1ste + 14 dagen): pas vanaf dan een taak.
  await synchroniseer(db as never)
  assert.deepEqual(opvolging(db).map((t) => t.startdatum), dag(0) < '2027-01-15' ? [] : [plusDagen(billingDateFor('2027-01', 'first'), 14)])
})

test('kunnen de maanden even niet gelezen worden, dan krijgen de gewone facturen toch hun taak', async () => {
  const db = metMaanden([maand(240, HOSTING, dag(-30))])
  db.tabellen.invoices.push({ id: FACTUUR, extern_factuurnummer: '2027-0100', due_date: dag(0), invoice_date: dag(-30), amount_incl: 1210, client_id: KLANT, status: 'verstuurd' })
  db.fout = (t, s) => (t === 'recurring_invoice_months' && s === 'select' ? 'canceling statement due to statement timeout' : undefined)
  await synchroniseer(db as never)
  assert.deepEqual(opvolging(db).map((t) => t.sleutel), [`factuur:${FACTUUR}`])
  db.fout = null
  await synchroniseer(db as never)
  assert.equal(opvolging(db).length, 2)
})

test('regels: een gewone factuur houdt haar verwijzing', () => {
  const f = { id: FACTUUR, nummer: '2027-0100', klant: 'Klant A', vervaldag: '2027-01-10', factuurdatum: '2026-12-11', bedrag_incl: 121 }
  assert.equal(factuurOpvolging(f, '2027-01-10', leesInstellingen({})).factuur_id, FACTUUR)
})
