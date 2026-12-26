/**
 * Een factuur die de klant al heeft (gemaild of via Peppol), ook zolang niemand ze als gefactureerd markeerde:
 * ze houdt haar nummer, haar datum en haar bedrag. En de export voor de boekhouder kijkt naar de datum die op
 * de factuur zelf staat.
 * Draaien: npx tsx --test tests/factuur-vertrokken.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { vandaagBrussel } from '../lib/facturatie/planner-model'
/* eslint-disable @typescript-eslint/no-require-imports */
const { eersteVertrek, uitgegevenNummer } = require('../lib/facturatie/factuurnummer-server') as typeof import('../lib/facturatie/factuurnummer-server')
const { laatsteVerzending } = require('../lib/facturen/peppol-server') as typeof import('../lib/facturen/peppol-server')
const { factuurDag, exportMaanden } = require('../lib/facturen/export') as typeof import('../lib/facturen/export')
/* eslint-enable @typescript-eslint/no-require-imports */

const F = '11111111-1111-4111-8111-111111111111', R = '22222222-2222-4222-8222-222222222222', K = '33333333-3333-4333-8333-333333333333'
const NR = '2027-0020', TOEN = '2026-12-30T14:00:00.000000+00:00', LATER = '2027-01-02T09:00:00.000000+00:00'
const STORING = 'canceling statement due to statement timeout'
const mail = (d: Rij = {}): Rij => ({ id: 'm1', item_id: `inv:${F}`, invoice_id: F, nummer: NR, status: 'verstuurd', created_at: TOEN, ...d })

function wereld(o: Record<string, Rij[]> = {}): Db {
  const db = metKolommen(nepDatabank({
    invoices: [{ id: F, client_id: K, status: 'te_versturen', amount_excl: 1000, amount_incl: 1210, vat_pct: 21, invoice_date: '2026-12-31', extern_factuurnummer: null, gebundeld_in: null, cancelled_at: null }],
    recurring_invoices: [{ id: R, client_id: K, description: 'Hosting', amount_excl: 595, vat_pct: 21, amount_incl: 719.95, start_month: '2026-12', end_month: null, invoice_day: 'prev_last', active: true, deleted_at: null }],
    recurring_invoice_months: [], invoice_lines: [], factuur_links: [], factuur_peppol: [], invoice_wijzigingen: [], clients: [{ id: K, company_name: 'Proefklant', btw_nummer: null }], contracts: [],
    ...o,
  }))
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.ilike = q.like; return q }
  return db
}
const markeer = (db: Db, id: string, nummer?: string) => roep(db, '/planner', 'POST', { body: { actie: 'verstuurd', id, ...(nummer ? { extern_nummer: nummer } : {}) } })

test('later gemarkeerd: de dag waarop ze vertrok blijft de datum van de factuur', async () => {
  const db = wereld({ factuur_links: [mail(), mail({ id: 'm2', created_at: LATER }), mail({ id: 'm0', status: 'mislukt', created_at: '2026-12-29T08:00:00Z' })] })
  assert.equal((await markeer(db, `inv:${F}`, NR)).status, 200)
  assert.deepEqual([db.tabellen.invoices[0].status, db.tabellen.invoices[0].sent_at], ['verstuurd', TOEN])
  // Een maand van een reeks: hetzelfde.
  const item = `rec:${R}:2027-01`, dm = wereld({ factuur_links: [mail({ item_id: item, invoice_id: null })] })
  assert.equal((await markeer(dm, item, NR)).status, 200)
  const m = dm.tabellen.recurring_invoice_months[0]
  assert.deepEqual([m.status, m.sent_at, m.amount_excl], ['verstuurd', TOEN, 595])
})

test('de pdf van een factuur die al gemaild is maar nog niet gemarkeerd, houdt de datum van de eerste mail', async () => {
  const controle = async (links: Rij[]) => (await roep(wereld({ factuur_links: links }), '/pdf', 'GET', { qs: `?id=inv:${F}&nummer=${NR}&merk=nextgenmedia&controle=1` })).body.datum
  assert.equal(await controle([mail(), mail({ id: 'm2', created_at: LATER })]), '2026-12-30')
  // Vertrokken om 00.30 u. Belgische tijd: de datum van die dag, niet van de dag ervoor.
  assert.equal(await controle([mail({ created_at: '2026-12-31T23:30:00.000000+00:00' })]), '2027-01-01')
  assert.equal(await controle([]), vandaagBrussel())
})

