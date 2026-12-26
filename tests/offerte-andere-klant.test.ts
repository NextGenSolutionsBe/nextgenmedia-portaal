// Een concept (of een kopie) krijgt een andere klant: de kaart in de Pipeline klopt daarna nog. Anders zet het akkoord van klant B
// de kaart van klant A op Voorstel aanvaard. Uitvoeren: npx tsx --test tests/offerte-andere-klant.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const echt = globalThis.fetch
// De opslag kent elk bestand waar de app naar vraagt.
globalThis.fetch = (async (u: any, init: RequestInit = {}) => {
  if (new URL(String(u)).pathname.includes('/object/list/')) return new Response(JSON.stringify([{ name: JSON.parse(String(init.body)).search, metadata: { size: 10 } }]), { headers: { 'content-type': 'application/json' } })
  return echt(u, init)
}) as typeof fetch
// Wat een collega doet terwijl de pdf gemaakt wordt.
let tijdensPdf = () => {}
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === '@/lib/offerte-pdf') return { maakOffertePdf: async () => { tijdensPdf(); return new Uint8Array([1]) } }
  const m = vorige.call(this, req, ...rest)
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
const { createClient } = require('@supabase/supabase-js') as typeof import('@supabase/supabase-js')
const { maakOpgemaakteOfferte, wijzigOpgemaakteOfferte } = require('../lib/offertes-opmaak-server') as typeof import('../lib/offertes-opmaak-server')

const A = 'aaaaaaaa-1111-4111-8111-111111111111', B = 'bbbbbbbb-1111-4111-8111-111111111111'
const O1 = 'cccccccc-1111-4111-8111-111111111111', K1 = 'dddddddd-1111-4111-8111-111111111111', K2 = 'dddddddd-2222-4111-8111-111111111111'
const DOOR = { userId: null, email: null }
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, 'test') as any
const inhoud = (naam = 'Nieuwe website') => ({ algemeen: { projectnaam: naam, datum: '2026-12-20', geldig_tot: '2099-01-31', offertenummer: 'OF-2026-001' }, diensten: ['website'], fiches: {}, prijs: { setup: '1000', btw: '21' }, extra: [] })
const invoer = (klant: string, extra: object = {}) => ({ client_id: klant, merk: 'nextgenmedia', verantwoordelijke: 'bram', inhoud: inhoud(), minimum_reden: 'enkel om te testen', ...extra })
const kaart = (id: string) => rijen('opdrachten').find((k) => k.id === id)
const offerte = (id: string) => rijen('offertes').find((o) => o.id === id)!

beforeEach(() => {
  leegDb(); console.warn = () => {}; tijdensPdf = () => {}
  db.tabellen = {
    clients: [{ id: A, company_name: 'Bakkerij Voorbeeld BV' }, { id: B, company_name: 'Garage Proef BV' }],
    offertes: [{ id: O1, bron: 'opgemaakt', status: 'concept', client_id: A, klant_naam: 'Bakkerij Voorbeeld BV', opdracht_id: K1, titel: 'Nieuwe website', merk: 'nextgenmedia', offertenummer: 'OF-2026-001', pdf_pad: 'offertes/x/a.pdf', inhoud: inhoud(), token: 't1' }],
    opdrachten: [{ id: K1, client_id: A, klant_vrij: null, titel: 'Nieuwe website', status: 'voorstel_voorgelegd', diensten: ['webdesign'], merk: 'nextgenmedia', bedrag_excl: 900, aangemaakt_door_offerte: O1, contract_id: null, created_at: '2026-12-20T10:00:00Z' }],
    opdracht_notities: [{ id: 'n1', opdracht_id: K1, soort: 'systeem', tekst: 'Kaart aangemaakt bij de offerte "Nieuwe website".' }],
  }
})

test('de kaart die de app voor dit concept maakte, volgt de nieuwe klant', async () => {
  const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(B))
  assert.deepEqual([o.client_id, o.opdracht_id], [B, K1])
  assert.deepEqual([rijen('opdrachten').length, kaart(K1)!.client_id, kaart(K1)!.klant_vrij, kaart(K1)!.bedrag_excl], [1, B, null, 1000])
})

