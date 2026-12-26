// De Pipeline als de databank even niet meewerkt: geen dubbele kaart, geen kaart die vanzelf verschuift, geen
// btw-nummer overschreven, en wat iemand typte verdwijnt nooit stil.
// Uitvoeren: npx tsx --test tests/pipeline-leesfout.test.ts
import { stand, maakAdmin, type Db, type Rij } from './hulp-pipeline-nep'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { before, beforeEach, test } from 'node:test'
import { NextRequest } from 'next/server'

// Wie wat mag, staat in een eigen test: hier mag de zaakvoerder alles.
const M = Module as unknown as { _load: (...a: unknown[]) => unknown }
const laad = M._load
M._load = function (...a) { return a[0] === '@/lib/uitvoering/rechten-server' ? { weigerActie: async () => null } : laad.apply(this, a) }

/* eslint-disable @typescript-eslint/no-require-imports */
const pipeline = require('../app/api/admin/opdrachten/route') as typeof import('../app/api/admin/opdrachten/route')
const aanvullen = require('../app/api/admin/opdrachten/aanvullen/route') as typeof import('../app/api/admin/opdrachten/aanvullen/route')
const { kaartVoorContract } = require('../lib/opdrachten-contracten') as typeof import('../lib/opdrachten-contracten')
const { kaartVoorOfferte, naOfferteAkkoord } = require('../lib/opdrachten-offertes') as typeof import('../lib/opdrachten-offertes')
const { maakKaartUitMail } = require('../lib/mail-opvolging/projecten-server') as typeof import('../lib/mail-opvolging/projecten-server')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [KLANT, KAART, ANDERE, CONTRACT, OFFERTE, VOORSTEL, DEAL, FACTUUR] = [1, 11, 12, 21, 31, 41, 51, 61].map(id)
const BTW = 'BE0123456749', ANDER_BTW = 'BE0987654394'

const kaart = (extra: Rij = {}): Rij => ({
  id: KAART, titel: 'Website', client_id: KLANT, klant_vrij: null, status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: ['webdesign'], btw_nummer: null,
  contract_id: null, invoice_id: null, ngs_deal_id: null, lead_id: null, auto_status: null, verantwoordelijke: 'Bram', created_at: '2026-12-01T10:00:00Z', ...extra,
})
const basis = (): Db => ({
  clients: [{ id: KLANT, company_name: 'Bakkerij Peeters', btw_nummer: BTW, sales_verantwoordelijke: 'Bram' }],
  contracts: [{ id: CONTRACT, title: 'Website', status: 'getekend', client_id: KLANT, contract_type: null, bedrijf: 'nextgenmedia', ngs_deal_id: null, bestelbon_nummer: null, created_at: '2026-12-10T10:00:00Z' }],
  offertes: [{ id: OFFERTE, titel: 'Website', status: 'verstuurd', merk: 'nextgenmedia', client_id: KLANT, klant_naam: 'Bakkerij Peeters', opdracht_id: null, bedrag_excl: 1995 }],
  opdrachten: [kaart()],
  opdracht_notities: [],
})
/** Elke vraag van deze soort op deze tabel mislukt; met `keer` enkel de zoveelste. */
const stuk = (modus: string, tabel: string, keer = 0) => { let n = 0; stand.faal = (m, t) => m === modus && t === tabel && (++n === keer || !keer) }
const heel = () => { stand.faal = () => false }
const vraag = (method: string, body: unknown) => new NextRequest('https://app.test/api/admin/opdrachten', { method, body: JSON.stringify(body) })
const nieuw = (extra: Rij = {}) => pipeline.POST(vraag('POST', { titel: 'Website', client_id: KLANT, verantwoordelijke: 'Bram', diensten: ['webdesign'], ...extra }))
const zet = (velden: Rij) => pipeline.PATCH(vraag('PATCH', { id: KAART, ...velden }))
const vind = (kid = KAART) => stand.db.opdrachten.find((o) => o.id === kid)!
const notities = () => stand.db.opdracht_notities.map((n) => String(n.tekst))

