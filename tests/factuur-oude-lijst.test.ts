/**
 * Facturen: een lijst of venster dat al open stond terwijl een collega iets factureerde. Dat item gaat niet weg vanuit dat
 * scherm; na het herladen zegt het scherm dat het gefactureerd is, en dan kan het zoals altijd.
 * Draaien: npx tsx --test tests/factuur-oude-lijst.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server } from './hulp-scherm'
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, roep, type Db } from './hulp-factuurroutes'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { vandaagBrussel, ymVan } from '../lib/facturatie/planner-model'
import { billingDateFor, shiftYM } from '../lib/invoices'

const leeg = () => null
Object.assign((nep.sonner as any).toast, { info: (t: string) => meldingen.push(t), warning: (t: string) => meldingen.push(t) })
Object.assign(nep, { './peppol-teller': { PeppolTellerKaart: leeg }, './datum-snel': { DatumVeld: leeg }, '../datum-snel': { DatumMenu: leeg }, './kosten-en-winst': { KostenEnWinstDialoog: leeg, KostenSamenvatting: leeg } })
Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} } })

const F = '11111111-1111-4111-8111-111111111111', R = '22222222-2222-4222-8222-222222222222', A = '33333333-3333-4333-8333-333333333333', B = '44444444-4444-4444-8444-444444444444'
const NU = vandaagBrussel(), YM = ymVan(NU), MAANDEN = 'recurring_invoice_months'
const GEFACTUREERD = 'Dit item staat intussen op gefactureerd. Herlaad de pagina.'

let db: Db
beforeEach(() => {
  meldingen.length = 0
  db = metKolommen(nepDatabank({
    clients: [{ id: A, company_name: 'Klant A' }, { id: B, company_name: 'Klant B' }],
    invoices: [{ id: F, client_id: A, contract_id: null, status: 'te_versturen', description: 'Website', amount_excl: 1000, amount_incl: 1210, vat_pct: 21, invoice_date: NU, invoice_month: YM, due_date: NU, payment_term_days: 30, gebundeld_in: null, extern_factuurnummer: null, sent_at: null }],
    invoice_costs: [{ id: 'k', invoice_id: F, omschrijving: 'Freelancer', kostprijs_excl: 400, status: 'actief' }],
    recurring_invoices: [{ id: R, client_id: B, contract_id: null, description: 'Hosting', amount_excl: 65, amount_incl: 78.65, vat_pct: 21, start_month: YM, end_month: null, invoice_day: 'last', active: true, deleted_at: null, revenue_id: null }],
    [MAANDEN]: [{ id: 'm', recurring_id: R, month: YM, status: 'te_versturen', invoice_id: null, billing_date: null, sent_at: null, verwijderd_op: null }],
  }))
})
const factuur = () => db.tabellen.invoices[0], maand = () => db.tabellen[MAANDEN][0]
/** Intussen, op het scherm van een collega. */
const factureer = (rij: Rij) => { Object.assign(rij, { status: 'verstuurd', extern_factuurnummer: '2027-0017', sent_at: '2027-01-04T09:00:00+00:00' }) }
const weg = (id: string, o: Rij = {}) => roep(db, '/planner', 'POST', { body: { actie: 'verwijder', id, ...o } })
const wegUitVenster = (qs = '') => roep(db, '/[id]', 'DELETE', { id: F, qs })

test('wat intussen gefactureerd is, gaat niet weg vanuit een scherm waarop het nog open stond', async () => {
  // Een tabblad van voor deze versie zegt niet wat het toonde: dan telt wat er nu staat.
  for (const gezien of ['te_versturen', 'gepland', 'achterstallig', 'geannuleerd', undefined]) {
    factureer(factuur()); factureer(maand())
    for (const id of [`inv:${F}`, `rec:${R}:${YM}`]) for (const bereik of ['dit', 'toekomst']) {
      const r = await weg(id, { bereik, gezien })
      assert.deepEqual([r.status, r.body.error], [409, GEFACTUREERD], `${id} ${bereik} ${gezien}`)
    }
    const v = await wegUitVenster(gezien && `?gezien=${gezien}`)
    assert.deepEqual([v.status, v.body.error], [409, GEFACTUREERD], `venster ${gezien}`)
  }
  assert.deepEqual([db.schrijf, factuur().extern_factuurnummer, maand().status], [[], '2027-0017', 'verstuurd'])
})

test('een collega die net tussen het nakijken en het weghalen factureert, houdt zijn factuur', async () => {
  db.voor = (tabel, soort) => { if (tabel === 'invoices' && soort === 'delete') factureer(factuur()) }
  assert.equal((await weg(`inv:${F}`, { gezien: 'te_versturen' })).status, 409)
  assert.equal(db.tabellen.invoices.length, 1)
  assert.equal((await wegUitVenster()).status, 409)
  assert.equal(db.tabellen.invoices.length, 1)
})

