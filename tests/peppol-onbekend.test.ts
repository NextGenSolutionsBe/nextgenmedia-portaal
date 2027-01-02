/**
 * Via Peppol versturen zonder duidelijk antwoord van Recommand: de factuur kan vertrokken zijn. Ze blijft dan
 * op bezig staan, telt als vertrokken en mag na drie minuten opnieuw, met hetzelfde nummer en dezelfde sleutel.
 * Enkel een echte weigering is mislukt. Er gaat nooit een vraag naar buiten: Recommand is hier nagebootst.
 * Draaien: npx tsx --test tests/peppol-onbekend.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, type Db } from './hulp-factuurroutes'
import { antwoordWeg } from './hulp-antwoord-weg'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FACTUUR_AFZENDER } from '../lib/facturen/factuur-document'
import { nogBezig, verzendSleutel } from '../lib/facturen/peppol'
/* eslint-disable @typescript-eslint/no-require-imports */
const { verstuurViaPeppol } = require('../lib/facturen/peppol-server') as typeof import('../lib/facturen/peppol-server')
const { uitgegevenNummer } = require('../lib/facturatie/factuurnummer-server') as typeof import('../lib/facturatie/factuurnummer-server')
const { syncUrenFacturen, wijzigUren } = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')
/* eslint-enable @typescript-eslint/no-require-imports */

process.env.RECOMMAND_API_KEY = 'test'
process.env.RECOMMAND_API_SECRET = 'test'

/** Wat Recommand op de verzending antwoordt; 'geen' = niets binnen de tijd, zonder body = iets onleesbaars. */
type Antwoord = 'geen' | { status: number; body?: unknown }
let antwoord: Antwoord = 'geen'
/** De sleutel van elke verzending die echt naar Recommand ging. */
let sleutels: string[] = []
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (url.includes('/v1/companies')) return Response.json({ companies: [{ id: 'b1', name: 'Test', enterpriseNumber: FACTUUR_AFZENDER.btwRuw.slice(2), isVerified: true }] })
  assert.match(url, /\/v1\/b1\/send$/)
  sleutels.push(String(new Headers(init?.headers).get('Idempotency-Key')))
  if (antwoord === 'geen') throw new Error('This operation was aborted')
  return new Response(antwoord.body === undefined ? '<html></html>' : JSON.stringify(antwoord.body), { status: antwoord.status })
}) as typeof fetch

/** Zoals in de databank: één actieve verzending per item en per nummer. */
function metIndexen(db: Db): Db {
  const from = db.from.bind(db)
  db.from = (tabel: string) => {
    const q = from(tabel), { insert } = q
    if (tabel !== 'factuur_peppol') return q
    q.insert = (d: Rij) => {
      const al = db.tabellen.factuur_peppol.some((r) => ['bezig', 'verstuurd'].includes(r.status) && (r.item_id === d.item_id || r.nummer === d.nummer))
      return al ? { select: () => ({ maybeSingle: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }) }) } : insert(d)
    }
    return q
  }
  return db
}
const wereld = (tabellen: Record<string, Rij[]> = {}) => { sleutels = []; return metIndexen(metKolommen(nepDatabank({ factuur_peppol: [], factuur_links: [], ...tabellen }))) }
const NR = '2027-0020'
function stuur(db: Db, a: Antwoord, nummer = NR, factuur = 'f1') {
  antwoord = a
  const itemId = `inv:${factuur}`
  return verstuurViaPeppol(db as never, { itemId, invoiceId: factuur, recurringId: null, maand: null, nummer, merk: 'nextgensolutions', ontvanger: '0208:0123456749', totaalIncl: 1210, door: 'Test', sleutel: verzendSleutel(itemId, nummer), body: {} })
}
/** Er gingen meer dan drie minuten voorbij. */
const later = (db: Db) => { for (const r of db.tabellen.factuur_peppol) r.created_at = r.updated_at = new Date(Date.now() - 4 * 60_000).toISOString() }
const stand = (db: Db) => db.tabellen.factuur_peppol.map((r) => [r.nummer, r.status])
const GELUKT = { status: 200, body: { success: true, id: 'doc_1', deliveryStatus: 'delivered' } }

