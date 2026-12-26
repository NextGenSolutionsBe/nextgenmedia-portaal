// Vesting terwijl de databank hapert: geen tweede kaart, termijn of factuur, geen bedrag dat verdwijnt, en wat bij
// elkaar hoort (kaart en termijnen, termijn en factuur) zegt altijd hetzelfde.
// Uitvoeren: npx tsx --test tests/vesting-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const WAM = uuid(1), CONTRACT = uuid(2), T1 = uuid(3), T2 = uuid(4), FACTUUR = uuid(5), ANDER = uuid(6), OUD = uuid(7), NIEUW = uuid(8)

let db: ReturnType<typeof nepDatabank>
const NEP: Record<string, unknown> = {
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({}) },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: 'u', email: null }) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_s: unknown, f: unknown) => f },
  // Een kaart die nog nooit door alle drie getekend werd: echt te verwijderen.
  '@/lib/vesting-data-server': { laadVestingData: async () => ({}), akkoordVan: () => ({ stand: { laatsteVolledig: null }, inhoud: { soort: 'wam' } }) },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const vorige = M._load
M._load = function (req, ouder, main) { return req in NEP ? NEP[req] : vorige.call(this, req, ouder, main) }
const vesting = require('../app/api/admin/vesting/route') as Record<string, (r: NextRequest) => Promise<Response>>
const { POST: verwijder } = require('../app/api/admin/vesting/verwijderen/route') as { POST: (r: NextRequest) => Promise<Response> }