// Het vangnet van het bord loopt na de eerste keer openen (hoogstens om de twee minuten): hier op een leeg bord.
before(async () => { stand.ik = 'baas'; await pipeline.GET(); await new Promise((r) => setTimeout(r, 20)) })
beforeEach(() => { stand.db = basis(); stand.ik = 'baas'; heel() })

test('nieuwe kaart: kan de app niet nakijken of er al een is, dan komt er geen tweede', async () => {
  stuk('select', 'opdrachten')
  assert.equal((await nieuw()).ok, false)
  assert.equal(stand.db.opdrachten.length, 1)
  // Zonder storing zegt de app gewoon dat er al een kaart is.
  heel()
  assert.equal((await nieuw()).status, 409)
})

test('nieuwe kaart: lukt de getypte notitie niet, dan staat er na opnieuw bewaren één kaart met de notitie', async () => {
  stand.db.opdrachten = []
  stuk('insert', 'opdracht_notities')
  const r = await nieuw({ notitie: 'Belt in januari terug' })
  assert.equal(r.status, 503)
  assert.match((await r.json()).error, /notitie/)
  heel()
  assert.equal((await nieuw({ notitie: 'Belt in januari terug' })).status, 200)
  assert.equal(stand.db.opdrachten.length, 1)
  assert.deepEqual(notities(), ['Belt in januari terug'])
})

test('nieuwe kaart: gaat ze ook niet meer weg, dan zegt de melding dat ze er staat', async () => {
  stand.db.opdrachten = []
  stand.faal = (m, t) => (m === 'insert' && t === 'opdracht_notities') || (m === 'delete' && t === 'opdrachten')
  assert.match((await (await nieuw({ notitie: 'Belt terug' })).json()).error, /kaart staat op het bord/)
})

test('verplaatsen met een notitie: lukt de notitie niet, dan hoor je dat', async () => {
  stand.faal = (m, t, w) => m === 'insert' && t === 'opdracht_notities' && w.soort === 'notitie'
  const r = await zet({ status: 'voorstel_voorgelegd', notitie: 'Vraagt nog een prijs voor de shoot' })
  assert.equal(r.status, 503)
  assert.equal((await r.json()).bijgewerkt, true)
  assert.equal(vind().status, 'voorstel_voorgelegd')
})

test('verplaatsen: is de vorige status niet te lezen, dan verschuift de kaart niet zonder regel in de tijdlijn', async () => {
  // De zoveelste lezing van de kaart mislukt; de laatste ronde (5) gaat alles goed.
  for (const keer of [1, 2, 3, 4, 5]) {
    stand.db = basis()
    stuk('select', 'opdrachten', keer)
    const gelukt = (await zet({ status: 'voorstel_voorgelegd' })).ok
    assert.equal(vind().status, gelukt ? 'voorstel_voorgelegd' : 'open', `lezing ${keer}`)
    assert.equal(notities().length, gelukt ? 1 : 0, `lezing ${keer}`)
    if (keer === 5) assert.ok(gelukt)
  }
})

for (const [waar, doe] of [
  ['op de kaart getypt', () => zet({ btw_nummer: ANDER_BTW })],
  ['bij Kaarten aanvullen', () => aanvullen.POST(vraag('POST', { items: [{ id: KAART, btw_nummer: ANDER_BTW }] }))],
  ['nog van op de kaart, bij het verplaatsen', () => { vind().btw_nummer = ANDER_BTW; return zet({ status: 'voorstel_voorgelegd' }) }],
] as const) test(`btw-nummer ${waar}: wat al bij de klant staat, wordt nooit overschreven`, async () => {
  stuk('select', 'clients')
  assert.equal((await doe()).ok, false)
  assert.equal(stand.db.clients[0].btw_nummer, BTW)
})

test('btw-nummer: kon het niet bij de klant, dan zegt de app dat', async () => {
  stand.db.clients[0].btw_nummer = null
  stuk('update', 'clients')
  assert.equal((await zet({ btw_nummer: ANDER_BTW })).ok, false)
})

