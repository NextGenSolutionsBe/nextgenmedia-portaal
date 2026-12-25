/**
 * Facturen als de databank één vraag weigert: wat niet lukte heet nooit gelukt, wat in stappen gaat kan opnieuw of zegt wat
 * er nog staat, en een instelling die niet te lezen is wordt nooit stil een andere.
 * Draaien: npx tsx --test tests/facturen-schrijffout.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { nepBank } from './hulp-nepbank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nieuweRegel } from '../lib/facturen/regels'
import { reeksLijnen } from '../lib/facturatie/reeks'
import { legeInhoud } from '../lib/offerte-fiche'
import { brandingInOfferte } from '../lib/offerte-presets'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
/* eslint-disable @typescript-eslint/no-require-imports */
const { volgendNummer } = require('../lib/facturatie/factuurnummer-server') as typeof import('../lib/facturatie/factuurnummer-server')
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { naOfferteAkkoord } = require('../lib/opdrachten-offertes') as typeof import('../lib/opdrachten-offertes')
/* eslint-enable @typescript-eslint/no-require-imports */

const R = '22222222-2222-4222-8222-222222222222', K = '33333333-3333-4333-8333-333333333333'
const F = '11111111-1111-4111-8111-111111111111', G = '44444444-4444-4444-8444-444444444444', H = '55555555-5555-4555-8555-555555555555'
const SLEUTEL = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', MAAND = 'recurring_invoice_months'
const factuur = (id: string): Rij => ({ id, client_id: K, contract_id: null, status: 'te_versturen', description: 'Hosting', amount_excl: 65, amount_incl: 78.65, vat_pct: 21, invoice_date: '2026-12-31', due_date: '2027-01-30', payment_term_days: 30, gebundeld_in: null })
const maand = (month: string, d: Rij = {}): Rij => ({ id: `m-${month}`, recurring_id: R, month, status: 'te_versturen', invoice_id: null, ...d })
const wereld = (o: Record<string, Rij[]> = {}): Db => metKolommen(nepDatabank({
  invoices: [], invoice_lines: [], invoice_costs: [], [MAAND]: [], clients: [{ id: K, company_name: 'Proefklant' }],
  recurring_invoices: [{ id: R, client_id: K, contract_id: null, description: 'Hosting', amount_excl: 65, vat_pct: 21, amount_incl: 78.65, start_month: '2026-11', end_month: null, invoice_day: 'prev_last', active: true, revenue_id: null }],
  ...o,
}))
/** De databank weigert één soort vraag op één tabel, eventueel pas vanaf een moment. */
const weiger = (db: Db, tabel: string, soort: string, vanaf = () => true) => { db.fout = (t, s) => (t === tabel && s === soort && vanaf() ? 'canceling statement due to statement timeout' : undefined) }
const planner = (db: Db, body: Rij) => roep(db, '/planner', 'POST', { body })
const facturen = (db: Db) => db.tabellen.invoices.map((f) => f.id)

test('de factuur van een maand van een reeks verwijderen: lukt een stap niet, dan is er niets weg en kan het opnieuw', async () => {
  const nieuw = () => wereld({ invoices: [factuur(F)], [MAAND]: [maand('2027-01', { invoice_id: F })] })
  const weg = (db: Db) => planner(db, { actie: 'verwijder', id: `inv:${F}` })
  // De maand blijft anders bij Te factureren opduiken: dan gaat de factuur ook niet weg.
  let db = nieuw()
  weiger(db, MAAND, 'update')
  const r = await weg(db)
  assert.equal(r.status, 400); assert.match(r.body.error, /Er is niets verwijderd/)
  assert.deepEqual([facturen(db), db.schrijf], [[F], []])
  // Gaat de factuur zelf niet weg, dan weet de maand nog bij welke factuur ze hoort.
  db = nieuw()
  weiger(db, 'invoices', 'delete')
  assert.equal((await weg(db)).status, 400)
  assert.deepEqual([facturen(db), db.tabellen[MAAND][0].invoice_id], [[F], F])
  db.fout = null
  assert.equal((await weg(db)).status, 200)
  const [m] = db.tabellen[MAAND]
  assert.deepEqual([facturen(db), m.status, !!m.verwijderd_op, m.invoice_id], [[], 'geannuleerd', true, null])
  // Een databank zonder die kolom: verwijderen gaat zoals altijd.
  db = nieuw()
  db.fout = (t, s) => (t === MAAND && s === 'update' ? "Could not find the 'verwijderd_op' column of 'recurring_invoice_months' in the schema cache" : undefined)
  assert.equal((await weg(db)).status, 200)
  assert.deepEqual(facturen(db), [])
})

