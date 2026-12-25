// Facturen van een contract terwijl de databank hapert: nooit een tweede factuur, reeks of vermindering, en nooit
// een melding dat iets bewaard is terwijl er een stuk van ontbreekt.
// Uitvoeren: npx tsx --test tests/contract-facturen-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen } from './hulp-factuurroutes'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CID = uuid(1), KLANT = uuid(2), FACTUUR = uuid(3), REGEL = uuid(4), ANDERE = uuid(5), WIJZIGING = uuid(6)
const wie = { userId: 'u', email: ['jan', 'voorbeeld.test'].join('@'), naam: 'Jan' }

let db: ReturnType<typeof nepDatabank>
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/instellingen/laden': { magIk: async () => wie },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contracten/aflettering-server': { laadAflettering: async () => new Map() },
  '@/lib/facturatie/uren-item-server': { urenItemZelfAangepast: async () => undefined },
  '@/lib/contracten/waarde-voorstel-server': { maakWaardeVoorstel: async () => ({}), voorstelVan: () => null },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const vorige = M._load
M._load = function (req, ouder, main) { return req in NEP ? NEP[req] : vorige.call(this, req, ouder, main) }
const { POST } = require('../app/api/admin/contracts/[id]/facturatie/route') as typeof import('../app/api/admin/contracts/[id]/facturatie/route')
const { planFacturenUitContract } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')

const roep = async (body: object) => {
  const r = await POST(new NextRequest('http://app.test/x', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: CID }) })
  return { status: r.status, body: await r.json() as any }
}
/** Eén vraag die mislukt: de hoeveelste keer (vanaf 1), of altijd. */
const mis = (welke: string, keer = 0) => { let n = 0; db.fout = (t, s) => (`${t}.${s}` === welke && (!keer || ++n === keer) ? 'canceling statement due to statement timeout' : undefined) }

beforeEach(() => {
  db = metKolommen(nepDatabank({
    contracts: [{ id: CID, title: 'Social media', client_id: KLANT, service_slug: null }],
    clients: [{ id: KLANT, company_name: 'Bakkerij' }],
    invoices: [], invoice_lines: [], recurring_invoices: [], contract_waarde_wijzigingen: [], invoice_wijzigingen: [],
  }))
})
const factuur = (r: Rij = {}) => db.tabellen.invoices.push({ id: FACTUUR, contract_id: CID, client_id: KLANT, amount_excl: 300, contract_bedrag_excl: 300, status: 'te_versturen', ...r })
const REEKS = { action: 'reeks', type: 'meerdere', aantal: 3, bedrag_excl: 500, start_datum: '2027-01-31', omschrijving: 'Beheer' }
const MAAND = { action: 'reeks', type: 'maandelijks', aantal: null, bedrag_excl: 500, start_datum: '2027-01-31', omschrijving: 'Beheer', beschrijving: 'Socialmediabeheer voor januari 2027' }

test('reeks facturen: niet te zien wat er al staat = niets maken; daarna komt elke factuur er één keer', async () => {
  mis('invoices.select', 1)
  assert.equal((await roep(REEKS)).status, 400)
  assert.equal(db.tabellen.invoices.length, 0)
  db.fout = null
  const r = await roep(REEKS)
  assert.deepEqual([r.body.aangemaakt, r.body.facturen.length], [3, 3])
  mis('invoices.select', 1)
  assert.equal((await roep(REEKS)).status, 400)
  assert.equal(db.tabellen.invoices.length, 3)
  db.fout = null
  assert.deepEqual([(await roep(REEKS)).body.overgeslagen, db.tabellen.invoices.length], [3, 3])
})

test('reeks facturen: lukt een regel niet, dan blijft er geen factuur zonder regels achter en maakt opnieuw proberen de rest', async () => {
  mis('invoice_lines.insert', 2)
  const r = await roep(REEKS)
  assert.equal(r.status, 400)
  assert.match(r.body.error, /1 van de 3 facturen staan er al/)
  assert.deepEqual([db.tabellen.invoices.length, db.tabellen.invoice_lines.length], [1, 1])
  db.fout = null
  const opnieuw = await roep(REEKS)
  assert.deepEqual([opnieuw.body.aangemaakt, opnieuw.body.overgeslagen], [2, 1])
  assert.deepEqual(db.tabellen.invoices.map((f) => db.tabellen.invoice_lines.filter((l) => l.invoice_id === f.id).length), [1, 1, 1])
})

test('maandreeks: nooit een tweede naast een die niet gelezen kon worden, en nooit zonder haar omschrijving', async () => {
  mis('invoice_lines.insert')
  const r = await roep(MAAND)
  assert.equal(r.status, 400)
  assert.match(r.body.error, /niets opgeslagen/)
  assert.equal(db.tabellen.recurring_invoices.length, 0)
  db.fout = null
  assert.equal((await roep(MAAND)).status, 200)
  assert.equal(db.tabellen.invoice_lines[0].recurring_id, db.tabellen.recurring_invoices[0].id)
  mis('recurring_invoices.select', 1)
  assert.equal((await roep(MAAND)).status, 400)
  assert.equal(db.tabellen.recurring_invoices.length, 1)
  db.fout = null
  assert.equal((await roep(MAAND)).status, 409)
})