test('aanvullen: een kaart die niet te lezen is, telt als niet gelukt', async () => {
  stand.db.opdrachten.push(kaart({ id: ANDERE, client_id: null, klant_vrij: 'Prospect' }))
  stuk('select', 'opdrachten', 2)
  const j = await (await aanvullen.POST(vraag('POST', { items: [{ id: KAART, verantwoordelijke: 'Marco' }, { id: ANDERE, verantwoordelijke: 'Marco', btw_nummer: ANDER_BTW }, { id: ANDERE, btw_nummer: ANDER_BTW }] }))).json()
  assert.deepEqual([j.gelukt, j.mislukt], [2, 1])
})

test('een kaart die iemand bewust terugzette, blijft staan als het contract bij het openen niet te lezen is', async () => {
  stand.db.opdrachten = [kaart({ contract_id: CONTRACT, status: 'voorstel_voorgelegd', auto_status: 'getekend' })]
  Object.assign(stand.db.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART })
  stuk('select', 'contracts')
  assert.equal((await pipeline.GET()).status, 200)
  assert.equal(vind().status, 'voorstel_voorgelegd')
})

test('een kaart terugzetten terwijl het contract niet te lezen is: het bord schuift ze daarna niet weer vooruit', async () => {
  stand.db.opdrachten = [kaart({ contract_id: CONTRACT, status: 'getekend', auto_status: 'getekend' })]
  stuk('select', 'contracts')
  assert.equal((await zet({ status: 'voorstel_voorgelegd' })).status, 200)
  heel()
  await pipeline.GET()
  assert.equal(vind().status, 'voorstel_voorgelegd')
})

/** Een kaart waarvan alles gefactureerd is: met een contract, of met enkel een losse factuur en een bevestigde offerte. */
const gefactureerd = (los: boolean, extra: Rij) => {
  stand.db = basis()
  stand.db.contracts[0].contract_waarde_excl = 1000
  stand.db.invoices = [{ id: FACTUUR, status: 'gefactureerd', amount_excl: 1000, contract_id: los ? null : CONTRACT }]
  stand.db.opdrachten = [kaart({ contract_id: los ? null : CONTRACT, invoice_id: los ? FACTUUR : null, ...extra })]
  if (los) Object.assign(stand.db.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART })
}
for (const los of [false, true]) test(`alles gefactureerd (${los ? 'losse factuur' : 'contract'}) en bewust teruggezet: welke lezing van het bord ook mislukt, de kaart blijft staan`, async () => {
  // Eerst zonder storing (dan weten we hoeveel lezingen er zijn), daarna mislukt er telkens één.
  for (let keer = 0, lezingen = 0; keer <= lezingen; keer++) {
    gefactureerd(los, { status: 'voorstel_voorgelegd', auto_status: 'afgerond' })
    let n = 0
    stand.faal = (m) => m === 'select' && ++n === keer
    await pipeline.GET()
    if (!keer) lezingen = n
    assert.equal(vind().status, 'voorstel_voorgelegd', `lezing ${keer}`)
  }
  // Een kaart die nog niet verschoof, gaat zonder storing gewoon naar Afgerond.
  heel()
  gefactureerd(los, { status: 'bezig' })
  await pipeline.GET()
  assert.equal(vind().status, 'afgerond')
})

test('een afgeronde kaart met een losse factuur terug openzetten terwijl die factuur niet te lezen is: ze blijft open', async () => {
  gefactureerd(true, { status: 'afgerond', auto_status: 'afgerond' })
  stuk('select', 'invoices')
  assert.equal((await zet({ status: 'bezig' })).status, 200)
  heel()
  await pipeline.GET()
  assert.equal(vind().status, 'bezig')
})

for (const [wat, modus] of [['te lezen', 'select'], ['te koppelen', 'update']]) test(`contract: is de kaart van de klant niet ${wat}, dan komt er geen tweede kaart`, async () => {
  stuk(modus, 'opdrachten')
  await assert.rejects(() => kaartVoorContract(maakAdmin(), CONTRACT))
  assert.equal(stand.db.opdrachten.length, 1)
  // De volgende ronde van het bord zet het recht.
  heel()
  assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT), 'gekoppeld')
  assert.equal(vind().contract_id, CONTRACT)
})