test('hangt er al iets aan die kaart, dan blijft ze bij de vorige klant en krijgt de offerte een eigen kaart', async () => {
  rijen('opdracht_notities').push({ id: 'n2', opdracht_id: K1, soort: 'notitie', tekst: 'Belt maandag terug.' })
  const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(B))
  assert.deepEqual([kaart(K1)!.client_id, kaart(K1)!.bedrag_excl, rijen('opdrachten').length], [A, 900, 2])
  assert.ok(o.opdracht_id && o.opdracht_id !== K1)
  assert.deepEqual([offerte(O1).opdracht_id, kaart(o.opdracht_id!)!.client_id, kaart(o.opdracht_id!)!.status], [o.opdracht_id, B, 'voorstel_voorgelegd'])
})

test('een kopie voor een andere klant gaat naar de lopende kaart van die klant', async () => {
  rijen('offertes').push({ ...offerte(O1), id: K2.replace(/^d/, 'e'), offertenummer: 'OF-2026-002', token: 't2' })
  rijen('opdrachten').push({ id: K2, client_id: B, klant_vrij: null, titel: 'Website', status: 'open', diensten: ['webdesign'], merk: 'nextgenmedia', contract_id: null, created_at: '2026-12-01T10:00:00Z' })
  const kopie = K2.replace(/^d/, 'e')
  const o = await wijzigOpgemaakteOfferte(admin, kopie, { ...invoer(B), inhoud: { ...inhoud(), algemeen: { ...inhoud().algemeen, offertenummer: 'OF-2026-002' } } })
  assert.equal(o.opdracht_id, K2)
  assert.deepEqual([rijen('opdrachten').length, kaart(K1)!.client_id, kaart(K1)!.bedrag_excl, kaart(K2)!.status, offerte(O1).opdracht_id], [2, A, 900, 'voorstel_voorgelegd', K1])
})

test('een verstuurde offerte aanpassen voor een andere klant: de kopie hangt niet aan de kaart van de vorige', async () => {
  offerte(O1).status = 'verstuurd'
  const zelfde = await maakOpgemaakteOfferte(admin, invoer(A, { opdracht_id: K1, kopie_van: O1, inhoud: { ...inhoud(), algemeen: { ...inhoud().algemeen, offertenummer: '' } } }), DOOR)
  assert.deepEqual([zelfde.opdracht_id, rijen('opdrachten').length], [K1, 1])
  const ander = await maakOpgemaakteOfferte(admin, invoer(B, { opdracht_id: K1, kopie_van: O1, inhoud: { ...inhoud(), algemeen: { ...inhoud().algemeen, offertenummer: '' } } }), DOOR)
  assert.ok(ander.opdracht_id && ander.opdracht_id !== K1)
  assert.deepEqual([kaart(K1)!.client_id, kaart(ander.opdracht_id!)!.client_id, offerte(O1).opdracht_id], [A, B, K1])
})

test('een offerte die bewust op de kaart van iemand anders hangt, blijft daar; ook als enkel de tekst verandert', async () => {
  kaart(K1)!.client_id = B; kaart(K1)!.aangemaakt_door_offerte = null
  rijen('clients').push({ id: K2, company_name: 'Holding Test NV' })
  for (const klant of [A, K2]) {
    const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(klant))
    assert.deepEqual([o.client_id, o.opdracht_id, kaart(K1)!.client_id, rijen('opdrachten').length], [klant, K1, B, 1])
  }
})

test('heeft de nieuwe klant al een lopende kaart voor dit werk, dan komt de offerte daarop; de lege eigen kaart verdwijnt', async () => {
  rijen('opdrachten').push({ id: K2, client_id: B, klant_vrij: null, titel: 'Website', status: 'open', diensten: ['webdesign'], merk: 'nextgenmedia', contract_id: null, created_at: '2026-12-01T10:00:00Z' })
  const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(B))
  assert.deepEqual([o.opdracht_id, rijen('opdrachten').map((k) => [k.id, k.client_id])], [K2, [[K2, B]]])
})