const ONBEKEND: [string, Antwoord][] = [
  ['geen antwoord', 'geen'],
  ['een fout bij Recommand', { status: 502 }],
  ['een fout bij Recommand met uitleg', { status: 500, body: { success: false, errors: { root: ['Internal error'] } } }],
  ['een onleesbaar antwoord', { status: 200 }],
  ['Recommand weet het zelf niet', { status: 409, body: { success: false, code: 'idempotency_outcome_unknown' } }],
]
for (const [wat, a] of ONBEKEND) {
  test(`${wat}: de factuur blijft op bezig, en na drie minuten vertrekt dezelfde opnieuw`, async () => {
    const db = wereld()
    const u = await stuur(db, a)
    assert.equal(u.ok, false)
    assert.deepEqual(stand(db), [[NR, 'bezig']])
    assert.ok(!u.ok && u.verzending?.fout && u.verzending.fout.startsWith(u.fout), 'het scherm toont waarom')
    // Te vroeg: er vertrekt niets.
    const vroeg = await stuur(db, GELUKT)
    assert.deepEqual([vroeg.ok, sleutels.length], [false, 1])
    later(db)
    const dag = db.tabellen.factuur_peppol[0].created_at
    assert.equal((await stuur(db, GELUKT)).ok, true)
    assert.deepEqual(stand(db), [[NR, 'verstuurd']])
    assert.equal(db.tabellen.factuur_peppol[0].created_at, dag, 'de dag van de eerste poging staat op de factuur en blijft')
    assert.equal(db.tabellen.factuur_peppol[0].fout, null)
    assert.equal(sleutels.length, 2)
    assert.equal(sleutels[0], sleutels[1], 'dezelfde sleutel: Recommand stuurt ze nooit twee keer')
  })
}

test('Recommand nam ze aan, maar dat bewaren lukt niet: dat staat er, en na drie minuten maakt dezelfde verzending het af', async () => {
  const db = wereld()
  db.fout = (t, s) => (t === 'factuur_peppol' && s === 'update' ? 'canceling statement due to statement timeout' : undefined)
  const u = await stuur(db, GELUKT)
  // Als verstuurd terugkomen terwijl ze op bezig bleef staan: dan kwam er geen bevestiging, en kon ze ook nog als pdf naar Clearfacts.
  assert.ok(!u.ok && u.status === 500 && /Recommand nam de factuur aan.*Probeer het over 3 minuten opnieuw/.test(u.fout), JSON.stringify(u))
  assert.deepEqual(stand(db), [[NR, 'bezig']])
  db.fout = null
  later(db)
  assert.equal((await stuur(db, GELUKT)).ok, true)
  assert.deepEqual([stand(db), sleutels.length, sleutels[0] === sleutels[1]], [[[NR, 'verstuurd']], 2, true])
})

test('bewaard, maar het antwoord van de databank viel weg: gewoon verstuurd, dus de klant krijgt zijn bevestiging', async () => {
  const db = wereld()
  antwoordWeg(db, 'factuur_peppol', (r) => r.status === 'verstuurd')
  const u = await stuur(db, GELUKT)
  assert.ok(u.ok && u.verzending.status === 'verstuurd', JSON.stringify(u))
  assert.deepEqual([stand(db), sleutels.length], [[[NR, 'verstuurd']], 1])
})

test('een echte weigering is mislukt: verbeteren en meteen opnieuw versturen kan', async () => {
  for (const status of [400, 401, 403, 404, 422, 429]) {
    const db = wereld()
    const u = await stuur(db, { status, body: { success: false, errors: { veld: ['klopt niet'] } } })
    assert.equal(u.ok, false)
    assert.deepEqual(stand(db), [[NR, 'mislukt']], String(status))
    assert.equal((await stuur(db, GELUKT)).ok, true)
    assert.deepEqual(stand(db), [[NR, 'mislukt'], [NR, 'verstuurd']])
  }
})

test('na een poging zonder antwoord telt enkel een antwoord over de factuur zelf als weigering', async () => {
  // Niet over de factuur: of de vorige poging vertrok, blijft open.
  for (const a of [{ status: 401 }, { status: 403 }, { status: 404 }, { status: 429 }, { status: 422, body: { success: false, code: 'idempotency_conflict' } }]) {
    const db = wereld()
    await stuur(db, 'geen')
    later(db)
    const u = await stuur(db, a)
    assert.equal(u.ok, false)
    assert.deepEqual(stand(db), [[NR, 'bezig']], String(a.status))
    assert.doesNotMatch(String(db.tabellen.factuur_peppol[0].fout), /niets verstuurd/)
  }
  for (const status of [200, 400, 422]) {
    const db = wereld()
    await stuur(db, 'geen')
    later(db)
    await stuur(db, { status, body: { success: false, errors: { 'document.buyer.name': ['Required'] } } })
    assert.deepEqual(stand(db), [[NR, 'mislukt']], String(status))
  }
})

