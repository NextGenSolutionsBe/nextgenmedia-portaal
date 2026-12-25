/**
 * Een terugkerende facturatie definitief verwijderen: enkel als de app zeker weet dat er nog geen maand
 * verstuurd is. Kan ze de maanden niet lezen, dan zegt ze dat en blijft alles staan.
 * Draaien: npx tsx --test tests/reeks-verwijderen.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { roep as route, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const REEKS = '11111111-1111-4111-8111-111111111111'
const wereld = (maanden: Rij[]) => nepDatabank({
  recurring_invoices: [{ id: REEKS, client_id: 'k1', contract_id: null, description: 'Hosting', amount_excl: 145, start_month: '2026-10', revenue_id: null }],
  recurring_invoice_months: maanden.map((m, i) => ({ id: `m${i}`, recurring_id: REEKS, invoice_id: null, ...m })),
  invoice_lines: [{ id: 'l1', recurring_id: REEKS, invoice_id: null, omschrijving: 'Hosting' }],
  invoice_costs: [{ id: 'c1', recurring_id: REEKS, invoice_id: null, maand: '2026-10', kostprijs_excl: 20 }],
})
let bank: Db
const roep = (methode: 'GET' | 'DELETE', qs = '') => route(bank, '/recurring/[id]', methode, { id: REEKS, qs })
const leesFout = (t: string, s: string) => (t === 'recurring_invoice_months' && s === 'select' ? 'even niet bereikbaar' : undefined)

test('zijn er maanden verstuurd of met een eigen factuur, dan blijft de reeks', async () => {
  for (const m of [{ month: '2026-10', status: 'verstuurd' }, { month: '2026-10', status: 'te_versturen', invoice_id: 'f1' }]) {
    bank = wereld([m])
    assert.equal((await roep('DELETE', '?definitief=1')).status, 409)
    assert.deepEqual(bank.schrijf, [])
  }
})

test('kan de app de maanden niet lezen, dan verwijdert ze niets', async () => {
  bank = wereld([{ month: '2026-10', status: 'verstuurd' }])
  bank.fout = leesFout
  const r = await roep('DELETE', '?definitief=1')
  assert.equal(r.status, 400)
  assert.ok(r.body.error)
  assert.deepEqual(bank.schrijf, [])
  assert.deepEqual([bank.tabellen.recurring_invoices.length, bank.tabellen.recurring_invoice_months.length, bank.tabellen.invoice_costs.length], [1, 1, 1])
})

test('kan de app de maanden niet lezen, dan zegt het scherm nooit dat er nog niets verstuurd is', async () => {
  bank = wereld([{ month: '2026-10', status: 'verstuurd' }])
  assert.equal((await roep('GET')).body.uitgevoerd, 1)
  bank.fout = leesFout
  const r = await roep('GET')
  assert.equal(r.status, 400)
  assert.equal(r.body.uitgevoerd, undefined)
})

test('nog niets verstuurd: de reeks gaat weg in één keer (maanden, regels en kosten hangen eraan in de databank)', async () => {
  bank = wereld([{ month: '2026-10', status: 'te_versturen' }])
  const r = await roep('DELETE', '?definitief=1')
  assert.deepEqual([r.status, r.body.verwijderd], [200, true])
  assert.deepEqual(bank.schrijf, ['recurring_invoices.delete'])
  assert.equal(bank.tabellen.recurring_invoices.length, 0)
  // Lukt dat niet, dan is er niets weg.
  bank = wereld([{ month: '2026-10', status: 'te_versturen' }])
  bank.fout = (t, s) => (t === 'recurring_invoices' && s === 'delete' ? 'even niet bereikbaar' : undefined)
  assert.equal((await roep('DELETE', '?definitief=1')).status, 400)
  assert.deepEqual([bank.schrijf, bank.tabellen.recurring_invoice_months.length, bank.tabellen.invoice_costs.length], [[], 1, 1])
})