test('een factuur met de toekomstige herhalingen verwijderen: wat blijft staan of blijft lopen, staat in het antwoord', async () => {
  const nieuw = () => wereld({ invoices: [factuur(F), factuur(G), factuur(H)], [MAAND]: [maand('2027-01', { invoice_id: F }), maand('2027-02', { invoice_id: G }), maand('2027-03', { invoice_id: H })] })
  const weg = (db: Db) => planner(db, { actie: 'verwijder', id: `inv:${F}`, bereik: 'toekomst' })
  const gestopt = (db: Db) => db.schrijf.includes('recurring_invoices.update')
  // De factuur is weg, maar de reeks stoppen lukt niet.
  let db = nieuw()
  weiger(db, 'recurring_invoices', 'update')
  let r = await weg(db)
  assert.equal(r.status, 400); assert.match(r.body.error, /De factuur is verwijderd, maar de reeks loopt nog/)
  assert.deepEqual([facturen(db), db.tabellen.recurring_invoices[0].end_month], [[G, H], null])
  // Niet weten of er latere facturen zijn, is niet "er zijn er geen".
  db = nieuw()
  weiger(db, MAAND, 'select', () => gestopt(db))
  r = await weg(db)
  assert.deepEqual([r.status, r.body.waarschuwingen.length, facturen(db)], [200, 1, [G, H]])
  assert.match(r.body.waarschuwingen[0], /latere facturen van deze reeks/)
  db = nieuw()
  weiger(db, 'invoices', 'select', () => gestopt(db))
  r = await weg(db)
  assert.deepEqual([r.status, r.body.waarschuwingen.map((w: string) => w.split(':')[0]), facturen(db)], [200, ['De factuur van 2027-02 blijft staan', 'De factuur van 2027-03 blijft staan'], [G, H]])
  // Eén factuur die niet weg wil, houdt de volgende niet tegen.
  db = nieuw()
  let keer = 0
  weiger(db, 'invoices', 'delete', () => gestopt(db) && ++keer === 1)
  r = await weg(db)
  assert.deepEqual([r.status, r.body.verwijderdeItems, r.body.waarschuwingen, facturen(db)], [200, 1, ['De factuur van 2027-02 blijft staan: verwijderen lukte niet. Verwijder ze apart.'], [G]])
  // Lukt alles, dan is alles weg en is er niets te melden.
  db = nieuw()
  r = await weg(db)
  assert.deepEqual([r.status, r.body.verwijderdeItems, r.body.waarschuwingen, facturen(db), db.tabellen.recurring_invoices[0].end_month], [200, 2, [], [], '2026-12'])
})

