/**
 * Facturen uit een contract terwijl de databank hapert: elke factuur komt er volledig of niet, en wat ontbreekt blijft
 * nooit stil weg: bij Slim invullen zegt het scherm het, na het tekenen vult de planner het zelf aan.
 * Uitvoeren: npx tsx --test tests/contractfacturen-compleet.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { looksInternal } from '../lib/api-error'

const CONTRACT = '44444444-4444-4444-8444-444444444444', KLANT = '22222222-2222-4222-8222-222222222222'
const HAPERT = 'geen verbinding vrij'
let db: any
delete process.env.ANTHROPIC_API_KEY
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => undefined },
  '@/lib/bedrijven/betaaltermijn-server': { betaaltermijnVan: async () => 30 },
  '@/lib/branding/server': { brandingFacturenVan: async () => new Map() },
  '@/lib/audit': { logAudit: async () => undefined }, '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...r: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...r) }
const { planFacturenUitContract, planNietGelukteFacturen, voegFacturenToe } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')

beforeEach(() => {
  console.error = () => {}
  db = nepDatabank({
    clients: [{ id: KLANT, company_name: 'Garage', btw_nummer: 'BE0403170701' }], invoices: [], invoice_lines: [], recurring_invoices: [], contract_facturatie_log: [], invoice_wijzigingen: [],
    contracts: [{ id: CONTRACT, title: 'Social media', status: 'signed', client_id: KLANT, signed_at: '2026-12-10T10:00:00Z', bedrijf: 'nextgenmedia', invoice_frequency: 'maandelijks', expected_invoice_count: 3, expected_invoice_amount_excl: 500, contract_waarde_excl: 1500, first_invoice_date: '2027-01-01', start_date: '2027-01-01' }],
  })
  // De nagebootste databank kent geen .gte; alles hier is van vandaag.
  const from = db.from
  db.from = (tabel: string) => { const q = from(tabel); q.gte = () => q; return q }
})
const plan = () => planFacturenUitContract(db, CONTRACT) as Promise<any>
const er = () => db.tabellen.invoices.map((f: any) => String(f.voorstel_sleutel).split(':')[1]).sort()
const log = () => db.tabellen.contract_facturatie_log.at(-1)
/** Elke factuur heeft precies één regel met een omschrijving, en elke regel hoort bij een factuur die er is. */
const volledig = () => {
  assert.deepEqual(db.tabellen.invoice_lines.map((r: any) => r.invoice_id).sort(), db.tabellen.invoices.map((f: any) => f.id).sort())
  assert.ok(db.tabellen.invoice_lines.every((r: any) => r.omschrijving))
}
/** Deze keren (1 = de eerste) mislukt het bewaren in deze tabel. */
const mislukt = (tabel: string, keren: number[]) => { let n = 0; db.fout = (t: string, soort: string) => (t === tabel && soort === 'insert' && keren.includes(++n) ? HAPERT : undefined) }

test('alles gaat goed: drie facturen met hun omschrijving, en de planner heeft niets te doen', async () => {
  const r = await plan()
  assert.deepEqual([r.status, r.aantal, r.nietGelukt], ['gepland', 3, []])
  assert.deepEqual(er(), ['2027-01', '2027-02', '2027-03']); volledig()
  assert.deepEqual([log().sync_status, await planNietGelukteFacturen(db), er().length], ['ok', 0, 3])
})

test('één hapering onderweg merkt niemand: de app probeert het meteen nog eens', async () => {
  for (const tabel of ['invoices', 'invoice_lines']) {
    db.tabellen.invoices.length = db.tabellen.invoice_lines.length = 0
    mislukt(tabel, [2])
    assert.equal((await plan()).aantal, 3, tabel)
    assert.equal(er().length, 3, tabel); volledig()
  }
})

