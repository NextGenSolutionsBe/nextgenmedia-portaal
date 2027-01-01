// Onderneming in het buitenland (hier Nederland; de andere landen in btw-regels.test.ts): de btw is altijd verlegd (0%), ook als het scherm of het contract 21% zegt. Wat de klant al kreeg, blijft.
// Uitvoeren: npx tsx --test tests/btw-verlegd-nl.test.ts
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { btwVoorKlant, isBtwVerlegd } from '../lib/facturen/btw-klant'
import { postenVoorContract } from '../lib/facturatie/contract-plan'
/* eslint-disable @typescript-eslint/no-require-imports */
const { bereidFactuur } = require('../lib/facturen/factuur-server') as typeof import('../lib/facturen/factuur-server')

const NL = '11111111-1111-4111-8111-111111111111', BE = '22222222-2222-4222-8222-222222222222', F = '33333333-3333-4333-8333-333333333333'
const klant = (id: string, btw: string, land: string | null = null) => ({ id, company_name: 'Voorbeeld', btw_nummer: btw, adres_straat: 'Dorpsstraat 1', adres_postcode: '6041', adres_gemeente: 'Roermond', adres_land: land })
const wereld = (tabellen: Record<string, Rij[]> = {}) => metKolommen(nepDatabank({
  clients: [klant(NL, 'NL857398957B01'), klant(BE, 'BE0403170701', 'België')],
  invoices: [], invoice_lines: [], recurring_invoices: [], recurring_invoice_months: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], factuur_clearfacts: [], revenue_entries: [],
  // Het nummer werd vandaag al nagekeken in het Europese register.
  btw_controles: [{ nummer: 'NL857398957B01', geldig: true, gecontroleerd_op: new Date().toISOString(), raadpleging: 'WAPI123' }], ...tabellen,
}))
const regel = (btw: number) => ({ artikel: 'Social media', omschrijving: 'Social media', aantal: 1, eenheid: 'stuk', prijs_excl: 1247.5, btw_pct: btw, classificatie: 'dienst' })
const factuur = (client_id: string, extra: Rij = {}) => ({ id: F, client_id, invoice_date: '2027-01-31', invoice_month: '2027-01', description: 'Social media', amount_excl: 1247.5, vat_pct: 21, amount_incl: 1509.48, status: 'te_versturen', bedrijf: 'nextgenmedia', ...extra })
const lijn = { id: 'l1', invoice_id: F, volgnr: 1, ...regel(21) }

test('enkel een onderneming waarvan land en btw-nummer zeker zijn', () => {
  assert.equal(isBtwVerlegd({ btw: 'NL 8573.98.957.B01' }), true)
  assert.equal(isBtwVerlegd({ btw: 'NL857398957B01', land: 'Nederland' }), true)
  for (const k of [{ btw: null, land: 'Nederland' }, { btw: 'NL857398957', land: 'NL' }, { btw: 'BE0403170701' }, { btw: 'NL857398957B01', land: 'België' }, { btw: 'DE12345678' }, null]) assert.equal(isBtwVerlegd(k), false, JSON.stringify(k))
  assert.deepEqual([btwVoorKlant({ btw: 'NL857398957B01' }, 21), btwVoorKlant({ btw: 'BE0403170701' }, 21)], [0, 21])
})

test('nieuwe factuur en nieuwe maandreeks: 0% voor de Nederlandse klant, 21% voor de Belgische', async () => {
  for (const [id, pct, incl] of [[NL, 0, 1247.5], [BE, 21, 1509.48]] as const) {
    const db = wereld()
    const r = await roep(db, '', 'POST', { body: { action: 'aanmaken', client_id: id, invoice_date: '2027-01-31', description: 'Social media', vat_pct: 21, regels: [regel(21)], payment_term_days: 30 } })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const f = db.tabellen.invoices[0]
    assert.deepEqual([f.vat_pct, f.amount_excl, f.amount_incl, db.tabellen.invoice_lines[0].btw_pct], [pct, 1247.5, incl, pct])
    const m = await roep(db, '', 'POST', { body: { action: 'recurring', client_id: id, start_month: '2027-02', amount_excl: 1247.5, vat_pct: 21, lines: [regel(21)], description: 'Social media' } })
    assert.equal(m.status, 200, JSON.stringify(m.body))
    const reeks = db.tabellen.recurring_invoices[0]
    assert.deepEqual([reeks.vat_pct, reeks.amount_incl, db.tabellen.invoice_lines.find((l) => l.recurring_id)!.btw_pct], [pct, incl, pct])
  }
})

