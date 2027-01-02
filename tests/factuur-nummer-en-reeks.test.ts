/**
 * Een factuur die al vertrok, houdt haar nummer, ook als iemand een ander nummer intikt of het veld leegmaakt. En een maand
 * van een reeks die gefactureerd is, toont altijd wat de klant kreeg, ook als de reeks daarna verandert.
 * Draaien: npx tsx --test tests/factuur-nummer-en-reeks.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { bereidFactuur } = require('../lib/facturen/factuur-server') as typeof import('../lib/facturen/factuur-server')
const { laadFactuurItem } = require('../lib/facturatie/item-server') as typeof import('../lib/facturatie/item-server')
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { itemsUitReeks } = require('../lib/contracten/aflettering') as typeof import('../lib/contracten/aflettering')

const F = '11111111-1111-4111-8111-111111111111', R = '22222222-2222-4222-8222-222222222222', K = '33333333-3333-4333-8333-333333333333'
const NR = '2027-0020', TOEN = '2026-12-20T14:00:00.000000+00:00', JAN = `rec:${R}:2027-01`, FEB = `rec:${R}:2027-02`, BASIS = 'Hosting januari 2027'
const lijn = (d: Rij = {}): Rij => ({ id: 'l', invoice_id: null, recurring_id: R, volgnr: 1, artikel: BASIS, omschrijving: 'Met dagelijkse back-ups', aantal: 1, eenheid: 'stuk', prijs_excl: 65, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null, service_slug: null, contract_id: null, ...d })
const mail = (item_id: string, d: Rij = {}): Rij => ({ id: `m-${item_id}`, item_id, invoice_id: item_id.startsWith('inv:') ? item_id.slice(4) : null, nummer: NR, status: 'verstuurd', created_at: TOEN, ...d })
const maand = (d: Rij = {}): Rij => ({ id: 'jan', recurring_id: R, month: '2027-01', status: 'te_versturen', invoice_id: null, verwijderd_op: null, billing_date: null, amount_excl: null, vat_pct: null, extern_factuurnummer: null, sent_at: null, factuur_inhoud: null, ...d })
const factuur = (d: Rij = {}): Rij => ({ id: F, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', status: 'te_versturen', description: 'Video', amount_excl: 100, amount_incl: 121, vat_pct: 21, invoice_date: '2026-12-31', invoice_month: '2026-12', periode: '2026-12', extern_factuurnummer: null, sent_at: null, gebundeld_in: null, payment_term_days: 30, ...d })
function wereld(o: Record<string, Rij[]> = {}): Db {
  const db = metKolommen(nepDatabank({
    invoices: [factuur()], invoice_lines: [lijn()], invoice_costs: [], invoice_cost_log: [], invoice_bijlagen: [], invoice_wijzigingen: [], factuur_links: [], factuur_peppol: [], revenue_entries: [], contracts: [],
    recurring_invoices: [{ id: R, client_id: K, contract_id: null, bedrijf: 'nextgenmedia', description: BASIS, klant_referentie: 'PO 1', payment_term_days: 30, amount_excl: 65, amount_incl: 78.65, vat_pct: 21, invoice_day: 'prev_last', start_month: '2027-01', end_month: '2027-12', active: true, deleted_at: null }],
    recurring_invoice_months: [], clients: [{ id: K, company_name: 'Klant A', btw_nummer: 'BE0403170701', adres_straat: 'Dorp 1', adres_postcode: '3500', adres_gemeente: 'Hasselt', adres_land: 'BE' }], ngs_workflows: [], ...o,
  }))
  const from = db.from.bind(db)
  db.from = (tabel: string) => { const q = from(tabel); q.ilike = q.like; return q }
  return db
}
const planner = (db: Db, body: Rij) => roep(db, '/planner', 'POST', { body })

test('markeren: het nummer en de dag van wat al vertrok, wat er ook in het veld staat', async () => {
  for (const [item, tabel, o] of [[`inv:${F}`, 'invoices', {}], [JAN, 'recurring_invoice_months', { recurring_invoice_months: [maand()] }]] as const) {
    const nieuw = (d: Rij = {}) => wereld(structuredClone({ factuur_links: [mail(item, d)], ...o }) as unknown as Record<string, Rij[]>)
    const db = nieuw(), toen = structuredClone(db.tabellen), r = await planner(db, { actie: 'verstuurd', id: item, extern_nummer: '2027-0022' })
    assert.deepEqual([r.status, r.body.error, r.body.code], [409, 'Deze factuur vertrok al als 2027-0020. Gebruik dat nummer.', undefined], item)
    assert.deepEqual(db.tabellen, toen, item)
    // Leeg, anders geschreven of juist: altijd het nummer en de dag die de klant kent.
    for (const veld of ['', '2027-20', NR, undefined]) {
      const w = nieuw()
      assert.equal((await planner(w, { actie: 'verstuurd', id: item, ...(veld === undefined ? {} : { extern_nummer: veld }) })).status, 200, `${item} ${veld}`)
      assert.deepEqual([w.tabellen[tabel][0].status, w.tabellen[tabel][0].extern_factuurnummer, w.tabellen[tabel][0].sent_at], ['verstuurd', NR, TOEN], `${item} ${veld}`)
    }
    // Een poging die mislukte telt niet: dan geldt gewoon wat er in het veld staat, met vandaag als dag.
    const w = nieuw({ status: 'mislukt' })
    assert.equal((await planner(w, { actie: 'verstuurd', id: item, extern_nummer: '2027-0022' })).status, 200)
    assert.equal(w.tabellen[tabel][0].extern_factuurnummer, '2027-0022')
    assert.ok(Date.now() - Date.parse(String(w.tabellen[tabel][0].sent_at)) < 60_000)
  }
})

test('pdf, mail en Peppol: dezelfde factuur vertrekt nooit onder een tweede nummer', async () => {
  for (const id of [`inv:${F}`, JAN]) {
    const db = wereld({ factuur_links: [mail(id)], recurring_invoice_months: [maand()] })
    const v = await bereidFactuur(db as never, { id, veld: '2027-0022' }) as any
    assert.ok(v.fouten.includes('Deze factuur vertrok al als 2027-0020. Gebruik dat nummer.'), id)
    const zelfde = await bereidFactuur(db as never, { id, veld: '2027-20' }) as any
    assert.deepEqual([zelfde.nummer, zelfde.datum, zelfde.fouten.filter((f: string) => /nummer|vertrok/i.test(f))], [NR, '2026-12-20', []], id)
  }
  // Eens gemarkeerd geldt het bewaarde nummer, ook als dat rechtgezet werd.
  const w = wereld({ factuur_links: [mail(`inv:${F}`)], invoices: [factuur({ status: 'verstuurd', extern_factuurnummer: '2027-0021', sent_at: TOEN })] })
  const v = await bereidFactuur(w as never, { id: `inv:${F}`, veld: '2027-0099' }) as any
  assert.deepEqual([v.nummer, v.fouten.filter((f: string) => /vertrok/.test(f))], ['2027-0021', []])
})

test('een maand met een nummer wordt een eigen factuur: het nummer verhuist mee', async () => {
  const db = wereld({ invoices: [], recurring_invoice_months: [maand({ extern_factuurnummer: NR })] })
  const r = await roep(db, '', 'POST', { body: { action: 'aanmaken', client_id: K, description: 'Hosting', invoice_date: '2026-12-31', regels: [{ artikel: 'Hosting', omschrijving: 'Hosting', aantal: 1, prijs_excl: 80, btw_pct: 21 }], recurring_maand: { recurring_id: R, maand: '2027-01' } } })
  assert.equal(r.status, 200)
  assert.deepEqual([db.tabellen.invoices.map((i) => i.extern_factuurnummer), db.tabellen.recurring_invoice_months.map((m) => [m.invoice_id === db.tabellen.invoices[0].id, m.extern_factuurnummer])], [[NR], [[true, null]]])
})

test('een reeks aanpassen verandert nooit wat al gefactureerd is', async () => {
  const klaar = maand({ status: 'verstuurd', amount_excl: 65, vat_pct: 21, amount_incl: 78.65, billing_date: '2026-12-31', sent_at: TOEN, extern_factuurnummer: NR })
  const kijk = async (db: Db, id: string) => { const d = (await laadFactuurItem(db as never, id)).body.detail as any; return [d.titel, d.regels.map((l: any) => [l.artikel, l.omschrijving, l.prijs_excl]), d.klant_referentie, d.betaaltermijn] }
  const lijst = async (db: Db) => (await laadMomenten(db as never, '2026-12-01', '2027-01-31', '2026-12-25')).momenten.filter((m) => m.bron === 'recurring').map((m) => [m.maand, m.omschrijving, m.betaaltermijn, m.bedrag_excl])
  const jan = ['Hosting januari 2027', [['Hosting januari 2027', 'Met dagelijkse back-ups', 65]], 'PO 1', 30], janLijst = ['2027-01', 'Hosting januari 2027', 30, 65]
  const db = wereld({ recurring_invoice_months: [klaar] })
  assert.deepEqual([await kijk(db, JAN), await lijst(db)], [jan, [janLijst, ['2027-02', 'Hosting februari 2027', 30, 65]]])
  const anders = { description: 'Hosting en onderhoud januari 2027', klant_referentie: 'PO 2', payment_term_days: 60, amount_excl: '80' }
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: R, body: anders })).status, 200)
  assert.deepEqual(await kijk(db, JAN), jan)
  assert.deepEqual((await kijk(db, FEB)).filter((_, i) => i !== 1), ['Hosting en onderhoud februari 2027', 'PO 2', 60])
  assert.deepEqual(await lijst(db), [janLijst, ['2027-02', 'Hosting en onderhoud februari 2027', 60, 80]])
  // Ook een andere start (de maandnaam telt vanaf daar) en een artikel erbij via Kosten en winst laten januari met rust.
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: R, body: { start_month: '2027-02' } })).status, 200)
  assert.equal((await roep(db, '/kosten', 'POST', { body: { recurring_id: R, maand: '2027-02', action: 'lijn_toevoegen', omschrijving: 'Extra opslag', prijs_excl: '10' } })).status, 200)
  assert.deepEqual(await kijk(db, JAN), jan)
  assert.equal((await kijk(db, FEB))[0], 'Hosting en onderhoud januari 2027')
  // Terug te factureren: dan volgt ze de reeks weer, en houdt ze geen oude kopie over.
  assert.equal((await planner(db, { actie: 'heropen', id: JAN })).status, 200)
  assert.equal(db.tabellen.recurring_invoice_months[0].factuur_inhoud, null)
})

test('de export geeft een gefactureerde maand haar eigen titel en referentie, ook na een andere reeks', async () => {
  const { exportMaanden } = require('../lib/facturen/export') as typeof import('../lib/facturen/export')
  const reeks = { id: R, client_id: K, description: 'Onderhoud', service_slug: null, dienst: null, bedrijf: null, klant_referentie: 'PO 2', start_month: '2027-01', invoice_day: 'prev_last', amount_excl: 80, vat_pct: 21 } as any
  const rij = { ...maand({ status: 'verstuurd', amount_excl: 65, vat_pct: 21, sent_at: TOEN }), factuur_inhoud: { titel: 'Hosting januari 2027', klant_referentie: 'PO 1', regels: [], betaaltermijn: 30, mededeling: null } } as any
  assert.deepEqual(exportMaanden([rij], [reeks], '2026-12-01', '2026-12-31').map((m) => [m.omschrijving, m.referentie, m.excl]), [['Hosting januari 2027', 'PO 1', 65]])
  assert.deepEqual(exportMaanden([{ ...rij, factuur_inhoud: null }], [reeks], '2026-12-01', '2026-12-31').map((m) => [m.omschrijving, m.referentie]), [['Onderhoud', 'PO 2']])
})

test('kan de maand niet vastgelegd worden, dan verandert de reeks niet; en wat al vertrok maar niet gemarkeerd is, houdt haar tegen', async () => {
  const db = wereld({ recurring_invoice_months: [maand({ status: 'verstuurd', amount_excl: 65, vat_pct: 21 })] })
  db.fout = (t, s) => (t === 'recurring_invoice_months' && s === 'update' ? 'geen verbinding vrij' : undefined)
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: R, body: { description: 'Onderhoud' } })).status, 400)
  assert.equal(db.tabellen.recurring_invoices[0].description, BASIS)
  // Een databank zonder de kolom: dan werkt het zoals vroeger.
  db.fout = (t, s) => (t === 'recurring_invoice_months' && s === 'update' ? "Could not find the 'factuur_inhoud' column of 'recurring_invoice_months' in the schema cache" : undefined)
  assert.equal((await roep(db, '/recurring/[id]', 'PATCH', { id: R, body: { description: 'Onderhoud' } })).status, 200)
  for (const body of [{ description: 'Onderhoud' }, { klant_referentie: 'PO 9' }, { payment_term_days: 60 }, { start_month: '2026-12' }]) {
    const w = wereld({ factuur_links: [mail(JAN)] }), r = await roep(w, '/recurring/[id]', 'PATCH', { id: R, body })
    assert.deepEqual([r.status, r.body.error], [409, 'De factuur van januari 2027 vertrok al als 2027-0020. Markeer ze eerst als gefactureerd.'], Object.keys(body)[0])
  }
})

test('Kosten en winst: de prijs van een lijn leegmaken laat geen regel van € 0 op de factuur staan', async () => {
  const db = wereld({ invoice_lines: [lijn({ invoice_id: F, recurring_id: null, prijs_excl: 100 }), lijn({ id: 'nul', invoice_id: F, recurring_id: null, prijs_excl: 0, omschrijving: 'Gratis' })] })
  const wijzig = (d: Rij) => roep(db, '/kosten', 'POST', { body: { invoice_id: F, action: 'lijn_wijzigen', aantal: '1', btw_pct: '21', ...d } })
  const r = await wijzig({ line_id: 'l', omschrijving: 'Freelance videograaf', prijs_excl: '' })
  assert.deepEqual([r.status, r.body.error, db.tabellen.invoice_lines[0].prijs_excl], [400, 'Een lijn zonder verkoopprijs noteer je als kost. Geef een prijs of verwijder de lijn.', 100])
  assert.equal((await wijzig({ line_id: 'nul', omschrijving: 'Gratis extra', prijs_excl: '0' })).status, 200)
})

test('een doorlopende reeks op de laatste dag van de maand ervoor: het contract toont ook de factuur van deze maand', () => {
  const reeks = { id: R, contract_id: 'c', description: 'Hosting', start_month: '2026-11', end_month: null, amount_excl: 65 }
  const maanden = (d: Rij) => itemsUitReeks({ ...reeks, ...d } as any, [], [], null, '2026-12').items.map((i) => [i.maand, i.datum])
  assert.deepEqual(maanden({ invoice_day: 'prev_last' }), [['2026-11', '2026-10-31'], ['2026-12', '2026-11-30'], ['2027-01', '2026-12-31']])
  assert.deepEqual(maanden({ invoice_day: 'last' }), [['2026-11', '2026-11-30'], ['2026-12', '2026-12-31']])
  assert.equal(maanden({ invoice_day: 'prev_last', end_month: '2026-12' }).length, 2)
})

test('gewerkte uren staan bij Te factureren, ook als het contract nog niet getekend is; een gewone factuur van dat contract wacht', async () => {
  const dag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  const stand = async (contract: string, sleutel: string | null) => {
    const db = wereld({ contracts: [{ id: 'c', title: 'Contract', status: contract }], invoices: [factuur({ contract_id: 'c', voorstel_sleutel: sleutel, invoice_date: dag, invoice_month: dag.slice(0, 7) })] })
    const [m] = (await laadMomenten(db as never, dag, dag, dag)).momenten
    assert.equal((await laadFactuurItem(db as never, `inv:${F}`)).body.status, m.status)
    return [m.status, m.contract_status, m.contract_id]
  }
  for (const contract of ['draft', 'sent']) {
    assert.deepEqual(await stand(contract, 'uren:kaart:2026-12'), ['te_versturen', null, 'c'], contract)
    assert.deepEqual(await stand(contract, 'c:2026-12'), ['wacht_op_contract', contract, 'c'], contract)
  }
  assert.deepEqual(await stand('niet_geaccepteerd', 'uren:kaart:2026-12'), ['te_versturen', null, 'c'])
  assert.deepEqual(await stand('signed', null), ['te_versturen', 'signed', 'c'])
})