test('een maand als gefactureerd markeren of terugzetten is één schrijfactie: alles of niets', async () => {
  const snede = { status: 'verstuurd', amount_excl: 65, vat_pct: 21, amount_incl: 78.65, billing_date: '2026-11-30', sent_at: '2026-11-30T10:00:00Z', sent_by_email: 'jan' }
  const id = `rec:${R}:2026-12`, maandVelden = (db: Db) => { const m = db.tabellen[MAAND][0]; return [m.status, m.amount_excl, m.vat_pct, m.amount_incl, m.billing_date, m.sent_at] }
  // Terug naar te factureren: het bedrag van toen gaat mee weg, anders volgt de maand de reeks niet meer.
  let db = wereld({ [MAAND]: [maand('2026-12', snede)] })
  weiger(db, MAAND, 'update')
  assert.equal((await planner(db, { actie: 'heropen', id })).status, 200)
  assert.deepEqual([maandVelden(db), db.schrijf], [['te_versturen', null, null, null, null, null], [`${MAAND}.upsert`]])
  db = wereld({ [MAAND]: [maand('2026-12', snede)] })
  weiger(db, MAAND, 'upsert')
  assert.equal((await planner(db, { actie: 'heropen', id })).status, 400)
  assert.deepEqual(maandVelden(db), ['verstuurd', 65, 21, 78.65, '2026-11-30', '2026-11-30T10:00:00Z'])
  // Gefactureerd: de verzenddatum (de datum op de factuur) staat er meteen bij, ook voor een maand zonder rij.
  for (const [rijen, schrijf] of [[[maand('2026-12')], 'update'], [[], 'insert']] as const) {
    db = wereld({ [MAAND]: [...rijen] })
    weiger(db, MAAND, schrijf)
    assert.equal((await planner(db, { actie: 'verstuurd', id })).status, 400, schrijf)
    assert.deepEqual(db.tabellen[MAAND].map((m) => m.status), rijen.map((m) => m.status), schrijf)
    db.fout = null; db.schrijf.length = 0
    const r = await planner(db, { actie: 'verstuurd', id })
    assert.deepEqual([r.status, r.body.waarschuwingen, db.schrijf.at(-1), db.tabellen[MAAND].length], [200, [], `${MAAND}.${schrijf}`, 1])
    const v = maandVelden(db)
    assert.deepEqual(v.slice(0, 5), ['verstuurd', 65, 21, 78.65, '2026-11-30']); assert.ok(Date.parse(String(v[5])) > Date.now() - 60_000)
  }
})

test('een maand verzetten terwijl een collega ze factureert: ze blijft gefactureerd, en haar bedrag verandert niet meer', async () => {
  const id = `rec:${R}:2026-12`
  const intussen = (db: Db) => { let keer = 0; db.voor = (t: string, s: string) => { if (t === MAAND && s === 'update' && ++keer === 1) Object.assign(db.tabellen[MAAND][0], { status: 'verstuurd', extern_factuurnummer: '2027-0030', amount_excl: 65 }) } }
  const stand = (db: Db) => { const m = db.tabellen[MAAND][0]; return [m.status, m.extern_factuurnummer, m.amount_excl] }
  let db = wereld({ [MAAND]: [maand('2026-12')] }); intussen(db)
  assert.equal((await planner(db, { actie: 'verplaats', id, datum: '2026-12-15' })).status, 200)
  assert.deepEqual([...stand(db), db.tabellen[MAAND][0].billing_date], ['verstuurd', '2027-0030', 65, '2026-12-15'])
  db = wereld({ [MAAND]: [maand('2026-12')] }); intussen(db)
  assert.equal((await planner(db, { actie: 'bedrag', id, bedrag_excl: '80' })).status, 409)
  assert.deepEqual(stand(db), ['verstuurd', '2027-0030', 65])
  // Een maand die nog geen rij heeft: ze komt er te factureren bij.
  db = wereld({ [MAAND]: [] })
  assert.equal((await planner(db, { actie: 'verplaats', id, datum: '2026-12-15' })).status, 200)
  assert.deepEqual(db.tabellen[MAAND].map((m) => [m.month, m.status, m.billing_date]), [['2026-12', 'te_versturen', '2026-12-15']])
})