test('contract of offerte: welke ene lezing ook mislukt, er komt nooit een tweede kaart', async () => {
  for (const maak of [() => kaartVoorContract(maakAdmin(), CONTRACT), () => kaartVoorOfferte(maakAdmin(), OFFERTE)]) {
    for (const tabel of ['opdrachten', 'clients', 'contracts', 'offertes']) for (let keer = 1; keer <= 6; keer++) {
      stand.db = basis()
      stuk('select', tabel, keer)
      await maak().catch(() => null)
      assert.equal(stand.db.opdrachten.length, 1, `${tabel}, lezing ${keer}`)
    }
  }
})

test('contract: zonder het contract zelf, zijn klant of de kaart van zijn deal wacht de app tot de volgende ronde', async () => {
  // Zonder het contract weten we het bedrijf niet, zonder de klant niet wie het opvolgt.
  for (const tabel of ['contracts', 'clients']) {
    stand.db = { ...basis(), opdrachten: [] }
    stuk('select', tabel, 1)
    await assert.rejects(() => kaartVoorContract(maakAdmin(), CONTRACT), tabel)
    assert.equal(stand.db.opdrachten.length, 0, tabel)
    assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT), 'aangemaakt', tabel)
    assert.equal(stand.db.opdrachten[0].verantwoordelijke, 'Bram', tabel)
  }
  stand.db = basis()
  Object.assign(stand.db.contracts[0], { bedrijf: 'nextgensolutions', ngs_deal_id: DEAL })
  stand.db.opdrachten = [kaart({ ngs_deal_id: DEAL, client_id: null, klant_vrij: 'Atelier Noord', merk: 'nextgensolutions', diensten: ['ngs'] })]
  stuk('select', 'opdrachten', 2)
  await assert.rejects(() => kaartVoorContract(maakAdmin(), CONTRACT))
  assert.equal(stand.db.opdrachten.length, 1)
  assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT), 'gekoppeld')
  assert.deepEqual([stand.db.opdrachten.length, vind().contract_id], [1, CONTRACT])
})

test('contract: is de klant niet te lezen, dan gaat de net gekozen verantwoordelijke niet verloren', async () => {
  stand.db.opdrachten = []
  stuk('select', 'clients', 1)
  assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT, { verantwoordelijke: 'Marco' }), 'aangemaakt')
  assert.equal(stand.db.opdrachten[0].verantwoordelijke, 'Marco')
})

test('contract: een gekozen kaart die even niet te lezen is, krijgt toch het contract', async () => {
  stand.db.opdrachten.push(kaart({ id: ANDERE, titel: 'Foto en video', diensten: ['foto_video'] }))
  stuk('select', 'opdrachten', 2)
  assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT, { opdrachtId: ANDERE, verantwoordelijke: 'Marco' }), 'gekoppeld')
  assert.deepEqual([vind(ANDERE).contract_id, vind(ANDERE).verantwoordelijke, vind().contract_id], [CONTRACT, 'Marco', null])
})

test('contract: kon het bestelbonnummer van de offerte niet mee, dan staat dat op de kaart', async () => {
  Object.assign(stand.db.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART, bestelbon_nummer: 'PO-77' })
  stuk('update', 'contracts')
  assert.equal(await kaartVoorContract(maakAdmin(), CONTRACT), 'gekoppeld')
  assert.ok(notities().some((t) => /bestelbonnummer/.test(t)), notities().join(' | '))
})

for (const [wat, modus, tabel] of [['te lezen', 'select', 'opdrachten'], ['te koppelen', 'update', 'offertes']]) test(`offerte: is de kaart van de klant niet ${wat}, dan komt er geen tweede kaart`, async () => {
  stuk(modus, tabel, 1)
  await assert.rejects(() => kaartVoorOfferte(maakAdmin(), OFFERTE))
  assert.equal(stand.db.opdrachten.length, 1)
  heel()
  assert.equal((await kaartVoorOfferte(maakAdmin(), OFFERTE)).opdrachtId, KAART)
})