test('blijft één factuur mislukken, dan komen de andere er en vult de planner ze later aan', async () => {
  for (const tabel of ['invoices', 'invoice_lines']) {
    db.tabellen.invoices.length = db.tabellen.invoice_lines.length = db.tabellen.contract_facturatie_log.length = 0
    mislukt(tabel, [2, 3])
    const r = await plan()
    assert.deepEqual([r.aantal, r.nietGelukt.length, er()], [2, 1, ['2027-01', '2027-03']], tabel); volledig()
    assert.equal(log().sync_status, 'fout')
    // De planner treft de databank nog altijd stuk: niets half, en de volgende ronde opnieuw.
    mislukt(tabel, [1, 2])
    assert.deepEqual([await planNietGelukteFacturen(db), er().length, log().sync_status], [0, 2, 'fout']); volledig()
    db.fout = null
    assert.deepEqual([await planNietGelukteFacturen(db), er(), log().sync_status], [1, ['2027-01', '2027-02', '2027-03'], 'ok']); volledig()
    assert.equal(await planNietGelukteFacturen(db), 0)
    assert.equal(er().length, 3)
  }
})

test('de planner voegt niets toe wat het team intussen zelf maakte, en niets aan een contract dat niet meer doorgaat', async () => {
  mislukt('invoices', [2, 3])
  await plan(); db.fout = null
  const maand = log().details.niet_gelukt[0]
  db.tabellen.invoices.push({ id: 'zelf', contract_id: CONTRACT, invoice_month: maand.datum.slice(0, 7), invoice_date: maand.datum, amount_excl: 500, status: 'te_versturen' })
  assert.deepEqual([await planNietGelukteFacturen(db), db.tabellen.invoices.length], [0, 3])
  // Zelfde begin, maar het contract werd intussen geannuleerd.
  db.tabellen.invoices.pop(); Object.assign(log(), { sync_status: 'fout', details: { niet_gelukt: [maand] } })
  db.tabellen.contracts[0].status = 'geannuleerd'
  assert.deepEqual([await planNietGelukteFacturen(db), db.tabellen.invoices.length], [0, 2])
})

test('twee facturen met hetzelfde bedrag in dezelfde maand: mislukt er één, dan komt net die er nog bij', async () => {
  await plan()
  const [jan] = db.tabellen.invoices
  // Voorschot en saldo (of twee diensten) van € 500 in januari: de tweede raakte niet bewaard.
  const f = { sleutel: 'p2:2027-01', periode: '2027-01', van: '2027-01-01', tot: '2027-01-31', datum: jan.invoice_date, titel: 'Advertenties', omschrijving: 'Beheer van de advertenties.', bedrag: 500, btw: 21, eenheid: 'forfait', post: 1 }
  Object.assign(log(), { sync_status: 'fout', details: { ...log().details, niet_gelukt: [f] } })
  assert.deepEqual([await planNietGelukteFacturen(db), er(), log().sync_status], [1, ['2027-01', '2027-02', '2027-03', 'p2'], 'ok']); volledig()
  assert.equal(await planNietGelukteFacturen(db), 0)
  // Staat dat bedrag intussen in een maandreeks, dan komt er geen factuur bij.
  db.tabellen.invoices.pop(); db.tabellen.invoice_lines.pop()
  Object.assign(log(), { sync_status: 'fout', details: { invoice_ids: db.tabellen.invoices.map((x: any) => x.id), niet_gelukt: [f] } })
  db.tabellen.recurring_invoices.push({ id: 'reeks', contract_id: CONTRACT, active: true, deleted_at: null, start_month: f.datum.slice(0, 7), end_month: null, invoice_day: 'last', amount_excl: 500 })
  assert.deepEqual([await planNietGelukteFacturen(db), er().length, log().sync_status], [0, 3, 'ok'])
})

test('valt de databank midden in het plannen weg, dan maakt de planner het af: niets half, niets dubbel', async () => {
  // Weg na de zoveelste bewaarde factuur (haar regel lukt al niet meer) of regel, tot de databank er weer is.
  for (const [tabel, na] of [['invoices', 1], ['invoice_lines', 1], ['invoices', 3], ['invoice_lines', 3]] as const) {
    for (const t of ['invoices', 'invoice_lines', 'contract_facturatie_log']) db.tabellen[t].length = 0
    db.fout = null; db.voor = null
    let gelukt = 0, weg = false
    db.voor = (t: string, soort: string) => { if (gelukt >= na) weg = true; if (t === tabel && soort === 'insert') gelukt++ }
    db.fout = () => (weg ? HAPERT : undefined)
    await plan().catch(() => null)
    db.fout = null; db.voor = null
    assert.equal(log().sync_status, 'bezig', `${tabel} ${na}`)
    // Kan het plannen nog bezig zijn, dan blijft de planner eraf.
    log().created_at = new Date().toISOString()
    assert.equal(await planNietGelukteFacturen(db), 0)
    log().created_at = new Date(Date.now() - 20 * 60_000).toISOString()
    await planNietGelukteFacturen(db)
    assert.deepEqual([er(), log().sync_status], [['2027-01', '2027-02', '2027-03'], 'ok'], `${tabel} ${na}`); volledig()
    assert.equal(await planNietGelukteFacturen(db), 0)
  }
})