test('het nummerveld leeggemaakt en dan gemarkeerd: er komt geen oud nummer terug op de factuur', async () => {
  let db = wereld({ invoices: [{ ...factuur(F), extern_factuurnummer: '2027-0011' }] })
  assert.equal((await planner(db, { actie: 'verstuurd', id: `inv:${F}`, extern_nummer: '' })).status, 200)
  assert.deepEqual([db.tabellen.invoices[0].status, db.tabellen.invoices[0].extern_factuurnummer], ['verstuurd', null])
  // Zonder nummerveld in de vraag blijft het nummer staan.
  db = wereld({ invoices: [{ ...factuur(F), extern_factuurnummer: '2027-0011' }] })
  await planner(db, { actie: 'verstuurd', id: `inv:${F}` })
  assert.equal(db.tabellen.invoices[0].extern_factuurnummer, '2027-0011')
  db = wereld({ [MAAND]: [maand('2026-12', { extern_factuurnummer: '2027-0011' })] })
  assert.equal((await planner(db, { actie: 'verstuurd', id: `rec:${R}:2026-12`, extern_nummer: ' ' })).status, 200)
  assert.deepEqual([db.tabellen[MAAND][0].status, db.tabellen[MAAND][0].extern_factuurnummer], ['verstuurd', null])
})

test('een maand met een eigen factuur verzetten: gaat de factuur niet mee, dan is het niet gelukt', async () => {
  for (const soort of ['select', 'update']) {
    const db = wereld({ invoices: [factuur(F)], [MAAND]: [maand('2027-01', { invoice_id: F })] }), verzet = () => planner(db, { actie: 'verplaats', id: `rec:${R}:2027-01`, datum: '2027-01-15' })
    weiger(db, 'invoices', soort)
    const r = await verzet()
    assert.equal(r.status, 400, soort); assert.ok(r.body.error)
    db.fout = null
    assert.equal((await verzet()).status, 200)
    assert.deepEqual([db.tabellen.invoices[0].invoice_date, db.tabellen.invoices[0].due_date], ['2027-01-15', '2027-02-14'])
  }
})

test('een interne kost die bewaard is, heet niet mislukt omdat de winst daarna niet te lezen is', async () => {
  const db = wereld({ invoices: [factuur(F)] })
  db.fout = (_t, s) => (s === 'select' && db.schrijf.includes('invoice_costs.insert') ? 'canceling statement due to statement timeout' : undefined)
  const r = await roep(db, '/kosten', 'POST', { body: { action: 'kost_toevoegen', invoice_id: F, omschrijving: 'Vormgeving', kostprijs_excl: 40 } })
  assert.deepEqual([r.status, r.body.ok, r.body.berekend, db.tabellen.invoice_costs.map((k) => k.kostprijs_excl)], [200, true, null, [40]])
})

test('een nieuwe reeks waarvan de databank één artikel weigert: de melding noemt dat artikel', async () => {
  const db = wereld({ recurring_invoices: [] }), regel = (artikel: string, prijs_excl: number) => nieuweRegel({ artikel, omschrijving: artikel, aantal: 1, prijs_excl }, 21)
  let keer = 0
  weiger(db, 'invoice_lines', 'insert', () => ++keer === 2)
  const r = await roep(db, '', 'POST', { body: { action: 'recurring', aanmaak_sleutel: SLEUTEL, client_id: K, start_month: '2027-01', end_month: null, description: 'Beheer', amount_excl: 300, vat_pct: 21, invoice_day: 'prev_last', lines: reeksLijnen([regel('Beheer', 100), regel('Advertenties', 200)]) } })
  assert.deepEqual([r.status, r.body.warning, db.tabellen.invoice_lines.map((l) => l.artikel)], [200, 'artikel “Advertenties”', ['Beheer']])
})

/** Dezelfde opslagactie: een nieuwe factuur, of (met `recurring_maand`) een maand van een reeks met eigen artikelen. */
const maak = (db: Db, d: Rij) => roep(db, '', 'POST', { body: { action: 'aanmaken', aanmaak_sleutel: SLEUTEL, client_id: K, description: 'Hosting', invoice_date: '2026-12-31', payment_term_days: 30, periode: '2026-12', regels: [{ volgnr: 1, artikel: 'Hosting', omschrijving: 'Hosting', aantal: 1, prijs_excl: 65, btw_pct: 21, korting_pct: 0 }], ...d } })