test('zolang het niet zeker is, vertrekt dezelfde factuur niet met een ander nummer', async () => {
  const db = wereld()
  await stuur(db, 'geen')
  later(db)
  const u = await stuur(db, GELUKT, '2027-0021')
  assert.ok(!u.ok && u.status === 409 && u.fout.includes(NR), 'de melding noemt het nummer van de vorige poging')
  assert.deepEqual([stand(db), sleutels.length], [[[NR, 'bezig']], 1])
  // Een andere factuur mag gewoon, maar niet met dat nummer.
  assert.equal((await stuur(db, GELUKT, NR, 'f2')).ok, false)
  assert.equal((await stuur(db, GELUKT, '2027-0021', 'f2')).ok, true)
  assert.deepEqual(stand(db), [[NR, 'bezig'], ['2027-0021', 'verstuurd']])
})

test('het item houdt zijn nummer zolang het niet zeker is, na een weigering niet', async () => {
  const db = wereld()
  await stuur(db, 'geen')
  assert.equal(await uitgegevenNummer(db as never, ['inv:f1']), NR)
  assert.equal(await uitgegevenNummer(db as never, ['inv:f2']), null)
  const geweigerd = wereld()
  await stuur(geweigerd, { status: 422, body: { success: false } })
  assert.equal(await uitgegevenNummer(geweigerd as never, ['inv:f1']), null)
})

test('de knop is drie minuten dicht, op het scherm en op de server gelijk', () => {
  const nu = Date.parse('2027-01-05T10:00:00Z'), van = (s: number, status = 'bezig') => ({ status, created_at: new Date(nu - s * 1000).toISOString() })
  assert.deepEqual([nogBezig(van(1), nu), nogBezig(van(179), nu), nogBezig(van(180), nu)], [true, true, false])
  assert.deepEqual([nogBezig(van(1, 'verstuurd'), nu), nogBezig(van(1, 'mislukt'), nu), nogBezig(null, nu)], [false, false, false])
})

test('uren op een factuur zonder duidelijk antwoord liggen vast; na een weigering volgt het item de uren weer', async () => {
  const KAART = '11111111-1111-4111-8111-111111111111', maand = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 7)
  const uur = (id: string): Rij => ({ id, kaart_id: KAART, datum: `${maand}-01`, minuten: 60, factuur_id: null, factureerbaar: true, bron: 'hand', user_id: 'u', wie_naam: 'Jan Voorbeeld', start_op: null, eind_op: null, verwijderd_op: null, created_at: `${maand}-01T10:00:00Z` })
  const U1 = 'bbbbbbbb-0000-4000-8000-000000000001', ik = { userId: 'u', email: null, naam: 'Jan Voorbeeld', zaakvoerder: true }
  const db = wereld({
    uitvoering_kaarten: [{ id: KAART, titel: 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: 'k1', contract_id: null, opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: 100, projectwaarde: null }],
    clients: [{ id: 'k1' }], project_uren: [uur(U1)], invoices: [], project_facturen: [], invoice_lines: [],
  })
  const ronde = async () => { for (const f of db.tabellen.invoices) f.updated_at = '2026-01-05T10:00:00.000000+00:00'; await syncUrenFacturen(db as never, KAART, 'Test') }
  await ronde()
  const f = db.tabellen.invoices[0]
  await stuur(db, 'geen', NR, f.id)
  db.tabellen.project_uren.push(uur('bbbbbbbb-0000-4000-8000-000000000002'))
  await ronde()
  assert.deepEqual(db.tabellen.invoices.map((x) => x.amount_excl), [100, 100], 'het nieuwe uur staat op het volgende item')
  await assert.rejects(wijzigUren(db as never, U1, { duur: '3u' }, ik), /liggen vast/)

  later(db)
  await stuur(db, { status: 422, body: { success: false, errors: { veld: ['klopt niet'] } } }, NR, f.id)
  await wijzigUren(db as never, U1, { duur: '3u' }, ik)
  await ronde()
  assert.deepEqual(db.tabellen.invoices.map((x) => x.amount_excl), [400, 0], 'beide uren staan weer op dit item, geen uur twee keer')
})