test('nooit vertrokken: dan telt de dag van markeren', async () => {
  for (const links of [[], [mail({ status: 'mislukt' })]]) {
    const db = wereld({ factuur_links: links }), voor = new Date().toISOString()
    assert.equal((await markeer(db, `inv:${F}`, NR)).status, 200)
    assert.ok(db.tabellen.invoices[0].sent_at >= voor)
  }
})

test('vertrok ze met een ander nummer, dan markeert de app ze niet met een nieuw: de klant heeft dat andere', async () => {
  const db = wereld({ factuur_links: [mail({ nummer: '2027-0019' })] })
  const r = await markeer(db, `inv:${F}`, NR)
  assert.equal(r.status, 409)
  assert.match(r.body.error, /2027-0019/)
  assert.deepEqual([db.tabellen.invoices[0].status, db.tabellen.invoices[0].sent_at ?? null], ['te_versturen', null])
})

test('kan de app niet lezen of ze al vertrok, dan markeert ze niets', async () => {
  for (const id of [`inv:${F}`, `rec:${R}:2027-01`]) {
    const db = wereld()
    let mails = 0
    // Eerst kijkt de app of het nummer vrij is (dat lukt nog); de tweede lezing is die van het vertrek.
    db.fout = (t, s) => (t === 'factuur_links' && s === 'select' && ++mails > 1 ? STORING : undefined)
    assert.ok((await markeer(db, id, NR)).status >= 400)
    assert.equal(mails, 2)
    assert.equal(db.tabellen.invoices[0].status, 'te_versturen')
    assert.ok(!db.tabellen.recurring_invoice_months.some((m) => m.status === 'verstuurd'))
  }
})

test('het nummer waarmee ze vertrok blijft van haar, ook als niet zeker is of de mail aankwam', async () => {
  for (const status of ['verstuurd', 'onzeker', 'bezig']) assert.equal(await uitgegevenNummer(wereld({ factuur_links: [mail({ status })] }) as never, [`inv:${F}`]), NR, status)
  assert.equal(await uitgegevenNummer(wereld({ factuur_links: [mail({ status: 'mislukt' })] }) as never, [`inv:${F}`]), null)
  for (const tabel of ['factuur_links', 'factuur_peppol']) {
    const db = wereld(); db.fout = (t) => (t === tabel ? STORING : undefined)
    await assert.rejects(uitgegevenNummer(db as never, [`inv:${F}`]), /timeout/)
    await assert.rejects(eersteVertrek(db as never, [`inv:${F}`], NR), /timeout/)
  }
  // "Ging ze via Peppol?" bepaalt of ze nog naar Clearfacts moet: niet te lezen is niet nee.
  const db = wereld(); db.fout = (t) => (t === 'factuur_peppol' ? STORING : undefined)
  await assert.rejects(laatsteVerzending(db as never, [`inv:${F}`]), /timeout/)
  assert.equal(await laatsteVerzending(wereld() as never, [`inv:${F}`]), null)
})

test('een maand die de klant al heeft, volgt geen nieuwe prijs of dag van de reeks tot ze gemarkeerd is', async () => {
  const item = `rec:${R}:2027-01`
  const db = wereld({ factuur_links: [mail({ item_id: item, invoice_id: null })] })
  const wijzig = (body: Rij) => roep(db, '/recurring/[id]', 'PATCH', { id: R, body })
  for (const body of [{ amount_excl: 650 }, { vat_pct: 0 }, { invoice_day: 'mid' }]) {
    const r = await wijzig(body)
    assert.equal(r.status, 409, JSON.stringify(body))
    assert.match(r.body.error, /januari 2027 vertrok al als 2027-0020/)
  }
  assert.equal(db.tabellen.recurring_invoices[0].amount_excl, 595)
  // Ook de tekst niet: die staat op de factuur die de klant al heeft. Hetzelfde bedrag mee opslaan kan gewoon.
  assert.equal((await wijzig({ description: 'Hosting en onderhoud' })).status, 409)
  assert.equal((await wijzig({ amount_excl: 595, vat_pct: 21, invoice_day: 'prev_last' })).status, 200)
  // Gemarkeerd: de maand heeft haar eigen bedrag, de reeks mag veranderen.
  assert.equal((await markeer(db, item, NR)).status, 200)
  assert.equal((await wijzig({ amount_excl: 650 })).status, 200)
  assert.equal(db.tabellen.recurring_invoice_months[0].amount_excl, 595)
})

