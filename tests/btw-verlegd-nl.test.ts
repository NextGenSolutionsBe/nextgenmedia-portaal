// Nederlands bedrijf: de btw is altijd verlegd (0%), ook als het scherm of het contract 21% zegt. Wat de klant al kreeg, blijft.
// Uitvoeren: npx tsx --test tests/btw-verlegd-nl.test.ts
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { btwVoorKlant, isBtwVerlegd } from '../lib/facturen/btw-klant'
import { postenVoorContract } from '../lib/facturatie/contract-plan'
/* eslint-disable @typescript-eslint/no-require-imports */
const { bereidFactuur, BTW_VERLEGGEN } = require('../lib/facturen/factuur-server') as typeof import('../lib/facturen/factuur-server')

const NL = '11111111-1111-4111-8111-111111111111', BE = '22222222-2222-4222-8222-222222222222', F = '33333333-3333-4333-8333-333333333333'
const klant = (id: string, btw: string, land: string | null = null) => ({ id, company_name: 'Voorbeeld', btw_nummer: btw, adres_straat: 'Dorpsstraat 1', adres_postcode: '6041', adres_gemeente: 'Roermond', adres_land: land })
const wereld = (tabellen: Record<string, Rij[]> = {}) => metKolommen(nepDatabank({
  clients: [klant(NL, 'NL857398957B01'), klant(BE, 'BE0403170701', 'België')],
  invoices: [], invoice_lines: [], recurring_invoices: [], recurring_invoice_months: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], factuur_clearfacts: [], revenue_entries: [], ...tabellen,
}))
const regel = (btw: number) => ({ artikel: 'Social media', omschrijving: 'Social media', aantal: 1, eenheid: 'stuk', prijs_excl: 1247.5, btw_pct: btw, classificatie: 'dienst' })
const factuur = (client_id: string, extra: Rij = {}) => ({ id: F, client_id, invoice_date: '2027-01-31', invoice_month: '2027-01', description: 'Social media', amount_excl: 1247.5, vat_pct: 21, amount_incl: 1509.48, status: 'te_versturen', bedrijf: 'nextgenmedia', ...extra })
const lijn = { id: 'l1', invoice_id: F, volgnr: 1, ...regel(21) }

test('enkel een Nederlands bedrijf met een volledig Nederlands btw-nummer', () => {
  assert.equal(isBtwVerlegd({ btw: 'NL 8573.98.957.B01' }), true)
  assert.equal(isBtwVerlegd({ btw: 'NL857398957B01', land: 'Nederland' }), true)
  for (const k of [{ btw: null, land: 'Nederland' }, { btw: 'NL857398957', land: 'NL' }, { btw: 'BE0403170701' }, { btw: 'NL857398957B01', land: 'België' }, { btw: 'DE123456789' }, null]) assert.equal(isBtwVerlegd(k), false, JSON.stringify(k))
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
  assert.deepEqual([fout.verleggen, fout.fouten.includes(BTW_VERLEGGEN), fout.waarschuwingen.some((w) => /verlegd/.test(w))], [true, true, false])
  const goed = await maak(NL, {}, 0)
  assert.deepEqual([goed.verleggen, goed.fouten], [false, []])
  assert.match(goed.doc!.vermeldingen.join(' '), /Btw verlegd/)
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
