/**
 * Facturen: een venster dat open stond wist nooit wat er intussen op de factuur kwam, een lezing die mislukt telt nooit
 * als leeg, en een artikel zonder naam valt niet stil weg (25 dec 2026).
 * Uitvoeren: npx tsx --test tests/factuur-regels-bewaken.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { roep, type Db } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FactuurRegel } from '../lib/facturen/regels'

const F = '11111111-1111-4111-8111-111111111111', G = '22222222-2222-4222-8222-222222222222', R = '33333333-3333-4333-8333-333333333333', K = '44444444-4444-4444-8444-444444444444'
const lijn = (id: string, prijs: number, d: Rij = {}): Rij => ({ id, invoice_id: F, recurring_id: null, volgnr: 1, artikel: id, omschrijving: `${id} januari`, aantal: 1, eenheid: 'stuk', prijs_excl: prijs, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null, gebundeld_uit: null, contract_id: null, ...d })
const factuur = (d: Rij = {}): Rij => ({ id: F, status: 'te_versturen', client_id: K, contract_id: null, bedrijf: 'nextgenmedia', invoice_date: '2027-01-31', invoice_month: '2027-01', due_date: '2027-03-02', payment_term_days: 30, description: 'Beheer', amount_excl: 979, vat_pct: 21, amount_incl: 1184.59, gebundeld_in: null, wacht_op: null, ...d })
const wereld = (d: Record<string, Rij[]> = {}) => nepDatabank({ invoices: [factuur()], invoice_lines: [lijn('Beheer', 979)], clients: [{ id: K, company_name: 'Voorbeeld BV' }], contracts: [], invoice_wijzigingen: [], recurring_invoice_months: [], ...d })
const open = (db: Db) => roep(db, '/[id]', 'GET', { id: F })
const regelsVan = async (db: Db): Promise<FactuurRegel[]> => (await open(db)).body.regels
const bewaar = (db: Db, regels: unknown, geladen?: unknown) => roep(db, '/[id]', 'PATCH', { id: F, body: { regels, ...(geladen ? { geladen_regels: geladen } : {}) } })
const weigert = (db: Db, tabel: string, vanaf = 1) => { let n = 0; db.fout = (t, s) => (t === tabel && s === 'select' && ++n >= vanaf ? 'geen verbinding vrij' : undefined) }
const inhoud = (db: Db) => [db.tabellen.invoices[0].amount_excl, ...db.tabellen.invoice_lines.map((l) => [l.artikel, l.prijs_excl])]

test('kwam er intussen iets op de factuur, dan weigert de server een venster dat al open stond', async () => {
  const km = lijn('Kilometervergoeding', 0.4415, { volgnr: 2, aantal: 36, eenheid: 'km', is_extra: true })
  for (const [wat, intussen] of [
    ['een regel erbij', (db: Db) => { db.tabellen.invoice_lines.push(km) }],
    ['een andere prijs', (db: Db) => { db.tabellen.invoice_lines[0].prijs_excl = 1079 }],
    ['een andere tekst', (db: Db) => { db.tabellen.invoice_lines[0].omschrijving = 'Beheer en advertenties' }],
    ['een regel weg', (db: Db) => { db.tabellen.invoice_lines = [] }],
  ] as const) {
    const db = wereld(), geladen = await regelsVan(db), nieuw = geladen.map((r) => ({ ...r, omschrijving: 'Eigen tekst' }))
    intussen(db)
    const toen = structuredClone(db.tabellen)
    const r = await bewaar(db, nieuw, [...geladen, ...nieuw])
    assert.deepEqual([r.status, r.body.error], [409, 'Deze factuur is intussen aangepast. Open ze opnieuw.'], wat)
    assert.deepEqual(db.tabellen, toen, wat)
    // Een venster van vóór deze versie zegt niet wat het laadde: dat bewaart zoals altijd.
    assert.equal((await bewaar(db, nieuw)).status, 200, wat)
  }
  // Ook als een regel nu net de prijs van een andere kreeg.
  const db = wereld({ invoice_lines: [lijn('a', 100, { artikel: 'Shoot', omschrijving: 'Shoot' }), lijn('b', 200, { artikel: 'Shoot', omschrijving: 'Shoot', volgnr: 2 })] }), geladen = await regelsVan(db)
  db.tabellen.invoice_lines[0].prijs_excl = 200
  assert.equal((await bewaar(db, geladen, [...geladen, ...geladen])).status, 409)
})

test('veranderde er niets, dan gaat opslaan gewoon door, ook opnieuw na een antwoord dat wegviel', async () => {
  const db = wereld({ invoice_lines: [lijn('Beheer', 879, { korting_pct: 10, btw_pct: 0, dienst: 'websites' }), lijn('Kilometervergoeding', 0.4415, { volgnr: 2, aantal: 36, eenheid: 'km' })] })
  const geladen = await regelsVan(db)
  const nieuw = [{ ...geladen[0], prijs_excl: 1000, korting_pct: 0 }, { ...geladen[0], id: null, artikel: 'Extra', omschrijving: 'Extra', prijs_excl: 100, korting_pct: 0 }]
  assert.equal((await bewaar(db, nieuw, [...geladen, ...nieuw])).status, 200)
  assert.deepEqual(inhoud(db), [1100, ['Beheer', 1000], ['Extra', 100]])
  const opnieuw = [nieuw[0], { ...nieuw[1], prijs_excl: 150 }]
  assert.equal((await bewaar(db, opnieuw, [...geladen, ...nieuw, ...opnieuw])).status, 200)
  assert.deepEqual(inhoud(db), [1150, ['Beheer', 1000], ['Extra', 150]])
  // Een korting met drie decimalen staat in de databank op twee: ook dat is geen wijziging van iemand anders.
  const korting = wereld(), vorig = await regelsVan(korting), derde = [{ ...vorig[0], korting_pct: 33.333 }]
  assert.equal((await bewaar(korting, derde, [...vorig, ...derde])).status, 200)
  korting.tabellen.invoice_lines[0].korting_pct = 33.33
  assert.equal((await bewaar(korting, derde, [...vorig, ...derde, ...derde])).status, 200)
  // Een factuur van vóór de regels toont één regel met haar bedrag; die wordt pas bewaard als iemand opslaat.
  const oud = wereld({ invoice_lines: [] }), een = await regelsVan(oud)
  for (let i = 0; i < 2; i++) { assert.equal((await bewaar(oud, een, [...een, ...een])).status, 200); assert.deepEqual(inhoud(oud), [979, ['Beheer', 979]]) }
})

test('een factuur openen en bewaren laat de dienst van elke regel staan', async () => {
  // De databank vult `dienst` zelf met de naam uit de catalogus; de rapportage per dienst telt op `service_slug`.
  const db = wereld({ invoice_lines: [lijn('Beheer', 979, { dienst: 'social_media', service_slug: 'social-media' }), lijn('Shoot', 780, { volgnr: 2, dienst: 'foto_video', service_slug: null })] })
  const geladen = await regelsVan(db)
  assert.deepEqual(geladen.map((r) => r.dienst), ['social-media', null])
  assert.equal((await bewaar(db, geladen.map((r) => ({ ...r, omschrijving: 'Eigen tekst' })), [...geladen, ...geladen])).status, 200)
  assert.deepEqual(db.tabellen.invoice_lines.map((l) => [l.service_slug, l.omschrijving]), [['social-media', 'Eigen tekst'], [null, 'Eigen tekst']])
})

test('een factuur openen als een lezing mislukt geeft een fout, nooit één verzonnen regel', async () => {
  for (const tabel of ['invoices', 'invoice_lines']) {
    const db = wereld({ invoice_lines: [lijn('Beheer', 500), lijn('Advertenties', 479, { volgnr: 2 })] })
    weigert(db, tabel)
    const r = await open(db)
    assert.deepEqual([r.status, r.body.regels], [400, undefined], tabel)
  }
  // Bewaard is bewaard: lukt enkel het opnieuw lezen niet, dan is opslaan niet mislukt.
  const db = wereld(), geladen = await regelsVan(db)
  weigert(db, 'invoice_lines', 2)
  const r = await bewaar(db, geladen.map((x) => ({ ...x, prijs_excl: 1000 })), geladen)
  assert.deepEqual([r.status, r.body.ok, inhoud(db)], [200, true, [1000, ['Beheer', 1000]]])
  // De klant in de wizard: een mislukte lezing is geen klant die niet bestaat.
  const k = wereld()
  weigert(k, 'clients')
  assert.equal((await roep(k, '/klant', 'GET', { qs: `?id=${K}` })).status, 400)
})

test('een artikel met een bedrag maar zonder naam wordt niet bewaard, een lege regel valt weg', async () => {
  const zonder = { artikel: ' ', omschrijving: '', aantal: 1, prijs_excl: 250 }, leeg = { ...zonder, prijs_excl: 0 }
  const db = wereld(), geladen = await regelsVan(db)
  const maak = (regels: unknown[]) => roep(db, '', 'POST', { body: { action: 'aanmaken', client_id: K, invoice_date: '2027-01-31', regels } })
  for (const r of [await bewaar(db, [...geladen, zonder]), await maak([...geladen, zonder])]) assert.deepEqual([r.status, r.body.error], [400, 'Geef elk artikel een naam.'])
  assert.deepEqual([db.schrijf, inhoud(db)], [[], [979, ['Beheer', 979]]])
  assert.equal((await bewaar(db, [...geladen, leeg])).status, 200)
  assert.deepEqual(inhoud(db), [979, ['Beheer', 979]])
  assert.equal((await maak([{ artikel: 'Shoot', aantal: 1, prijs_excl: 100 }, leeg])).status, 200)
})

test('facturen samenvoegen: kan de app de regels van een factuur niet tellen, dan komt haar bedrag er niet dubbel op', async () => {
  const { bundel } = require('../lib/facturen/bundel-server') as typeof import('../lib/facturen/bundel-server')
  const db: any = wereld({ invoices: [factuur(), factuur({ id: G, amount_excl: 500, amount_incl: 605 })], invoice_lines: [lijn('Beheer', 979), lijn('Advertenties', 500, { invoice_id: G })] })
  const from = db.from.bind(db)
  // Een telling die mislukt komt terug zonder aantal en zonder tekst.
  db.from = (t: string) => { const q = from(t), kies = q.select; q.select = (_k?: string, o?: { head?: boolean }) => { if (t === 'invoice_lines' && o?.head) q.then = (ok: any, nee: any) => Promise.resolve({ data: null, count: null, error: { message: '' } }).then(ok, nee); return kies() }; return q }
  await assert.rejects(() => bundel(db, { hoofd: F, andere: [G], titel: null, door: null }))
  assert.deepEqual([db.schrijf, db.tabellen.invoice_lines.length], [[], 2])
})

test('een maand van een reeks afwerken als een lezing mislukt: haar eigen bedrag en datum blijven staan', async () => {
  const { zetMaandStatus } = require('../lib/facturatie/recurring') as typeof import('../lib/facturatie/recurring')
  const maak = () => nepDatabank({
    recurring_invoices: [{ id: R, amount_excl: 979, vat_pct: 21, amount_incl: 1184.59, invoice_day: 'last', start_month: '2026-10', end_month: null, active: true }],
    recurring_invoice_months: [{ id: 'm1', recurring_id: R, month: '2026-12', status: 'te_versturen', amount_excl: 1400, vat_pct: 21, amount_incl: 1694, billing_date: '2026-12-15' }],
  })
  const doe = (db: Db) => zetMaandStatus(db as never, R, '2026-12', 'verstuurd', { id: 'u', email: null })
  for (const tabel of ['recurring_invoices', 'recurring_invoice_months']) {
    const db = maak()
    weigert(db, tabel)
    await assert.rejects(() => doe(db), /geen verbinding vrij/, tabel)
    assert.deepEqual(db.schrijf, [], tabel)
  }
  const db = maak(), [m] = db.tabellen.recurring_invoice_months
  await doe(db)
  assert.deepEqual([m.status, m.amount_excl, m.amount_incl, m.billing_date], ['verstuurd', 1400, 1694, '2026-12-15'])
})

test('een factuur verwijderen: weet de app niet of er een maand van een reeks aan hangt, dan verdwijnt er niets', async () => {
  const db = wereld()
  weigert(db, 'recurring_invoice_months')
  const r = await roep(db, '/[id]', 'DELETE', { id: F })
  assert.equal(r.status, 400); assert.match(r.body.error, /niets verwijderd/)
  assert.deepEqual([db.schrijf, db.tabellen.invoices.length], [[], 1])
})

test('Kosten en winst: zonder verkoopprijs komt er enkel een kost bij, nooit een lijn die de klant leest', async () => {
  const db = wereld(), lijnen = () => (db.tabellen.invoice_lines ?? []).filter((l) => l.invoice_id === F).length, voor = lijnen()
  const erbij = (d: Rij) => roep(db, '/kosten', 'POST', { body: { invoice_id: F, action: 'lijn_toevoegen', omschrijving: 'Freelance videograaf', aantal: '1', prijs_excl: '', btw_pct: '21', classificatie: 'dienst', kostprijs_excl: null, leverancier: '', ...d } })
  const kost = await erbij({ kostprijs_excl: '400' })
  assert.equal(kost.status, 200, JSON.stringify(kost.body))
  assert.deepEqual([lijnen(), db.tabellen.invoice_costs.map((k) => [k.omschrijving, k.kostprijs_excl, k.line_id, k.invoice_id])], [voor, [['Freelance videograaf', 400, null, F]]])
  assert.equal(db.tabellen.invoice_cost_log.at(-1)!.actie, 'kost_toevoegen')
  // Niets ingevuld dat ergens toe dient: dan zegt de app hoe het wel moet.
  const leeg = await erbij({ prijs_excl: '0' })
  assert.deepEqual([leeg.status, leeg.body.error, lijnen()], [400, 'Een lijn zonder verkoopprijs noteer je als kost.', voor])
  // Met een verkoopprijs blijft het een lijn, met haar kost eraan.
  assert.equal((await erbij({ prijs_excl: '600', kostprijs_excl: '400' })).status, 200)
  assert.equal(lijnen(), voor + 1)
  assert.equal(db.tabellen.invoice_costs.at(-1)!.line_id, db.tabellen.invoice_lines.at(-1)!.id)
})