test('offerte: is haar eigen kaart even niet te lezen, dan blijft ze daar', async () => {
  stand.db.offertes[0].opdracht_id = KAART
  // Ook het opruimen van een te veel gemaakte kaart zou nu niet lukken.
  stand.faal = (m, t) => t === 'opdrachten' && m !== 'insert'
  assert.equal((await kaartVoorOfferte(maakAdmin(), OFFERTE)).opdrachtId, KAART)
  assert.equal(stand.db.opdrachten.length, 1)
})

test('na het akkoord: kon het pakket van de offerte niet op de klant, dan staat dat op de kaart', async () => {
  Object.assign(stand.db.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART, bron: 'opgemaakt', inhoud: { diensten: ['social_media'], fiches: { social_media: { pakket: 'Klein' } } } })
  stuk('update', 'clients')
  await naOfferteAkkoord(maakAdmin(), OFFERTE)
  assert.ok(notities().some((t) => /pakket social media/.test(t)), notities().join(' | '))
  assert.equal(vind().status, 'interesse')
})

test('na het akkoord: is het contract na deze offerte al getekend, dan vraagt geen taak om het op te maken', async () => {
  const gevraagd = async (contract: Rij | null) => {
    stand.db = basis()
    Object.assign(stand.db.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART, created_at: '2026-12-05T10:00:00.000Z' })
    if (contract) { Object.assign(stand.db.contracts[0], contract); vind().contract_id = CONTRACT }
    await naOfferteAkkoord(maakAdmin(), OFFERTE)
    return notities().some((t) => /Contract opmaken/.test(t)) || (stand.db.opdracht_taken ?? []).length > 0
  }
  assert.equal(await gevraagd(null), true, 'nog geen contract')
  assert.equal(await gevraagd({ created_at: '2026-12-10T10:00:00+00:00', signed_at: null }), true, 'nog niet getekend')
  assert.equal(await gevraagd({ created_at: '2026-12-01T10:00:00+00:00', signed_at: '2026-12-02T10:00:00+00:00' }), true, 'een ouder contract is vorig werk')
  assert.equal(await gevraagd({ created_at: '2026-12-10T10:00:00+00:00', signed_at: '2026-12-11T10:00:00+00:00' }), false)
})

const uitMail = () => maakKaartUitMail(maakAdmin(), VOORSTEL, { verantwoordelijke: 'Bram' }, { email: null, naam: 'Bram' })
const metVoorstel = () => { stand.db = { ...basis(), opdrachten: [], mail_projecten: [{ id: VOORSTEL, status: 'voorstel', mailbox: 'info', titel: 'Website', client_id: KLANT, van: 'jan', ontvangen_op: '2026-12-20T10:00:00Z', diensten: [], contact: {} }] } }

test('project uit de mail: is de klant niet te lezen, dan komt er geen kaart zonder klant', async () => {
  metVoorstel()
  stuk('select', 'clients')
  await assert.rejects(uitMail)
  assert.deepEqual([stand.db.opdrachten.length, stand.db.mail_projecten[0].status], [0, 'voorstel'])
  heel()
  await uitMail()
  assert.equal(stand.db.opdrachten[0].client_id, KLANT)
})

test('project uit de mail: lukt de kaart niet, dan staat het voorstel er weer, of zegt de melding dat het weg is', async () => {
  metVoorstel()
  stuk('insert', 'opdrachten')
  await assert.rejects(uitMail, (e: Error) => /kaart kon niet gemaakt worden/.test(e.message) && !/zelf in de Pipeline/.test(e.message))
  assert.equal(stand.db.mail_projecten[0].status, 'voorstel')
  stand.faal = (m, t, w) => (m === 'insert' && t === 'opdrachten') || (m === 'update' && t === 'mail_projecten' && w.status === 'voorstel')
  await assert.rejects(uitMail, /maak de kaart zelf in de Pipeline/)
})