test('ook een maand van een reeks die een collega net dan factureert, blijft staan', async () => {
  const VOLGENDE = shiftYM(YM, 1), GEFACTUREERDE = { recurring_id: R, month: shiftYM(YM, 2), status: 'verstuurd' }
  const vind = (month: string) => db.tabellen[MAANDEN].find((m) => m.month === month)
  // Is er al een latere maand gefactureerd, dan gaan met de toekomstige herhalingen alle open maanden tot daar weg.
  // Een maand waar nog niets mee gebeurde, heeft nog geen rij.
  for (const [bereik, welke] of [['dit', YM], ['toekomst', YM], ['toekomst', VOLGENDE]]) for (const metRij of [true, false]) {
    const rij: Rij = { recurring_id: R, month: welke, status: 'te_versturen', verwijderd_op: null }
    db.tabellen[MAANDEN] = [...(metRij ? [rij] : []), ...(bereik === 'toekomst' ? [{ ...GEFACTUREERDE }] : [])]
    db.voor = (tabel, soort) => { if (tabel === MAANDEN && soort !== 'select') { db.voor = null; if (!metRij) db.tabellen[MAANDEN].push(rij); factureer(rij) } }
    const r = await weg(`rec:${R}:${YM}`, { bereik, gezien: 'gepland' })
    assert.deepEqual([r.status, r.body.error], [409, 'Dit item is intussen aangepast. Herlaad de pagina.'], `${bereik} ${welke} ${metRij}`)
    assert.deepEqual([vind(welke)!.status, vind(welke)!.extern_factuurnummer, vind(welke)!.verwijderd_op], ['verstuurd', '2027-0017', null])
  }
  // Zonder collega gaat ze weg zoals altijd, ook als ze nog geen rij had.
  db.tabellen[MAANDEN] = []
  assert.equal((await weg(`rec:${R}:${YM}`, { gezien: 'gepland' })).status, 200)
  assert.deepEqual([vind(YM)!.status, !!vind(YM)!.verwijderd_op, vind(YM)!.billing_date], ['geannuleerd', true, billingDateFor(YM, 'last')])
})

test('ook annuleren en een reeks stopzetten laten staan wat een collega net dan factureert', async () => {
  const annuleer = (id: string) => roep(db, '/planner', 'POST', { body: { actie: 'annuleer', id } })
  const net = (tabel: string, rij: () => Rij) => { db.voor = (t, soort) => { if (t === tabel && soort === 'update') { db.voor = null; factureer(rij()) } } }
  net('invoices', factuur)
  assert.equal((await annuleer(`inv:${F}`)).status, 409)
  net(MAANDEN, maand)
  assert.equal((await annuleer(`rec:${R}:${YM}`)).status, 409)
  assert.deepEqual([factuur().status, maand().status, maand().extern_factuurnummer], ['verstuurd', 'verstuurd', '2027-0017'])
  Object.assign(maand(), { status: 'te_versturen', extern_factuurnummer: null, sent_at: null })
  net(MAANDEN, maand)
  assert.ok((await roep(db, '/recurring/[id]', 'DELETE', { id: R })).status >= 400)
  assert.deepEqual([maand().status, db.tabellen.recurring_invoices[0].deleted_at], ['verstuurd', null])

  // Zonder collega gaat het zoals altijd, ook voor een maand die nog geen rij had.
  Object.assign(factuur(), { status: 'te_versturen', extern_factuurnummer: null, sent_at: null })
  Object.assign(maand(), { status: 'te_versturen', extern_factuurnummer: null, sent_at: null })
  assert.deepEqual([(await annuleer(`inv:${F}`)).status, factuur().status, !!factuur().cancelled_at], [200, 'geannuleerd', true])
  assert.deepEqual([(await annuleer(`rec:${R}:${YM}`)).status, maand().status, !!maand().cancelled_at, maand().billing_date], [200, 'geannuleerd', true, billingDateFor(YM, 'last')])
  db.tabellen[MAANDEN] = []
  assert.deepEqual([(await annuleer(`rec:${R}:${YM}`)).status, maand().status, !!maand().cancelled_at], [200, 'geannuleerd', true])
})

test('een factuur die in een andere zit, gaat niet weg: haar artikelen staan daar en ze moet terug apart kunnen', async () => {
  const IN = '55555555-5555-4555-8555-555555555555'
  db.tabellen.invoices.push({ ...factuur(), id: IN, amount_excl: 2000 })
  Object.assign(factuur(), { status: 'geannuleerd', gebundeld_in: IN })
  for (const hoofd of ['te_versturen', 'verstuurd']) for (const gezien of ['te_versturen', 'geannuleerd']) {
    db.tabellen.invoices[1].status = hoofd
    const r = await weg(`inv:${F}`, { gezien })
    assert.deepEqual([r.status, r.body.error], [409, 'Deze factuur zit in een andere factuur. Zet ze daar eerst terug apart.'])
    assert.equal((await wegUitVenster(`?gezien=${gezien}`)).status, 409)
  }
  assert.deepEqual([db.tabellen.invoices.length, db.tabellen.invoice_costs.length], [2, 1])
})

