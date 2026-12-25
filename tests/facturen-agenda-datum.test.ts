// Facturen en de agenda: een maand die in Facturen verzet werd, de vervaldag zoals op de factuur zelf, en een taak die iemand weghaalde.
// Uitvoeren: npx tsx --test tests/facturen-agenda-datum.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { KLANT, U, dag, wereld, type Db } from './hulp-taken'
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 }, organisatie: { planning_persoon: 'Chiara' } }) }
  return vorige.call(this, req, ...rest)
}
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { syncFactuurTaken } = require('../lib/facturatie/factuur-taken-server') as typeof import('../lib/facturatie/factuur-taken-server')
const { syncContentNaarAgenda } = require('../lib/content/agenda-sync-server') as typeof import('../lib/content/agenda-sync-server')
const { synchroniseer } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')
const { vervaldagOpFactuur } = require('../lib/facturen/export') as typeof import('../lib/facturen/export')
const { shiftYM } = require('../lib/invoices') as typeof import('../lib/invoices')

const maandNu = dag(0).slice(0, 7), open = (db: Db) => db.tabellen.ag_items.filter((t) => !t.verwijderd_op)
const reeks = (maand: string) => ({ id: U(50), client_id: KLANT, description: 'Hosting', amount_excl: 145, vat_pct: 21, amount_incl: 175.45, start_month: maand, end_month: maand, invoice_day: 'last', active: true, payment_term_days: 30, contract_id: null })
const rij = (maand: string, extra: object = {}) => ({ id: U(51), recurring_id: U(50), month: maand, status: 'te_versturen', billing_date: dag(5), invoice_id: null, amount_excl: null, vat_pct: null, amount_incl: null, ...extra })
const factuur = (n: number, extra: object = {}) => ({ id: U(n), client_id: KLANT, contract_id: null, kind: 'client', description: `Factuur ${n}`, invoice_month: dag(3).slice(0, 7), invoice_date: dag(3), amount_excl: 100, vat_pct: 21, amount_incl: 121, status: 'te_versturen', ...extra })

test('een maand van een reeks die maanden later (of vroeger) gezet werd, staat op haar nieuwe dag, met een taak', async () => {
  for (const maand of [shiftYM(maandNu, -4), shiftYM(maandNu, 4)]) {
    const db = wereld({ invoices: [], contracts: [], recurring_invoices: [reeks(maand)], recurring_invoice_months: [rij(maand)] })
    const { momenten } = await laadMomenten(db as never, dag(0), dag(31), dag(0))
    assert.deepEqual(momenten.map((m) => [m.maand, m.datum, m.bedrag_excl]), [[maand, dag(5), 145]], maand)
    assert.equal((await syncFactuurTaken(db as never)).gemaakt, 1)
    // Hoort de maand al bij de periode, dan staat ze er één keer.
    assert.equal((await laadMomenten(db as never, dag(-200), dag(200), dag(0))).momenten.length, 1)
  }
  // Weggehaald of met een eigen factuur: ook dan niet.
  for (const extra of [{ verwijderd_op: '2026-12-01T10:00:00Z' }, { invoice_id: U(60) }]) {
    const maand = shiftYM(maandNu, -4)
    const db = wereld({ invoices: [factuur(60, { invoice_date: dag(300) })], contracts: [], recurring_invoices: [reeks(maand)], recurring_invoice_months: [rij(maand, extra)] })
    assert.equal((await laadMomenten(db as never, dag(0), dag(31), dag(0))).momenten.length, 0, JSON.stringify(extra))
  }
})

test('een taak "Factuur sturen" die iemand weghaalde, komt pas terug als er die dag een factuur bijkomt', async () => {
  const db = wereld({ contracts: [], recurring_invoices: [], recurring_invoice_months: [], invoices: [factuur(60)] })
  await syncFactuurTaken(db as never)
  open(db)[0].verwijderd_op = new Date().toISOString()
  assert.deepEqual([(await syncFactuurTaken(db as never)).gemaakt, open(db).length], [0, 0])
  db.tabellen.invoices.push(factuur(61, { client_id: U(21) }))
  await syncFactuurTaken(db as never)
  assert.deepEqual(open(db).map((t) => t.titel), ['2 facturen sturen: Klant A en Klant B'])
  // Ook die weggehaald: opnieuw stil. En een andere dag krijgt gewoon haar taak.
  open(db)[0].verwijderd_op = new Date().toISOString()
  db.tabellen.invoices.push(factuur(62, { invoice_date: dag(4) }))
  assert.deepEqual([(await syncFactuurTaken(db as never)).gemaakt, open(db).map((t) => t.titel)], [1, ['Factuur sturen: Klant A']])
})