test('een factuur die half bewaard bleef, heet nooit al opgeslagen', async () => {
  for (const [tabel, d] of [['invoice_lines', {}], [MAAND, { recurring_maand: { recurring_id: R, maand: '2027-01' } }]] as const) {
    // Haar regels (of haar maand) geweigerd, en terugdraaien lukt ook niet.
    let db = wereld()
    db.fout = (t, s) => ((t === tabel && s === 'insert') || (t === 'invoices' && s === 'delete') ? 'canceling statement due to statement timeout' : undefined)
    const eerste = await maak(db, d)
    assert.equal(eerste.status, 400, tabel); assert.match(eerste.body.error, /niet volledig bewaard/)
    db.fout = null
    const opnieuw = await maak(db, d)
    assert.deepEqual([opnieuw.status, opnieuw.body.al_opgeslagen, db.tabellen.invoices.length], [409, undefined, 1], tabel); assert.match(opnieuw.body.error, /niet volledig bewaard/)
    // Lukt terugdraaien wel, dan staat er niets en gaat de volgende poging gewoon door. Daarna is ze echt opgeslagen.
    db = wereld()
    weiger(db, tabel, 'insert')
    assert.equal((await maak(db, d)).status, 400); assert.deepEqual(facturen(db), [])
    db.fout = null
    const goed = await maak(db, d), nogEens = await maak(db, d)
    assert.deepEqual([goed.status, nogEens.status, nogEens.body.al_opgeslagen, nogEens.body.id, facturen(db)], [200, 200, true, goed.body.id, [goed.body.id]], tabel)
    // Niet kunnen nakijken of ze volledig is, is een fout en geen "al opgeslagen".
    weiger(db, tabel, 'select')
    assert.equal((await maak(db, d)).status, 400, tabel)
  }
})

test('nog eens opslaan terwijl de vorige poging nog loopt: even wachten, nooit de raad om een goede factuur te verwijderen', async () => {
  const wacht = (ms: number) => new Promise((r) => { setTimeout(r, ms) })
  for (const [stap, d] of [['invoice_lines', {}], [MAAND, { recurring_maand: { recurring_id: R, maand: '2027-01' } }]] as const) {
    /** De eerste poging heeft de factuur al bewaard en blijft vlak voor haar laatste stap hangen: intussen klikt iemand nog eens. */
    const samen = async (hang: (tweede: Promise<unknown>) => Promise<unknown>) => {
      const db = wereld()
      let tweede: ReturnType<typeof maak> | null = null
      db.voor = async (t, s) => {
        if (t !== stap || s === 'select' || tweede) return
        db.tabellen.invoices[0].created_at = db.tijd()
        tweede = maak(db, d)
        await hang(tweede)
      }
      const eerste = await maak(db, d)
      return { db, eerste, nogEens: await tweede! as Awaited<ReturnType<typeof maak>> }
    }
    // Is de eerste poging zo klaar, dan is de factuur gewoon opgeslagen.
    let r = await samen(() => wacht(100))
    assert.deepEqual([r.eerste.status, r.nogEens.status, r.nogEens.body.al_opgeslagen, r.nogEens.body.id, facturen(r.db)], [200, 200, true, r.eerste.body.id, [r.eerste.body.id]], stap)
    // Duurt ze langer, dan zegt het antwoord dat ze nog loopt. Daarna staat ze er volledig.
    r = await samen((tweede) => tweede)
    assert.deepEqual([r.eerste.status, r.nogEens.status, r.nogEens.body.al_opgeslagen], [200, 409, undefined], stap); assert.match(r.nogEens.body.error, /wordt nog bewaard/)
    assert.equal((await maak(r.db, d)).body.al_opgeslagen, true, stap)
    // Bleef ze een tijd geleden half steken, dan is er niets meer om op te wachten.
    r.db.tabellen[stap] = []; r.db.tabellen.invoices[0].created_at = new Date(Date.now() - 2 * 60_000).toISOString()
    assert.match((await maak(r.db, d)).body.error, /niet volledig bewaard/, stap)
  }
})