test('verwijderen met de waarschuwing in beeld, en wat nog open staat, gaat zoals altijd', async () => {
  // Een maand met haar waarschuwing, een maand die nog open staat, en eentje uit een tabblad van voor deze versie.
  for (const [status, gezien] of [['verstuurd', 'verstuurd'], ['betaald', 'betaald'], ['gefactureerd', 'verstuurd'], ['te_versturen', 'gepland'], ['te_versturen', undefined]]) {
    Object.assign(maand(), { status, verwijderd_op: null })
    assert.equal((await weg(`rec:${R}:${YM}`, { gezien })).status, 200, `${status} ${gezien}`)
    assert.deepEqual([maand().status, !!maand().verwijderd_op], ['geannuleerd', true])
  }
  // Een gefactureerde maand met de toekomstige herhalingen: zij blijft staan, de reeks stopt erna.
  Object.assign(maand(), { status: 'verstuurd', verwijderd_op: null })
  assert.equal((await weg(`rec:${R}:${YM}`, { bereik: 'toekomst', gezien: 'verstuurd' })).status, 200)
  assert.deepEqual([maand().status, db.tabellen.recurring_invoices[0].end_month], ['verstuurd', YM])
  const f = structuredClone(factuur())
  for (const [status, doe] of [['betaald', () => weg(`inv:${F}`, { gezien: 'betaald' })], ['verstuurd', () => wegUitVenster('?gezien=verstuurd')], ['te_versturen', () => weg(`inv:${F}`)], ['te_versturen', () => wegUitVenster()]] as const) {
    db.tabellen.invoices = [{ ...f, status }]
    assert.equal((await doe()).status, 200, status)
    assert.deepEqual(db.tabellen.invoices, [])
  }
})

/** De schermen praten met de echte routes. */
const API = '/api/admin/invoices'
let methode: any = 'GET'
const vraag = globalThis.fetch
globalThis.fetch = ((url: string, init?: RequestInit) => { methode = init?.method ?? 'GET'; return vraag(url, init) }) as typeof fetch
const metRoutes = () => {
  server.antwoord = async ({ url, body }) => {
    const [pad, q] = url.split('?'), o = { qs: q ? `?${q}` : '', ...(body ? { body } : {}) }
    if (pad.endsWith('/keuzes')) return { klanten: [], contracten: [], instellingen: {} }
    const r = pad === `${API}/planner` ? await roep(db, '/planner', methode, o) : pad === `${API}/${F}` ? await roep(db, '/[id]', methode, { id: F, ...o }) : { status: 200, body: {} }
    return r.status === 200 ? r.body : new Error(r.body.error)
  }
}

test('de lijst: eerst de weigering, en na het vernieuwen met de waarschuwing gaat het wel', async () => {
  metRoutes()
  const { PlannerClient } = require('../app/admin/invoices/planner/planner-client') as typeof import('../app/admin/invoices/planner/planner-client')
  const s = await open(React.createElement(PlannerClient, { startWeergave: null, startDatum: null }))
  // De collega factureert terwijl deze lijst open staat: eerst de factuur, dan de maand van de reeks.
  for (const [klant, rij, isWeg] of [['Klant A', factuur, () => !db.tabellen.invoices.length], ['Klant B', maand, () => maand().status === 'geannuleerd']] as const) {
    await s.klik('Te factureren')
    factureer(rij())
    await s.klik(`${klant} verwijderen`)
    assert.doesNotMatch(s.tekst(), /staat al op gefactureerd/)
    await s.klik('Verwijderen')
    assert.deepEqual([meldingen.splice(0), rij()?.status], [[`fout: ${GEFACTUREERD}`], 'verstuurd'])
    // De lijst is vernieuwd: het staat nu bij Gefactureerd.
    assert.ok(!s.knoppen().includes(`${klant} verwijderen`))
    await s.klik('Gefactureerd')
    await s.klik(`${klant} verwijderen`)
    assert.match(s.tekst(), /Dit item staat al op gefactureerd/)
    await s.klik('Verwijderen')
    assert.deepEqual([meldingen.splice(0), isWeg()], [['Facturatie-item verwijderd.'], true])
  }
})

test('de factuur zelf: het venster zegt wat het toonde', async () => {
  metRoutes()
  const { FactuurEditor } = require('../app/admin/invoices/factuur-editor') as typeof import('../app/admin/invoices/factuur-editor')
  const venster = () => open(React.createElement(FactuurEditor, { invoiceId: F, onClose: () => {}, onSaved: () => {} }))
  const oud = await venster()
  factureer(factuur())
  await oud.klik('Verwijderen'); await oud.klik('Definitief verwijderen')
  assert.deepEqual([meldingen.splice(0), db.tabellen.invoices.length], [[`fout: ${GEFACTUREERD}`], 1])
  // Opnieuw geopend staat erbij dat ze al verstuurd is: dan mag het.
  const nieuw = await venster()
  assert.match(nieuw.tekst(), /Deze factuur is al verstuurd/)
  await nieuw.klik('Verwijderen'); await nieuw.klik('Definitief verwijderen')
  assert.deepEqual([meldingen.splice(0), db.tabellen.invoices.length], [['Factuur verwijderd.'], 0])
})