test('haalde het team weg wat de app klaarzette, dan voegt de planner er niets meer aan toe', async () => {
  for (const weg of [(f: any) => { f.status = 'geannuleerd' }, () => { db.tabellen.invoices.length = 0 }]) {
    for (const t of ['invoices', 'invoice_lines', 'contract_facturatie_log']) db.tabellen[t].length = 0
    mislukt('invoices', [2, 3])
    await plan(); db.fout = null
    db.tabellen.invoices.slice().forEach(weg)
    const voor = db.tabellen.invoices.length
    assert.deepEqual([await planNietGelukteFacturen(db), db.tabellen.invoices.length], [0, voor])
  }
})

test('lukt geen enkele factuur, dan is dat een fout: het contract blijft vragen om facturen', async () => {
  db.fout = (t: string, soort: string) => (t === 'invoices' && soort === 'insert' ? HAPERT : undefined)
  await assert.rejects(plan(), /geen verbinding/)
  assert.deepEqual([er(), db.tabellen.contract_facturatie_log], [[], []])
})

test('Slim invullen: wat niet lukte staat in de melding, en nog eens toevoegen geeft geen dubbels', async () => {
  const f = (maand: string) => ({ sleutel: maand, periode: maand, van: `${maand}-01`, tot: `${maand}-28`, datum: `${maand}-28`, titel: `Beheer ${maand}`, omschrijving: 'Beheer.', bedrag: 500, btw: 21, eenheid: 'maand', post: 0 })
  const drie = ['2027-01', '2027-02', '2027-03'].map(f)
  mislukt('invoice_lines', [2, 3])
  await assert.rejects(voegFacturenToe(db, CONTRACT, drie), /2 van de 3 facturen staan bij Te factureren\. Niet gelukt: Beheer 2027-02\./)
  volledig(); db.fout = null
  assert.deepEqual(await voegFacturenToe(db, CONTRACT, drie), { toegevoegd: 1, overgeslagen: 2 })
  assert.equal(er().length, 3); volledig()
})

test('Slim invullen: lukken er meerdere niet, dan blijft de melding kort genoeg om te tonen', async () => {
  const f = (n: number) => ({ sleutel: `p${n}`, periode: `2027-0${n}`, van: `2027-0${n}-01`, tot: `2027-0${n}-28`, datum: `2027-0${n}-28`, titel: `Sociale media management en contentproductie voor maand ${n} van het contract`, omschrijving: 'Beheer.', bedrag: 500 + n, btw: 21, eenheid: 'maand', post: 0 })
  const zes = [1, 2, 3, 4, 5, 6].map(f)
  for (const weg of [[2, 3], [2, 3, 5, 6, 8, 9]]) {
    db.tabellen.invoices = []; db.tabellen.invoice_lines = []
    mislukt('invoices', weg)
    const e = await voegFacturenToe(db, CONTRACT, zes).then(() => null, (x: Error) => x)
    db.fout = null
    assert.match(e?.message ?? '', /van de 6 facturen staan bij Te factureren/)
    assert.equal(looksInternal(e!.message), false, e!.message)
  }
})

test('kwam het antwoord van de databank niet terug, dan komt er geen tweede en blijft de regel niet weg', async () => {
  // De factuur is bewaard, maar de app krijgt een fout terug.
  const from = db.from; let keer = 0
  db.from = (t: string) => {
    const q = from(t)
    if (t !== 'invoices') return q
    const insert = q.insert
    q.insert = (rij: any) => {
      const uit = insert.call(q, rij)
      if (++keer !== 1) return uit
      return { select: () => ({ single: async () => { await uit.select('id').single(); return { data: null, error: { message: HAPERT } } } }) }
    }
    return q
  }
  assert.equal((await plan()).aantal, 3)
  assert.equal(er().length, 3); volledig()
})