const vraag = (method: string, body?: object, qs = '') => new NextRequest(`http://app.test/x${qs}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
const roep = async (methode: 'POST' | 'PATCH' | 'DELETE', body?: object, qs = '') => { const r = await vesting[methode](vraag(methode, body, qs)); return { status: r.status, body: await r.json() as any } }
/** Eén vraag die mislukt: de hoeveelste keer (vanaf 1), of altijd. */
const mis = (welke: string, keer = 0) => { let n = 0; db.fout = (t, s) => (`${t}.${s}` === welke && (!keer || ++n === keer) ? 'canceling statement due to statement timeout' : undefined) }

const termijn = (r: Rij) => ({ volgnr: 1, periode: '2027-01', factuurdatum: '2027-01-15', bedrag_excl: 500, btw_pct: 21, status: 'gepland', invoice_id: null, notitie: null, ...r })
const maand = (n: number, r: Rij) => termijn({ volgnr: n, periode: `2027-0${n}`, factuurdatum: `2027-0${n}-15`, ...r })
const SCHEMA = { klant: 'Voorbeeld', start_datum: '2027-01-15', contract_maanden: 3, bedrag_per_factuur: 500, frequentie: 'maandelijks', btw_pct: 21 }
const begin = (t: Record<string, Rij[]>) => { db = nepDatabank({ vesting_wam: [], vesting_wam_termijnen: [], vesting_contracten: [], vesting_contract_termijnen: [], vesting_kosten: [], invoices: [], ...t }) }
const T = (tabel: string) => db.tabellen[tabel]

test('factuur voor een termijn: blijft de termijn achter, dan zegt de app dat, en nog eens klikken hangt ze aan dezelfde factuur', async () => {
  begin({ vesting_wam: [{ id: WAM, nr: 'CW-1', klant: 'Voorbeeld' }], vesting_wam_termijnen: [termijn({ id: T1, wam_id: WAM })] })
  const factuur = () => roep('POST', { resource: 'termijn', action: 'factuur', id: T1 })
  mis('vesting_wam_termijnen.update')
  assert.match((await factuur()).body.error, /geen tweede/)
  db.fout = null
  assert.match((await factuur()).body.error, /bestaat al een factuur/)
  const [t] = T('vesting_wam_termijnen')
  assert.deepEqual([T('invoices').length, t.status, t.invoice_id], [1, 'gefactureerd', T('invoices')[0].id])
})

test('termijn splitsen: welke stap er ook mislukt, het totaal blijft', async () => {
  begin({ vesting_contract_termijnen: [termijn({ id: T1, contract_id: CONTRACT, bedrag_excl: 1000 })] })
  const splits = () => roep('POST', { resource: 'contracttermijn', action: 'splits', id: T1, bedrag_excl: 400 })
  const bedragen = () => T('vesting_contract_termijnen').map((t) => t.bedrag_excl)
  for (const welke of ['insert', 'update']) {
    mis(`vesting_contract_termijnen.${welke}`)
    assert.equal((await splits()).status, 400)
    assert.deepEqual(bedragen(), [1000], welke)
  }
  db.fout = null
  assert.equal((await splits()).status, 200)
  assert.deepEqual(bedragen(), [400, 600])
})

test('facturen koppelen: niet te lezen wat er al is, dan komt er geen termijn terug en hangt een factuur nooit aan twee termijnen', async () => {
  const c = { klant: 'Voorbeeld', facturatiemodel: 'maandcontract', maandbedrag: 500, duur_maanden: 2, start_dienst: '2027-01-15', contract_id: OUD }
  // De tweede termijn is ooit met de hand weggehaald; de factuur hangt al aan een ander vestingcontract.
  begin({
    vesting_contracten: [{ id: CONTRACT, ...c }],
    vesting_contract_termijnen: [termijn({ id: T1, contract_id: CONTRACT }), termijn({ id: T2, contract_id: ANDER, invoice_id: FACTUUR })],
    invoices: [{ id: FACTUUR, contract_id: OUD, invoice_date: '2027-01-15', amount_excl: 500, amount_incl: 605, status: 'verstuurd' }],
  })
  for (const keer of [1, 3]) {
    mis('vesting_contract_termijnen.select', keer)
    assert.equal((await roep('POST', { resource: 'contracttermijn', action: 'koppel', contract_id: CONTRACT })).status, 400)
    assert.deepEqual(T('vesting_contract_termijnen').map((t) => t.invoice_id), [null, FACTUUR])
  }
  // Met de hand aan een termijn hangen: dezelfde regel.
  mis('vesting_contract_termijnen.select', 2)
  assert.equal((await roep('PATCH', { resource: 'contracttermijn', id: T1, invoice_id: FACTUUR })).status, 400)
  assert.equal(T('vesting_contract_termijnen')[0].invoice_id, null)
  db.fout = null
  assert.equal((await roep('PATCH', { resource: 'contracttermijn', id: T1, invoice_id: FACTUUR })).status, 409)
  // Hangt ze nergens aan, dan zegt de knop enkel "gekoppeld" als dat ook zo is.
  T('vesting_contract_termijnen')[1].invoice_id = null
  const koppel = () => roep('POST', { resource: 'contracttermijn', action: 'koppel', contract_id: CONTRACT })
  mis('vesting_contract_termijnen.update')
  assert.equal((await koppel()).status, 400)
  db.fout = null
  assert.deepEqual([(await koppel()).body.gekoppeld, T('vesting_contract_termijnen')[0].invoice_id], [1, FACTUUR])
})

test('nieuwe kaart: met al haar termijnen of niet, en opnieuw bewaren geeft er nooit twee', async () => {
  for (const [body, kaarten, termijnen] of [
    [{ resource: 'wam', ...SCHEMA }, 'vesting_wam', 'vesting_wam_termijnen'],
    [{ resource: 'contract', klant: 'Voorbeeld', ondertekend_op: '2027-01-15', facturatiemodel: 'maandcontract', maandbedrag: 500, duur_maanden: 3 }, 'vesting_contracten', 'vesting_contract_termijnen'],
  ] as const) {
    begin({})
    for (const [welke, keer] of [[`${termijnen}.insert`, 0], [`${termijnen}.select`, 0], [`${kaarten}.select`, 2]] as const) {
      mis(welke, keer)
      assert.equal((await roep('POST', body)).status, 400, welke)
      assert.equal(T(kaarten).length, 0, welke)
    }
    db.fout = null
    assert.equal((await roep('POST', body)).status, 200)
    assert.deepEqual([T(kaarten).length, T(termijnen).length], [1, 3])
    assert.equal(db.schrijf.filter((x) => x === `${termijnen}.insert`).length, 1) // in één vraag: er staat nooit maar een deel
  }
})

test('termijn met een factuur annuleren: de factuur mee, of geen van beide', async () => {
  begin({ vesting_wam_termijnen: [termijn({ id: T1, wam_id: WAM, status: 'gefactureerd', invoice_id: FACTUUR })], invoices: [{ id: FACTUUR, status: 'te_versturen' }] })
  const annuleer = () => roep('PATCH', { resource: 'termijn', id: T1, status: 'geannuleerd' })
  const stand = () => [T('vesting_wam_termijnen')[0].status, T('invoices')[0].status]
  mis('invoices.update')
  assert.equal((await annuleer()).status, 400)
  assert.deepEqual(stand(), ['gefactureerd', 'te_versturen'])
  db.fout = null
  assert.equal((await annuleer()).status, 200)
  assert.deepEqual(stand(), ['geannuleerd', 'geannuleerd'])
})

test('kaart aanpassen: volgen de termijnen niet, dan blijft de kaart zoals ze was en neemt opnieuw bewaren ze allemaal mee', async () => {
  const contract = { klant: 'Voorbeeld', facturatiemodel: 'maandcontract', maandbedrag: 500, duur_maanden: 3, start_dienst: '2027-01-15' }
  for (const [resource, kaarten, termijnen, veld, kaart] of [
    ['wam', 'vesting_wam', 'vesting_wam_termijnen', 'bedrag_per_factuur', SCHEMA],
    ['contract', 'vesting_contracten', 'vesting_contract_termijnen', 'maandbedrag', contract],
  ] as const) {
    begin({ [kaarten]: [{ id: WAM, ...kaart }], [termijnen]: [1, 2, 3].map((n) => maand(n, { id: uuid(20 + n), [`${resource}_id`]: WAM })) })
    const zet = () => roep('PATCH', { resource, id: WAM, [veld]: 600 })
    const stand = () => [T(kaarten)[0][veld], ...T(termijnen).map((t) => t.bedrag_excl)]
    for (const [welke, keer] of [[`${kaarten}.select`, 1], [`${termijnen}.select`, 1], [`${termijnen}.update`, 1]] as const) {
      mis(welke, keer)
      assert.equal((await zet()).status, 400, welke)
      assert.deepEqual(stand(), [500, 500, 500, 500], welke)
    }
    mis(`${termijnen}.update`, 2)
    assert.equal((await zet()).status, 400)
    db.fout = null
    assert.equal((await zet()).status, 200)
    assert.deepEqual(stand(), [600, 600, 600, 600])
  }
})

test('contractkaart: de som van haar kosten blijft, en ze hangt pas aan een ander contract als de facturen van het vorige los zijn', async () => {
  begin({
    vesting_contracten: [{ id: CONTRACT, klant: 'Voorbeeld', facturatiemodel: 'eenmalig', contract_id: OUD, uitgesloten_kosten: 250 }],
    vesting_contract_termijnen: [termijn({ id: T1, contract_id: CONTRACT, invoice_id: FACTUUR })],
    vesting_kosten: [{ id: uuid(30), vesting_contract_id: CONTRACT, bedrag: 250 }], invoices: [{ id: FACTUUR, contract_id: OUD, status: 'verstuurd' }],
  })
  const stand = () => [T('vesting_contracten')[0].uitgesloten_kosten, T('vesting_contracten')[0].contract_id, T('vesting_contract_termijnen')[0].invoice_id]
  mis('vesting_kosten.select')
  assert.equal((await roep('PATCH', { resource: 'contract', id: CONTRACT, uitgesloten_kosten: 0 })).status, 400)
  const ander = () => roep('PATCH', { resource: 'contract', id: CONTRACT, contract_id: NIEUW })
  for (const welke of ['vesting_contracten.select', 'invoices.select', 'vesting_contract_termijnen.update']) {
    mis(welke, 1)
    assert.equal((await ander()).status, 400, welke)
    assert.deepEqual(stand(), [250, OUD, FACTUUR], welke)
  }
  db.fout = null
  assert.equal((await ander()).status, 200)
  assert.deepEqual(stand(), [250, NIEUW, null])
})

test('verwijderen: niet te zien of er een factuur aan hangt, dan blijft het staan', async () => {
  begin({ vesting_wam: [{ id: WAM, nr: 'CW-1' }], vesting_wam_termijnen: [termijn({ id: T1, wam_id: WAM, invoice_id: FACTUUR })] })
  const pogingen = () => Promise.all([
    roep('DELETE', undefined, `?resource=termijn&id=${T1}`), roep('DELETE', undefined, `?resource=wam&id=${WAM}`),
    verwijder(vraag('POST', { onderwerp: 'wam', id: WAM, actie: 'verwijderen' })),
  ])
  mis('vesting_wam_termijnen.select')
  assert.deepEqual((await pogingen()).map((r) => r.status), [400, 400, 500])
  db.fout = null
  assert.deepEqual((await pogingen()).map((r) => r.status), [409, 409, 409])
  assert.deepEqual([T('vesting_wam').length, T('vesting_wam_termijnen').length], [1, 1])
})

test('één kaart per klantcontract: kwam het eerste antwoord niet aan, dan maakt nog eens klikken er geen tweede', async () => {
  begin({})
  const maak = () => roep('POST', { resource: 'contract', contract_id: OUD, omschrijving: 'Website', ...SCHEMA })
  assert.equal((await maak()).status, 200)
  const nog = await maak()
  assert.deepEqual([nog.status, T('vesting_contracten').length], [409, 1])
  assert.match(nog.body.error, /staat al bij Vesting/)
  // Een kaart zonder klantcontract (met de hand) mag er altijd bij.
  for (const n of [2, 3]) {
    assert.equal((await roep('POST', { resource: 'contract', omschrijving: 'Los', ondertekend_op: '2027-01-15', ...SCHEMA })).status, 200)
    assert.equal(T('vesting_contracten').length, n)
  }
  // Is niet te lezen of ze er al staat, dan komt er niets bij.
  mis('vesting_contracten.select')
  assert.equal((await roep('POST', { resource: 'contract', contract_id: ANDER, omschrijving: 'Website', ...SCHEMA })).status, 400)
  assert.equal(T('vesting_contracten').length, 3)
})
