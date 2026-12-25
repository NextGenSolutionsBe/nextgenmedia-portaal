/**
 * Een maand van een reeks die haar eigen factuur krijgt (Factuur bewerken, kilometers): ze blijft over die maand gaan,
 * houdt het bedrijf en de verantwoordelijke van de reeks, en er komt er nooit een tweede bij. En wat de klant al heeft,
 * wordt niet meer samengevoegd.
 * Draaien: npx tsx --test tests/reeksmaand-eigen-factuur.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const { laadFactuurItem } = require('../lib/facturatie/item-server') as typeof import('../lib/facturatie/item-server')
const { bundel, bundelStand, ontbundel } = require('../lib/facturen/bundel-server') as typeof import('../lib/facturen/bundel-server')

const R = '22222222-2222-4222-8222-222222222222', K = '33333333-3333-4333-8333-333333333333', F = '11111111-1111-4111-8111-111111111111', G = '44444444-4444-4444-8444-444444444444'
const lijn = { volgnr: 1, artikel: 'Hosting', omschrijving: 'Hosting januari', aantal: 1, eenheid: 'maand', prijs_excl: 65, btw_pct: 21, korting_pct: 0 }
const factuur = (id: string, d: Rij = {}): Rij => ({ id, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', status: 'te_versturen', description: id === F ? 'Beheer' : 'Drukwerk', amount_excl: 100, amount_incl: 121, vat_pct: 21, invoice_date: '2026-12-31', gebundeld_in: null, wacht_op: null, extern_factuurnummer: null, ...d })

function wereld(o: Record<string, Rij[]> = {}): Db {
  return metKolommen(nepDatabank({
    invoices: [], invoice_lines: [], invoice_costs: [], invoice_bijlagen: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], revenue_entries: [], contracts: [],
    clients: [{ id: K, company_name: 'Proefklant', btw_nummer: 'BE0403170701' }],
    recurring_invoices: [{ id: R, client_id: K, contract_id: null, description: 'Hosting', amount_excl: 65, vat_pct: 21, start_month: '2026-11', end_month: null, invoice_day: 'prev_last', active: true, bedrijf: 'nextgensolutions', dienst: 'care', service_slug: 'website', verantwoordelijke: 'Marco' }],
    recurring_invoice_months: [],
    ...o,
  }))
}
const maak = (db: Db, d: Rij = {}) => roep(db, '', 'POST', { body: {
  action: 'aanmaken', client_id: K, description: 'Hosting', invoice_date: '2026-12-31', payment_term_days: 30, periode: '2026-12', regels: [lijn], recurring_maand: { recurring_id: R, maand: '2027-01' }, ...d,
} })

test('de eigen factuur gaat over de maand van de reeks, en houdt bedrijf, dienst en verantwoordelijke', async () => {
  const db = wereld()
  assert.equal((await maak(db)).status, 200)
  const [f] = db.tabellen.invoices
  assert.deepEqual([f.invoice_date, f.periode, f.bedrijf, f.dienst, f.service_slug, f.verantwoordelijke], ['2026-12-31', '2027-01', 'nextgensolutions', 'care', 'website', 'Marco'])
  assert.deepEqual(db.tabellen.recurring_invoice_months.map((m) => [m.month, m.invoice_id]), [['2027-01', f.id]])
  // Koos iemand zelf een prestatieperiode, dan geldt die.
  const eigen = wereld()
  await maak(eigen, { prestatie_van: '2027-02-01', periode: '2027-02' })
  assert.equal(eigen.tabellen.invoices[0].periode, '2027-02')
  // Een gewone nieuwe factuur blijft zoals ze was.
  const los = wereld()
  await maak(los, { recurring_maand: undefined })
  assert.deepEqual([los.tabellen.invoices[0].periode, 'bedrijf' in los.tabellen.invoices[0]], ['2026-12', false])
})

test('twee mensen tegelijk op dezelfde maand: één factuur, de tweede hoort waarom', async () => {
  for (const [wat, tussendoor] of [['een eigen item', { status: 'te_versturen', invoice_id: G }], ['net gefactureerd', { status: 'verstuurd', invoice_id: null }]] as const) {
    const db = wereld()
    // De ander is klaar nadat dit verzoek keek of de maand nog vrij was.
    const from = db.from.bind(db)
    db.from = (tabel: string) => {
      const q = from(tabel)
      if (tabel === 'invoice_lines' && !db.tabellen.recurring_invoice_months.length) db.tabellen.recurring_invoice_months.push({ id: 'm1', recurring_id: R, month: '2027-01', ...tussendoor })
      return q
    }
    const r = await maak(db)
    assert.deepEqual([r.status, r.body.error, db.tabellen.invoices.length], [409, 'Deze maand is intussen al gefactureerd of heeft al een eigen item. Open ze opnieuw.', 0], wat)
    assert.deepEqual([db.tabellen.recurring_invoice_months[0].invoice_id, db.tabellen.recurring_invoice_months[0].status], [tussendoor.invoice_id, tussendoor.status], wat)
  }
})

test('een maand die geannuleerd was of al een rij had, krijgt gewoon haar eigen factuur', async () => {
  const db = wereld({ recurring_invoice_months: [{ id: 'm1', recurring_id: R, month: '2027-01', status: 'te_versturen', invoice_id: null, note: 'Bel eerst' }] })
  assert.equal((await maak(db)).status, 200)
  assert.deepEqual([db.tabellen.recurring_invoice_months.length, db.tabellen.recurring_invoice_months[0].invoice_id, db.tabellen.recurring_invoice_months[0].note], [1, db.tabellen.invoices[0].id, 'Bel eerst'])
})

test('is de reeks niet te lezen, dan komt er geen factuur zonder bedrijf', async () => {
  const db = wereld()
  db.fout = (t, s) => (t === 'recurring_invoices' && s === 'select' ? 'canceling statement due to statement timeout' : undefined)
  assert.ok((await maak(db)).status >= 400)
  assert.equal(db.tabellen.invoices.length, 0)
})

const mail = (id: string): Rij => ({ id: 'm', item_id: `inv:${id}`, invoice_id: id, nummer: '2027-0020', status: 'verstuurd', created_at: '2026-12-24T10:00:00Z' })
const samen = (links: Rij[] = []) => wereld({ invoices: [factuur(F), factuur(G)], factuur_links: links })

test('samenvoegen: een factuur die de klant al heeft, doet niet meer mee', async () => {
  const open = await bundelStand(samen() as any, F)
  assert.deepEqual([open!.kan, open!.kandidaten.map((k) => k.id)], [true, [G]])
  // De andere vertrok al: ze staat niet in de lijst en samenvoegen weigert, voor er iets verandert.
  const db = samen([mail(G)])
  assert.deepEqual((await bundelStand(db as any, F))!.kandidaten, [])
  await assert.rejects(() => bundel(db as any, { hoofd: F, andere: [G], titel: null, door: null }), /Drukwerk vertrok al als 2027-0020 en kan niet meer samengevoegd of apart gezet worden\./)
  assert.equal(db.tabellen.invoice_lines.length, 0)
  // De factuur zelf vertrok al: er kan niets meer bij.
  const zelf = samen([mail(F)])
  assert.equal((await bundelStand(zelf as any, F))!.kan, false)
  await assert.rejects(() => bundel(zelf as any, { hoofd: F, andere: [G], titel: null, door: null }), /Beheer vertrok al als 2027-0020/)
})

test('terug apart zetten: niet meer als de klant de samengevoegde factuur al heeft', async () => {
  const db = wereld({ invoices: [factuur(F), factuur(G, { status: 'geannuleerd', gebundeld_in: F })], factuur_links: [mail(F)] })
  await assert.rejects(() => ontbundel(db as any, { hoofd: F, door: null }), /Beheer vertrok al als 2027-0020/)
  assert.equal(db.tabellen.invoices[1].gebundeld_in, F)
})

test('de dag waarop een factuur vertrok staat er in Belgische tijd', async () => {
  const db = wereld({ invoices: [factuur(F, { status: 'verstuurd', extern_factuurnummer: '2027-0021', sent_at: '2026-12-31T23:30:00.000Z' })] })
  assert.equal((await laadFactuurItem(db as any, `inv:${F}`)).body.verzonden_op, '2027-01-01')
  const m = wereld({ recurring_invoice_months: [{ id: 'm1', recurring_id: R, month: '2027-01', status: 'verstuurd', invoice_id: null, amount_excl: 65, vat_pct: 21, sent_at: '2026-12-31T23:30:00.000Z' }] })
  assert.equal((await laadFactuurItem(m as any, `rec:${R}:2027-01`)).body.verzonden_op, '2027-01-01')
})