test('een heropende maand volgt de reeks weer; een eigen bedrag of een verzette datum blijft', async () => {
  const maand = (d: Rij): Rij => ({ id: 'x', recurring_id: R, month: '2026-12', status: 'verstuurd', amount_excl: 595, vat_pct: 21, amount_incl: 719.95, billing_date: '2026-11-30', invoice_id: null, verwijderd_op: null, extern_factuurnummer: null, ...d })
  const na = async (d: Rij) => {
    const db = wereld({ recurring_invoice_months: [maand(d)] })
    assert.equal((await roep(db, '/planner', 'POST', { body: { actie: 'heropen', id: `rec:${R}:2026-12` } })).status, 200)
    const m = db.tabellen.recurring_invoice_months[0]
    assert.equal(m.status, 'te_versturen')
    return [m.amount_excl, m.vat_pct, m.amount_incl, m.billing_date]
  }
  assert.deepEqual(await na({}), [null, null, null, null])
  assert.deepEqual(await na({ amount_excl: 900, amount_incl: 1089 }), [900, 21, 1089, null])
  assert.deepEqual(await na({ billing_date: '2026-12-10' }), [null, null, null, '2026-12-10'])
})

test('export voor de boekhouder: de dag waarop ze vertrok, niet de geplande dag', async () => {
  const factuur = (id: string, d: Rij): Rij => ({ id, client_id: K, status: 'verstuurd', kind: 'client', description: id, amount_excl: 100, vat_pct: 21, extern_factuurnummer: id, reference: null, klant_referentie: null, bedrijf: null, dienst: null, service_slug: null, ...d })
  assert.deepEqual([factuurDag('2027-01-04T10:00:00Z', '2026-12-31'), factuurDag('2026-12-31T23:30:00Z', '2026-12-31'), factuurDag('2026-11-20T10:00:00Z', '2026-10-31'), factuurDag(null, '2026-12-31')], ['2027-01-04', '2027-01-01', '2026-10-31', '2026-12-31'])
  const reeks = { id: R, client_id: K, description: 'Hosting', service_slug: null, dienst: null, bedrijf: null, klant_referentie: null, start_month: '2026-12', invoice_day: 'prev_last', amount_excl: 595, vat_pct: 21 }
  const maanden = [{ recurring_id: R, month: '2027-01', billing_date: '2026-12-31', sent_at: '2027-01-04T10:00:00Z', amount_excl: 595, vat_pct: 21, extern_factuurnummer: 'M' }]
  assert.deepEqual(exportMaanden(maanden, [reeks], '2027-01-01', '2027-03-31').map((x) => x.datum), ['2027-01-04'])
  assert.deepEqual(exportMaanden(maanden, [reeks], '2026-10-01', '2026-12-31'), [])
  const db = wereld({ invoices: [
    factuur('A', { invoice_date: '2026-12-31', sent_at: '2027-01-04T10:00:00Z' }), factuur('B', { invoice_date: '2026-12-31', sent_at: '2026-12-31T10:00:00Z' }),
    factuur('C', { invoice_date: '2026-10-31', sent_at: '2026-11-20T10:00:00Z' }), factuur('D', { invoice_date: '2027-01-31', sent_at: null, status: 'te_versturen' }),
  ] })
  const csv = await lijst(db, '2026-10-01', '2026-12-31')
  assert.deepEqual(csv, [['C', '2026-10-31'], ['B', '2026-12-31']])
  assert.deepEqual(await lijst(db, '2027-01-01', '2027-03-31'), [['A', '2027-01-04']])
})

/** Nummer en datum van elke regel in de csv. */
async function lijst(db: Db, van: string, tot: string): Promise<string[][]> {
  const { GET } = await import('../app/api/admin/invoices/export/route')
  const { NextRequest } = await import('next/server')
  await roep(db, '/export', 'GET', { qs: '?van=x&tot=y' }).catch(() => null)
  const tekst = await (await GET(new NextRequest(`http://app.test/x?van=${van}&tot=${tot}`))).text()
  const [kop, ...rijen] = tekst.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((r) => r.split(';').map((v) => v.replace(/^"|"$/g, '')))
  const n = kop.findIndex((k) => /nummer/i.test(k)), d = kop.findIndex((k) => /datum/i.test(k))
  return rijen.map((r) => [r[n], r[d]])
}