test('twee keer tegelijk opslaan: pas al opgeslagen als de factuur van het andere verzoek er echt staat', async () => {
  /** Het andere verzoek was net voor: zijn factuur staat er al, haar regels nog niet. */
  const tegelijk = async (verder: (db: Db) => void) => {
    const db = wereld()
    db.voor = (t, s) => {
      if (t !== 'invoices' || s !== 'insert') return
      db.voor = null
      db.tabellen.invoices.push({ ...factuur(F), voorstel_sleutel: `aanmaak:${SLEUTEL}`, created_at: db.tijd() })
      setTimeout(() => verder(db), 100)
    }
    return { db, r: await maak(db, {}) }
  }
  const goed = await tegelijk((db) => { db.tabellen.invoice_lines.push({ id: 'l1', invoice_id: F }) })
  assert.deepEqual([goed.r.status, goed.r.body.id, goed.r.body.al_opgeslagen], [200, F, true])
  // Kon het andere verzoek haar regels niet bewaren, dan draaide het haar terug: er staat niets, en het kan opnieuw.
  const { db, r } = await tegelijk((bank) => { bank.tabellen.invoices = [] })
  assert.deepEqual([r.status, facturen(db)], [400, []])
  assert.equal((await maak(db, {})).status, 200)
})

test('een aanvaarde brandingofferte waarvan niet elke factuur er kwam: dat staat op de kaart van het project', async () => {
  const nieuw = () => wereld({
    offertes: [{ id: F, client_id: K, opdracht_id: G, merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', titel: 'Branding', geaccepteerd_op: '2026-11-28T09:00:00Z', inhoud: brandingInOfferte(legeInhoud('2026-11-28', '2026-12-28'), 'compleet', STANDAARD_WERKING.presets.branding) }],
    opdrachten: [{ id: G, client_id: K, status: 'voorstel_voorgelegd', auto_status: null }], opdracht_notities: [], offerte_events: [],
  })
  const opKaart = (db: Db) => db.tabellen.opdracht_notities.filter((n) => /betaalschema/.test(n.tekst)).map((n) => n.opdracht_id)
  let db = nieuw()
  await naOfferteAkkoord(db, F)
  assert.deepEqual([db.tabellen.invoices.length, opKaart(db)], [3, []])
  db = nieuw()
  let keer = 0
  // De tweede factuur, ook bij de nieuwe poging.
  weiger(db, 'invoices', 'insert', () => [2, 3].includes(++keer))
  await naOfferteAkkoord(db, F)
  assert.deepEqual([db.tabellen.invoices.length, opKaart(db)], [2, [G]])
  // De rest gaat gewoon door: de kaart staat in Offerte geaccepteerd.
  assert.equal(db.tabellen.opdrachten[0].status, 'interesse')
})

test('het startnummer niet kunnen lezen: geen voorstel, en zeker geen nummer uit een andere reeks', async () => {
  const jaar = new Date().getFullYear() + 1, bank = (fouten = {}) => nepBank({ app_settings: [{ key: 'facturatie', value: { factuurnummer_vanaf: `${jaar}-0017` } }] }, fouten) as never
  assert.deepEqual(await volgendNummer(bank()), { nummer: `${jaar}-0017`, laatste: null })
  await assert.rejects(volgendNummer(bank({ app_settings: { message: 'canceling statement due to statement timeout' } })))
})

test('de taken Factuur sturen: is niet te lezen wie ze verstuurt, dan verhuizen ze niet naar iemand anders', async () => {
  const lees = (streng: boolean, fouten = {}) => laadMomenten(nepBank({ app_settings: [{ key: 'facturatie', value: { verantwoordelijke_naam: 'Jan Voorbeeld' } }] }, fouten) as never, '2026-12-01', '2027-01-31', '2026-12-25', { streng })
  const stuk = { app_settings: { message: 'canceling statement due to statement timeout' } }
  assert.equal((await lees(true)).verantwoordelijke, 'Jan Voorbeeld')
  await assert.rejects(lees(true, stuk))
  // Op het scherm blijft de lijst gewoon staan.
  assert.deepEqual((await lees(false, stuk)).momenten, [])
})