test('bewaard is bewaard: kan het scherm daarna niet opnieuw lezen, dan is de actie niet mislukt', async () => {
  let klaar = false
  db.fout = (t, s) => { if (`${t}.${s}` === 'contract_waarde_wijzigingen.insert') klaar = true; return klaar && `${t}.${s}` === 'contracts.select' ? 'connection pool' : undefined }
  const r = await roep({ action: 'wijziging.maak', soort: 'geannuleerd', bedrag_excl: 100 })
  assert.deepEqual([r.status, r.body.ok, db.tabellen.contract_waarde_wijzigingen.length], [200, true, 1])
})

test('vermindering: niet te lezen of ze er al staat = niet nog eens; weghalen zegt nooit "al verwijderd" als ze nog telt', async () => {
  mis('contract_waarde_wijzigingen.select')
  assert.equal((await roep({ action: 'wijziging.maak', soort: 'geannuleerd', bedrag_excl: 100 })).status, 400)
  assert.equal(db.tabellen.contract_waarde_wijzigingen.length, 0)
  db.tabellen.contract_waarde_wijzigingen.push({ id: WIJZIGING, contract_id: CID, soort: 'geannuleerd', bedrag_excl: 100, onderdeel: null, verwijderd_op: null })
  assert.equal((await roep({ action: 'wijziging.verwijder', wijziging_id: WIJZIGING })).status, 400)
  db.fout = null
  assert.equal((await roep({ action: 'wijziging.verwijder', wijziging_id: WIJZIGING })).status, 200)
  assert.ok(db.tabellen.contract_waarde_wijzigingen[0].verwijderd_op)
})

test('verdeling zonder regels: kan de telling niet, dan blijft het bedrag van een factuur met regels staan', async () => {
  factuur()
  db.tabellen.invoice_lines.push({ id: REGEL, invoice_id: FACTUUR, aantal: 1, prijs_excl: 300, btw_pct: 21, is_extra: false })
  mis('invoice_lines.select')
  assert.equal((await roep({ action: 'verdeling', invoice_id: FACTUUR, contract_bedrag_excl: 50 })).status, 400)
  assert.equal(db.tabellen.invoices[0].contract_bedrag_excl, 300)
})

test('een regel op extra zetten: de som van het contract volgt altijd mee, of er verandert niets', async () => {
  factuur()
  db.tabellen.invoice_lines.push(
    { id: REGEL, invoice_id: FACTUUR, contract_id: null, aantal: 1, prijs_excl: 100, btw_pct: 21, is_extra: false, classificatie: 'dienst' },
    { id: ANDERE, invoice_id: FACTUUR, contract_id: null, aantal: 2, prijs_excl: 100, btw_pct: 21, is_extra: false, classificatie: 'dienst' },
  )
  const stand = () => [db.tabellen.invoice_lines[0].is_extra, db.tabellen.invoices[0].contract_bedrag_excl]
  mis('invoice_lines.select', 2)
  assert.equal((await roep({ action: 'regel', line_id: REGEL, is_extra: true })).status, 400)
  assert.deepEqual(stand(), [false, 300])
  mis('invoices.update')
  assert.equal((await roep({ action: 'regel', line_id: REGEL, is_extra: true })).status, 400)
  db.fout = null
  assert.equal((await roep({ action: 'regel', line_id: REGEL, is_extra: true })).status, 200)
  assert.deepEqual(stand(), [true, 200])
  assert.equal((await roep({ action: 'regel', line_id: REGEL, is_extra: false })).status, 200)
  assert.deepEqual(stand(), [false, 300])
})

test('een factuur losmaken: haar regels en de factuur samen, of geen van beide', async () => {
  factuur()
  db.tabellen.invoice_lines.push({ id: REGEL, invoice_id: FACTUUR, contract_id: CID, aantal: 1, prijs_excl: 300, btw_pct: 21, is_extra: false })
  mis('invoice_lines.update')
  assert.equal((await roep({ action: 'ontkoppel', invoice_id: FACTUUR })).status, 400)
  assert.deepEqual([db.tabellen.invoices[0].contract_id, db.tabellen.invoice_lines[0].contract_id], [CID, CID])
  db.fout = null
  assert.equal((await roep({ action: 'ontkoppel', invoice_id: FACTUUR })).status, 200)
  assert.deepEqual([db.tabellen.invoices[0].contract_id, db.tabellen.invoice_lines[0].contract_id], [null, null])
})

test('facturen plannen uit het contract: het btw-nummer niet te lezen = niets plannen, en daarna met de juiste btw', async () => {
  delete process.env.ANTHROPIC_API_KEY // zonder AI: enkel de gegevens van het contract
  Object.assign(db.tabellen.contracts[0], { status: 'signed', signed_at: '2026-12-20T10:00:00Z', start_date: '2027-01-01', invoice_frequency: 'maandelijks', expected_invoice_count: 3, expected_invoice_amount_excl: 500 })
  db.tabellen.clients[0].btw_nummer = 'NL123456789B01'
  mis('clients.select', 2)
  await assert.rejects(planFacturenUitContract(db as any, CID))
  assert.equal(db.tabellen.invoices.length, 0)
  db.fout = null
  await planFacturenUitContract(db as any, CID)
  assert.deepEqual(db.tabellen.invoices.map((f) => f.vat_pct), [0, 0, 0])
})