test('de taak van een post die iemand weghaalde, blijft weg; de andere posten krijgen de hunne', async () => {
  const post = (n: number) => ({ id: U(n), client_id: KLANT, title: `Post ${n}`, content_type: 'post', platform: 'instagram', platforms: ['instagram'], status: 'approved', planned_date: dag(4), clickup_task_id: null })
  const db = wereld({
    ag_mappen: [{ id: 'm', parent_id: null, naam: 'Klant A', client_id: KLANT, verwijderd_op: null }], social_content_items: [post(70)],
    ag_lijsten: [{ id: 'l', map_id: 'm', naam: 'Klant A CONTENTKALENDER', volgorde: 0, verwijderd_op: null }],
  })
  await syncContentNaarAgenda(db as never, KLANT)
  assert.equal(open(db).length, 1)
  open(db)[0].verwijderd_op = new Date().toISOString()
  db.tabellen.social_content_items.push(post(71))
  for (let i = 0; i < 2; i++) await syncContentNaarAgenda(db as never, KLANT)
  assert.deepEqual(open(db).map((t) => t.bron_ref), [`content:${U(71)}`])
})

test('Betaling opvolgen: de vervaldag is die op de factuur, dus vanaf de dag waarop ze vertrok', async () => {
  const uur = 'T09:00:00+00:00'
  const verstuurd = (n: number, extra: object) => factuur(n, { status: 'verstuurd', extern_factuurnummer: `2027-00${n}`, payment_term_days: 30, ...extra })
  const taken = async (tabellen: object) => {
    const db = wereld({ recurring_invoices: [], recurring_invoice_months: [], fiscale_taken: [], invoices: [], ...tabellen })
    await synchroniseer(db as never)
    return db.tabellen.fiscale_taken.filter((x) => x.sleutel.startsWith('factuur:')).map((x) => [x.sleutel.split(':')[1] === 'reeks' ? 'reeks' : x.titel.split('· ')[1], x.startdatum])
  }
  // Gepland 30 dagen geleden, vandaag vertrokken: de klant heeft nog 30 dagen.
  assert.deepEqual(await taken({ invoices: [verstuurd(30, { invoice_date: dag(-30), due_date: dag(0), sent_at: dag(0) + uur })] }), [])
  if (dag(-30) >= '2026-12-20') { // enkel wat de app zelf maakte (vanaf 16 december 2026)
    // Vroeger vertrokken dan gepland: ze is dus ook vroeger vervallen.
    assert.deepEqual(await taken({ invoices: [verstuurd(31, { invoice_date: dag(-20), due_date: dag(10), sent_at: dag(-30) + uur })] }), [['2027-0031', dag(0)]])
    const m = shiftYM(maandNu, -1)
    assert.deepEqual(await taken({ recurring_invoices: [reeks(m)], recurring_invoice_months: [rij(m, { status: 'verstuurd', billing_date: dag(-20), sent_at: dag(-30) + uur })] }), [['reeks', dag(0)]])
  }
})

test('de vervaldag op de factuur: haar datum plus de termijn; van vóór de app die uit Facturen', () => {
  assert.equal(vervaldagOpFactuur('2027-01-04T10:00:00Z', '2026-12-31', 30, '2027-01-30'), '2027-02-03')
  assert.equal(vervaldagOpFactuur('2026-12-31T23:30:00Z', '2026-12-31', 30, '2027-01-30'), '2027-01-31') // bij ons al 1 januari
  assert.equal(vervaldagOpFactuur('2026-11-30T10:00:00Z', '2026-11-30', 30, '2026-12-15'), '2026-12-15')
  assert.equal(vervaldagOpFactuur(null, '2026-12-31', 14), '2027-01-14')
})