test('een open factuur aanpassen zet ze op 0%; een gefactureerde houdt haar btw', async () => {
  const open = wereld({ invoices: [factuur(NL)], invoice_lines: [lijn] })
  assert.equal((await roep(open, '/[id]', 'PATCH', { id: F, body: { vat_pct: 21, regels: [{ id: 'l1', ...regel(21) }] } })).status, 200)
  assert.deepEqual([open.tabellen.invoices[0].vat_pct, open.tabellen.invoices[0].amount_incl, open.tabellen.invoice_lines[0].btw_pct], [0, 1247.5, 0])
  const vertrokken = wereld({ invoices: [factuur(NL, { status: 'verstuurd', extern_factuurnummer: '2026-114' })], invoice_lines: [lijn] })
  await roep(vertrokken, '/[id]', 'PATCH', { id: F, body: { al_vertrokken: true, regels: [{ id: 'l1', ...regel(21) }] } })
  assert.deepEqual([vertrokken.tabellen.invoices[0].vat_pct, vertrokken.tabellen.invoice_lines[0].btw_pct], [21, 21])
})

test('Factuur maken: met 21% voor een Nederlands bedrijf kan niet, met 0% wel, en een gefactureerde blijft te bekijken', async () => {
  const maak = async (client: string, extra: Rij, btw = 21) => {
    const db = wereld({ invoices: [factuur(client, { vat_pct: btw, ...extra })], invoice_lines: [{ ...lijn, btw_pct: btw }] }), from = db.from.bind(db)
    // Nummers zoeken zonder op hoofdletters te letten: hier staat er nooit een ander met dat nummer.
    db.from = (t: string) => { const q = from(t); q.ilike = () => q.in('id', []); return q }
    const v = await bereidFactuur(db as never, { id: `inv:${F}`, veld: '2027-0030' })
    assert.ok('fouten' in v, JSON.stringify(v))
    return v
  }
  const fout = await maak(NL, {})
  assert.deepEqual([fout.verleggen, fout.fouten.some((f) => /Nederland: de btw is verlegd \(0%\)/.test(f)), fout.waarschuwingen.some((w) => /verlegd/.test(w))], [true, true, false])
  const goed = await maak(NL, {}, 0)
  assert.deepEqual([goed.verleggen, goed.fouten], [false, []])
  assert.match(goed.doc!.vermeldingen.join(' '), /Btw verlegd/)
  assert.match(goed.btw_controle ?? '', /raadpleging WAPI123/)
  const oud = await maak(NL, { status: 'verstuurd', extern_factuurnummer: '2026-114', sent_at: '2026-11-04T12:00:00Z' })
  assert.deepEqual([oud.verleggen, oud.fouten], [false, []])
  assert.equal((await maak(BE, {})).verleggen, false)
})

test('facturen uit het contract: 0%, ook als het contract 21% noemt', () => {
  const ai = { posten: [], btwPct: 21, moment: null, opmerkingen: [] } as never
  const c = { duration_type: 'eenmalig', contract_waarde_excl: 500 }
  assert.equal(postenVoorContract(c, ai, 'NL857398957B01').btwPct, 0)
  assert.equal(postenVoorContract(c, ai, 'BE0403170701').btwPct, 21)
})