test('heen en terug: de offerte komt weer op de kaart met de notitie, er blijft geen tweede over', async () => {
  rijen('opdracht_notities').push({ id: 'n2', opdracht_id: K1, soort: 'notitie', tekst: 'Belt maandag terug.' })
  await wijzigOpgemaakteOfferte(admin, O1, invoer(B))
  const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(A))
  assert.deepEqual([o.opdracht_id, rijen('opdrachten').map((k) => [k.id, k.client_id])], [K1, [[K1, A]]])
})

test('de klant werd verwijderd en je kiest een andere: de eigen kaart krijgt die ook', async () => {
  Object.assign(kaart(K1)!, { client_id: null }); offerte(O1).client_id = null
  await wijzigOpgemaakteOfferte(admin, O1, invoer(B))
  assert.deepEqual([kaart(K1)!.client_id, rijen('opdrachten').length], [B, 1])
})

test('is de kaart of iets dat eraan kan hangen even niet te lezen, dan is er niets bewaard', async () => {
  for (const tabel of ['opdrachten', 'klant_meetings', 'cost_entries']) {
    db.leesfout = (t) => (t === tabel ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
    await assert.rejects(wijzigOpgemaakteOfferte(admin, O1, invoer(B)), tabel)
    db.leesfout = null
    assert.deepEqual([offerte(O1).client_id, kaart(K1)!.client_id, rijen('opdrachten').length], [A, A, 1], tabel)
  }
})

test('een ander bedrijf op het concept: de eigen kaart verhuist mee naar dat bord', async () => {
  await wijzigOpgemaakteOfferte(admin, O1, invoer(A, { merk: 'nextgensolutions' }))
  assert.deepEqual([kaart(K1)!.merk, kaart(K1)!.client_id], ['nextgensolutions', A])
  // Zette iemand de kaart bewust bij een ander bedrijf of een andere klant, dan blijft dat zo.
  Object.assign(kaart(K1)!, { merk: 'nextgenmedia', client_id: B })
  await wijzigOpgemaakteOfferte(admin, O1, invoer(A, { merk: 'nextgensolutions' }))
  assert.deepEqual([kaart(K1)!.merk, kaart(K1)!.client_id], ['nextgenmedia', B])
})

test('hangt er al een contract aan de eigen kaart, dan blijft ze bij haar bedrijf en krijgt de offerte er een van het andere', async () => {
  kaart(K1)!.contract_id = K2
  const o = await wijzigOpgemaakteOfferte(admin, O1, invoer(A, { merk: 'nextgensolutions' }))
  assert.deepEqual([kaart(K1)!.merk, kaart(K1)!.contract_id], ['nextgenmedia', K2])
  assert.ok(o.opdracht_id !== K1)
  assert.deepEqual([kaart(o.opdracht_id!)!.merk, kaart(o.opdracht_id!)!.client_id, rijen('opdrachten').length], ['nextgensolutions', A, 2])
})

test('bewaart of verstuurt een collega de offerte terwijl de pdf gemaakt wordt, dan blijft zijn versie staan', async () => {
  offerte(O1).updated_at = '2026-12-20T10:00:00+00:00'
  const zijn = { titel: 'Zijn titel', updated_at: '2026-12-20T10:05:00+00:00' }
  tijdensPdf = () => { Object.assign(offerte(O1), zijn) }
  await assert.rejects(wijzigOpgemaakteOfferte(admin, O1, invoer(A)), /Dit werd intussen aangepast\. Herlaad de pagina\./)
  assert.deepEqual([offerte(O1).titel, offerte(O1).bedrag_excl, offerte(O1).status], ['Zijn titel', undefined, 'concept'])
  tijdensPdf = () => { Object.assign(offerte(O1), { status: 'verstuurd', updated_at: '2026-12-20T10:06:00+00:00' }) }
  await assert.rejects(wijzigOpgemaakteOfferte(admin, O1, invoer(A)), /intussen verstuurd/)
  // Daarna gewoon opnieuw.
  tijdensPdf = () => {}; offerte(O1).status = 'concept'
  assert.equal((await wijzigOpgemaakteOfferte(admin, O1, invoer(A))).titel, 'Nieuwe website')
})
