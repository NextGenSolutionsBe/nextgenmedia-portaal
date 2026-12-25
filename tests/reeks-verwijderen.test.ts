/**
 * Een terugkerende facturatie definitief verwijderen: enkel als de app zeker weet dat er nog geen maand
 * verstuurd is. Kan ze de maanden niet lezen, dan zegt ze dat en blijft alles staan.
 * Draaien: npx tsx --test tests/reeks-verwijderen.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep as route, type Db } from './hulp-factuurroutes'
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

// ── Maanden van vroeger: 'gefactureerd' en 'betaald' zijn ook al bij de klant ──

const ik = { id: 'u', email: null }
const lopend = (maanden: Rij[]) => { const b = wereld(maanden); b.tabellen.recurring_invoices[0].active = true; return b }
const stand = () => [bank.tabellen.recurring_invoice_months.map((m) => [m.month, m.status]), bank.tabellen.recurring_invoices[0].end_month, bank.tabellen.recurring_invoices[0].active]
const vanaf = async (maand: string) => ((await import('../lib/facturatie/recurring')).stopVanaf)(bank as never, REEKS, maand, ik)

for (const status of ['verstuurd', 'gefactureerd', 'betaald']) {
  test(`een maand met status ${status}: de reeks gaat niet weg, en stoppen laat die maand zoals ze is`, async () => {
    bank = lopend([{ month: '2026-10', status }])
    assert.equal((await roep('GET')).body.uitgevoerd, 1)
    assert.equal((await roep('DELETE', '?definitief=1')).status, 409)
    assert.deepEqual(bank.schrijf, [])
    bank = lopend([{ month: '2026-10', status }, { month: '2026-11', status: 'te_versturen' }])
    assert.equal((await roep('DELETE')).status, 200)
    assert.deepEqual(stand(), [[['2026-10', status], ['2026-11', 'geannuleerd']], '2026-10', true])
    // Verwijderen vanaf oktober, terwijl november al gefactureerd is: de reeks loopt dan tot november.
    bank = lopend([{ month: '2026-10', status: 'te_versturen' }, { month: '2026-11', status }])
    await vanaf('2026-10')
    assert.deepEqual(stand(), [[['2026-10', 'geannuleerd'], ['2026-11', status]], '2026-11', true])
  })

  test(`een maand met status ${status} in de planner: het bedrag ligt vast en annuleren kan niet`, async () => {
    bank = lopend([{ month: '2026-10', status, amount_excl: 145 }])
    const planner = (body: Rij) => route(bank, '/planner', 'POST', { body: { id: `rec:${REEKS}:2026-10`, ...body } })
    assert.equal((await planner({ actie: 'bedrag', bedrag_excl: '99' })).status, 400)
    assert.equal((await planner({ actie: 'annuleer' })).status, 400)
    const nog = await planner({ actie: 'verstuurd' })
    assert.deepEqual([nog.status, nog.body.melding], [200, 'Deze maand staat al op gefactureerd.'])
    assert.deepEqual(bank.schrijf, [])
  })
}

test('kan de app de maanden niet lezen, dan stopt ze de reeks niet en verandert ze geen maand', async () => {
  bank = lopend([{ month: '2026-10', status: 'verstuurd' }])
  bank.fout = leesFout
  assert.equal((await roep('DELETE')).status, 400)
  await assert.rejects(vanaf('2026-10'), /even niet bereikbaar/)
  // Anders zou deze maand door een andere datum weer bij Te factureren komen.
  assert.equal((await route(bank, '/planner', 'POST', { body: { id: `rec:${REEKS}:2026-10`, actie: 'verplaats', datum: '2026-11-05' } })).status, 400)
  assert.deepEqual(bank.schrijf, [])
})

// ── Dit item en de toekomstige herhalingen: ook een latere maand met een eigen factuur ──

const JANUARI = '22222222-2222-4222-8222-222222222222'
/** Verwijderen vanaf december, terwijl januari al een eigen factuur heeft. `stoor`: welke lezing van welke tabel mislukt. */
const vanafDecember = async (stoor?: { tabel: string; lezing: number }) => {
  bank = metKolommen(lopend([{ month: '2027-01', status: 'te_versturen', invoice_id: JANUARI, billing_date: '2027-01-31' }]))
  bank.tabellen.invoices = [{ id: JANUARI, status: 'te_versturen', invoice_date: '2027-01-31', amount_excl: 145 }]
  let lezing = 0
  bank.fout = (t, s) => (t === stoor?.tabel && s === 'select' && ++lezing === stoor.lezing ? 'even niet bereikbaar' : undefined)
  const r = await route(bank, '/planner', 'POST', { body: { actie: 'verwijder', bereik: 'toekomst', id: `rec:${REEKS}:2026-12` } })
  return { ...r, facturen: bank.tabellen.invoices.length, einde: bank.tabellen.recurring_invoices[0].end_month }
}

test('dit item en de toekomstige herhalingen: een latere factuur die nog te factureren is, gaat mee', async () => {
  const r = await vanafDecember()
  assert.deepEqual([r.status, r.body, r.facturen, r.einde], [200, { ok: true, waarschuwingen: [], verwijderdeItems: 1 }, 0, '2026-11'])
})

test('kan de app de latere facturen niet lezen, dan blijven ze staan en zegt ze dat', async () => {
  // Om de reeks te stoppen leest de app de maanden twee keer (wat gefactureerd is en wat al vertrok); de derde keer zoekt ze de latere facturen.
  for (const [stoor, zin] of [
    [{ tabel: 'recurring_invoice_months', lezing: 3 }, /^Nakijken of er latere facturen van deze reeks zijn, lukte niet\./],
    [{ tabel: 'invoices', lezing: 1 }, /^De factuur van 2027-01 blijft staan: /],
  ] as const) {
    const r = await vanafDecember(stoor)
    assert.deepEqual([r.status, r.body.verwijderdeItems, r.facturen, r.einde], [200, 0, 1, '2026-11'])
    assert.equal(r.body.waarschuwingen.length, 1, stoor.tabel)
    assert.match(r.body.waarschuwingen[0], zin)
  }
})