const REEKS = '44444444-4444-4444-8444-444444444444'
const reeksWereld = (client_id: string, maand: Rij = {}, reeks: Rij = {}) => wereld({
  recurring_invoices: [{ id: REEKS, client_id, description: 'Beheer', amount_excl: 1000, vat_pct: 21, amount_incl: 1210, start_month: '2027-01', active: true, invoice_day: 'prev_last', ...reeks }],
  invoice_lines: [{ id: 'l1', recurring_id: REEKS, volgnr: 1, ...regel(21), prijs_excl: 1000 }],
  recurring_invoice_months: [
    { id: 'm1', recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 1000, vat_pct: 21, amount_incl: 1210, factuur_inhoud: { titel: 'x' } },
    { id: 'm2', recurring_id: REEKS, month: '2027-02', status: 'te_versturen', amount_excl: 1500, vat_pct: 21, amount_incl: 1815, ...maand },
  ],
})
const beeld = (db: ReturnType<typeof wereld>) => [db.tabellen.recurring_invoices[0].vat_pct, db.tabellen.invoice_lines[0].btw_pct, ...db.tabellen.recurring_invoice_months.map((m) => m.vat_pct)]

test('een reeks op 0% zetten neemt haar artikelen en open maanden met een eigen bedrag mee, ook in twee keer; een gefactureerde maand nooit', async () => {
  const db = reeksWereld(NL)
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: REEKS, body: { vat_pct: 21 } })).status, 200)
  assert.deepEqual(beeld(db), [0, 0, 21, 0])
  assert.equal(db.tabellen.recurring_invoice_months[1].amount_incl, 1500)
  // De reeks stond al op 0%, maar een artikel en een maand nog niet.
  const half = reeksWereld(NL, {}, { vat_pct: 0, amount_incl: 1000 })
  assert.equal((await roep(half, '/recurring/[id]', 'PATCH', { id: REEKS, body: { vat_pct: 0 } })).status, 200)
  assert.deepEqual(beeld(half), [0, 0, 21, 0])
  // Een Belgische klant verandert niet.
  const be = reeksWereld(BE)
  await roep(be, '/recurring/[id]', 'PATCH', { id: REEKS, body: { vat_pct: 21, amount_excl: 1100 } })
  assert.deepEqual(beeld(be), [21, 21, 21, 21])
})

test('een maand die al vertrok en nog niet gemarkeerd is: eerst markeren, dan pas de reeks op 0%', async () => {
  const db = reeksWereld(NL, {}, { vat_pct: 0, amount_incl: 1000 }), from = db.from.bind(db)
  db.tabellen.factuur_links = [{ id: 'f1', item_id: `rec:${REEKS}:2027-02`, nummer: '2027-0030', status: 'verstuurd' }]
  db.from = (t: string) => { const q = from(t); q.like = () => q; return q }
  const r = await roep(db, '/recurring/[id]', 'PATCH', { id: REEKS, body: { vat_pct: 0 } })
  assert.deepEqual([r.status, beeld(db)], [409, [0, 21, 21, 21]])
})

test('een reeks die naar een Nederlandse klant gaat, en een eigen bedrag voor één maand: 0%', async () => {
  const db = reeksWereld(BE)
  db.tabellen.recurring_invoice_months = []
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: REEKS, body: { client_id: NL } })).status, 200)
  assert.deepEqual([db.tabellen.recurring_invoices[0].vat_pct, db.tabellen.recurring_invoices[0].amount_incl, db.tabellen.invoice_lines[0].btw_pct], [0, 1000, 0])
  const r = await roep(db, '/planner', 'POST', { body: { actie: 'bedrag', id: `rec:${REEKS}:2027-03`, bedrag_excl: 1500, btw_pct: 21 } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(db.tabellen.recurring_invoice_months.map((m) => [m.month, m.vat_pct, m.amount_incl]), [['2027-03', 0, 1500]])
})

test('een gecrediteerde of geannuleerde factuur die de klant met btw kreeg, houdt die', async () => {
  for (const status of ['gecrediteerd', 'geannuleerd']) {
    const db = wereld({ invoices: [factuur(NL, { status, extern_factuurnummer: '2026-114' })], invoice_lines: [lijn] })
    await roep(db, '/[id]', 'PATCH', { id: F, body: { note: 'Gebeld', vat_pct: 21, regels: [{ id: 'l1', ...regel(21) }] } })
    assert.deepEqual([db.tabellen.invoices[0].vat_pct, db.tabellen.invoice_lines[0].btw_pct], [21, 21], status)
  }
})
