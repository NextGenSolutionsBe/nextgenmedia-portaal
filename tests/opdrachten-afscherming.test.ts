// Vast aan één bedrijf in de Pipeline: enkel zien, koppelen, doorgeven en beslissen wat van dat bedrijf is.
// Uitvoeren: npx tsx --test tests/opdrachten-afscherming.test.ts
import { stand, type Db } from './hulp-pipeline-nep'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { NextRequest } from 'next/server'
import { keuzesVoorVast, kantVanMail } from '../lib/opdrachten-koppelen'

/* eslint-disable @typescript-eslint/no-require-imports */
const pipeline = require('../app/api/admin/opdrachten/route') as typeof import('../app/api/admin/opdrachten/route')
const voorstel = require('../app/api/admin/opdrachten/voorstel/route') as typeof import('../app/api/admin/opdrachten/voorstel/route')
const doorgeven = require('../app/api/admin/opdrachten/doorgeven/route') as typeof import('../app/api/admin/opdrachten/doorgeven/route')
const mail = require('../app/api/admin/opdrachten/mail-projecten/route') as typeof import('../app/api/admin/opdrachten/mail-projecten/route')
const aanraders = require('../app/api/admin/opdrachten/doorverwijzing/route') as typeof import('../app/api/admin/opdrachten/doorverwijzing/route')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [EIGEN, ANDER, BEIDE, NIEUW] = [1, 2, 3, 4].map(id)
const [K_EIGEN, K_ANDER, K_BEIDE] = [11, 12, 13].map(id)
const [C_EIGEN, C_ANDER, C_MIS] = [21, 22, 23].map(id)
const [F_EIGEN, F_ANDER] = [31, 32].map(id)
const [B_EIGEN, B_ANDER] = [41, 42].map(id)
const [M_EIGEN, M_ANDER] = [51, 52].map(id)
const S = 'nextgensolutions', M = 'nextgenmedia'

const kaart = (kid: string, client_id: string, bedrijf: string, extra: Record<string, unknown> = {}) => ({ id: kid, titel: `Kaart ${kid.slice(-2)}`, client_id, klant_vrij: null, status: 'open', merk: bedrijf, bedrijf, diensten: [], contract_id: null, invoice_id: null, ngs_deal_id: null, lead_id: null, verantwoordelijke: 'Bram', created_at: '2026-12-01T10:00:00Z', ...extra })
const basis = (): Db => ({
  staff_members: [{ id: 's1', auth_user_id: 'jonathan', active: true, bedrijven: [S] }, { id: 's2', auth_user_id: 'sofie', active: true, bedrijven: [] }],
  clients: [[EIGEN, 'Eigen'], [ANDER, 'Ander'], [BEIDE, 'Beide'], [NIEUW, 'Nieuw']].map(([cid, company_name]) => ({ id: cid, company_name, contact_name: `Contact ${company_name}`, email: null, telefoon: null, ngs_diensten: [], created_by: null })),
  opdrachten: [kaart(K_EIGEN, EIGEN, S), kaart(K_ANDER, ANDER, M, { contract_id: C_ANDER }), kaart(K_BEIDE, BEIDE, S, { contract_id: C_MIS })],
  contracts: [
    { id: C_EIGEN, title: 'Workflow', status: 'getekend', client_id: BEIDE, bedrijf: S, ngs_deal_id: null, created_by: null },
    { id: C_ANDER, title: 'Social media', status: 'getekend', client_id: BEIDE, bedrijf: M, ngs_deal_id: null, created_by: null },
    { id: C_MIS, title: 'Al gekoppeld', status: 'getekend', client_id: BEIDE, bedrijf: M, ngs_deal_id: null, created_by: null },
  ],
  invoices: [
    { id: F_EIGEN, description: 'Audit', status: 'sent', client_id: BEIDE, contract_id: null, amount_incl: 100, bedrijf: S, created_by: null },
    { id: F_ANDER, description: 'Social media', status: 'sent', client_id: BEIDE, contract_id: null, amount_incl: 999, bedrijf: M, created_by: null },
  ],
  werk_bijlagen: [{ id: B_EIGEN, opdracht_id: K_EIGEN, url: 'https://voorbeeld.test/a' }, { id: B_ANDER, opdracht_id: K_ANDER, url: 'https://voorbeeld.test/b' }],
  mail_projecten: [
    { id: M_EIGEN, status: 'voorstel', mailbox: ['info', 'nextgensolutions.be'].join('@'), diensten: [], client_id: null },
    { id: M_ANDER, status: 'voorstel', mailbox: ['info', 'nextgenmedia.be'].join('@'), diensten: [], client_id: null },
  ],
  ngs_deals: [], client_services: [], offertes: [], doorverwijzingen: [],
})
const get = (pad: string) => new NextRequest(`https://app.test${pad}`)
const post = (pad: string, body: unknown, method = 'POST') => new NextRequest(`https://app.test${pad}`, { method, body: JSON.stringify(body) })
const P = '/api/admin/opdrachten'
const vind = (kid: string) => stand.db.opdrachten.find((o) => o.id === kid)!

beforeEach(() => { stand.db = basis(); stand.ik = 'jonathan'; stand.staffLeesbaar = true; stand.faal = () => false })

test('de Pipeline geeft enkel contracten en facturen van zijn bedrijf, en wat al aan zijn kaart hangt', async () => {
  const j = await (await pipeline.GET()).json()
  assert.deepEqual(j.opdrachten.map((o: { id: string }) => o.id), [K_EIGEN, K_BEIDE])
  assert.deepEqual(j.contracten.map((c: { id: string }) => c.id).sort(), [C_EIGEN, C_MIS])
  assert.deepEqual(j.facturen.map((f: { id: string }) => f.id), [F_EIGEN])
  assert.equal('bedrijf' in j.facturen[0], false)
})

test('een zaakvoerder en iemand zonder vast bedrijf krijgen alles', async () => {
  for (const ik of ['baas', 'sofie']) {
    stand.ik = ik
    const j = await (await pipeline.GET()).json()
    assert.deepEqual([j.opdrachten.length, j.contracten.length, j.facturen.length], [3, 3, 2], ik)
  }
})

test('zijn rij niet te lezen: een fout en geen kaarten; een zaakvoerder merkt er niets van', async () => {
  stand.staffLeesbaar = false
  const r = await pipeline.GET()
  assert.equal(r.status, 503)
  assert.equal('opdrachten' in (await r.json()), false)
  stand.ik = 'baas'
  assert.equal((await pipeline.GET()).status, 200)
})

test('een kaart aanpassen: geen contract, factuur of klant van het andere bedrijf koppelen', async () => {
  const zet = (velden: Record<string, unknown>, kid = K_EIGEN) => pipeline.PATCH(post(P, { id: kid, ...velden }, 'PATCH'))
  assert.equal((await zet({ contract_id: C_ANDER })).status, 400)
  assert.equal((await zet({ invoice_id: F_ANDER })).status, 400)
  assert.equal((await zet({ client_id: ANDER })).status, 403)
  assert.deepEqual([vind(K_EIGEN).contract_id, vind(K_EIGEN).invoice_id, vind(K_EIGEN).client_id], [null, null, EIGEN])
  // Wat er al hing, mag gewoon opnieuw mee bewaard worden.
  assert.equal((await zet({ contract_id: C_MIS, client_id: BEIDE }, K_BEIDE)).status, 200)
  assert.equal((await zet({ contract_id: C_EIGEN, invoice_id: F_EIGEN, client_id: NIEUW })).status, 200)
  assert.equal(vind(K_EIGEN).contract_id, C_EIGEN)
  // Het bedrijf leegmaken verandert niets.
  assert.equal((await zet({ merk: null })).status, 200)
  assert.equal(vind(K_EIGEN).merk, S)
})

test('een contract op een kaart die hij niet ziet: de titel van die kaart staat niet in de melding', async () => {
  stand.db.opdrachten[1].contract_id = C_EIGEN
  const j = await (await pipeline.PATCH(post(P, { id: K_EIGEN, contract_id: C_EIGEN }, 'PATCH'))).json()
  assert.equal(j.error, 'Dit contract hangt al aan een andere kaart.')
  stand.ik = 'baas'
  assert.match((await (await pipeline.PATCH(post(P, { id: K_EIGEN, contract_id: C_EIGEN }, 'PATCH'))).json()).error, /Kaart 12/)
})

test('een nieuwe kaart: niet voor een klant van het andere bedrijf, wel voor een nieuwe klant', async () => {
  const maak = (client_id: string) => pipeline.POST(post(P, { titel: 'Test', client_id, verantwoordelijke: 'Marco' }))
  assert.equal((await maak(ANDER)).status, 403)
  assert.equal((await maak(NIEUW)).status, 200)
  // Een zaakvoerder komt voorbij die controle en krijgt de gewone melding dat er al een kaart is.
  stand.ik = 'baas'
  assert.equal((await maak(ANDER)).status, 409)
})

test('een klant-id met hoofdletters gaat niet voorbij de controle', async () => {
  const [klein, groot] = ['abcdef00-0000-4000-8000-00000000000a', 'ABCDEF00-0000-4000-8000-00000000000A']
  stand.db.clients.push({ id: klein, company_name: 'Letters', ngs_diensten: [], created_by: null })
  stand.db.offertes.push({ id: 'o', client_id: klein, bedrijf: M })
  assert.equal((await pipeline.POST(post(P, { titel: 'Test', client_id: groot, verantwoordelijke: 'Marco' }))).status, 403)
  assert.equal((await pipeline.PATCH(post(P, { id: K_EIGEN, client_id: groot }, 'PATCH'))).status, 403)
  const ja = (client_id: string) => mail.POST(post(`${P}/mail-projecten`, { actie: 'ja', id: M_EIGEN, titel: 'X', client_id, verantwoordelijke: 'Marco' }))
  assert.equal((await ja(groot)).status, 403)
  // Andere streepjes: voor Postgres hetzelfde id.
  assert.equal((await ja('abcdef00-0000-4000-80000000-0000000a')).status, 400)
  assert.equal(stand.db.ngs_deals.length, 0)
  assert.equal(stand.db.opdrachten.length, 3)
  // Wie mag, bewaart het id zoals de databank het kent.
  stand.ik = 'baas'
  assert.equal((await pipeline.PATCH(post(P, { id: K_EIGEN, client_id: groot }, 'PATCH'))).status, 200)
  assert.equal(vind(K_EIGEN).client_id, klein)
})

test('een bestand van het voorstel: enkel van een kaart die hij mag zien', async () => {
  assert.equal((await voorstel.GET(get(`${P}/voorstel?bijlage=${B_EIGEN}`))).status, 307)
  assert.equal((await voorstel.GET(get(`${P}/voorstel?bijlage=${B_ANDER}`))).status, 403)
  stand.ik = 'baas'
  assert.equal((await voorstel.GET(get(`${P}/voorstel?bijlage=${B_ANDER}`))).status, 307)
})

test('doorgeven: enkel een klant die hij mag zien, ook met een verzonnen kaart erbij', async () => {
  const geef = (b: Record<string, unknown>) => doorgeven.POST(post(`${P}/doorgeven`, { naar: S, wat: 'Iets nieuws', ...b }))
  for (const opdracht_id of [undefined, 'geen-kaart', id(99), K_EIGEN]) assert.equal((await geef({ client_id: ANDER, opdracht_id })).status, 404, String(opdracht_id))
  assert.equal(stand.db.ngs_deals.length, 0)
  // De klant van een eigen kaart komt voorbij de controle.
  assert.notEqual((await geef({ client_id: EIGEN, opdracht_id: K_EIGEN })).status, 404)
})

test('een voorstel uit de mail: beslissen enkel over dat van zijn bedrijf', async () => {
  const doe = (b: Record<string, unknown>) => mail.POST(post(`${P}/mail-projecten`, b))
  assert.equal((await doe({ actie: 'nee', id: M_ANDER })).status, 404)
  assert.equal((await doe({ actie: 'ja', id: M_ANDER, titel: 'X', klant: 'Y', merk: S, verantwoordelijke: 'Marco' })).status, 404)
  assert.equal(stand.db.mail_projecten[1].status, 'voorstel')
  assert.equal((await doe({ actie: 'ja', id: M_EIGEN, titel: 'X', client_id: ANDER, verantwoordelijke: 'Marco' })).status, 403)
  assert.equal((await doe({ actie: 'nee', id: M_EIGEN })).status, 200)
  assert.equal((await doe({ actie: 'terug', id: M_EIGEN })).status, 200)
  stand.ik = 'baas'
  assert.equal((await doe({ actie: 'nee', id: M_ANDER })).status, 200)
})

test('wie ons aanraadde: enkel bij een kaart of deal van zijn bedrijf', async () => {
  const lees = (vraag: string) => aanraders.GET(get(`${P}/doorverwijzing?${vraag}`))
  assert.equal((await lees(`opdracht_id=${K_ANDER}`)).status, 403)
  assert.equal((await aanraders.POST(post(`${P}/doorverwijzing`, { opdracht_id: K_ANDER, door_naam: 'Jan' }))).status, 403)
  assert.equal((await lees(`opdracht_id=${K_EIGEN}`)).status, 200)
  assert.equal((await lees(`ngs_deal_id=${id(71)}`)).status, 200)
  stand.db.staff_members[0].bedrijven = [M]
  assert.equal((await lees(`ngs_deal_id=${id(71)}`)).status, 403)
})

test('wie ons aanraadde: enkel een klant die hij mag zien, of die er al stond', async () => {
  const zet = (door_client_id: string) => aanraders.POST(post(`${P}/doorverwijzing`, { opdracht_id: K_EIGEN, door_client_id }))
  assert.equal((await zet(ANDER)).status, 404)
  assert.equal(stand.db.doorverwijzingen.length, 0)
  assert.equal((await zet(BEIDE)).status, 200)
  stand.db.doorverwijzingen[0].door_client_id = ANDER
  assert.equal((await zet(ANDER)).status, 200)
  stand.db.doorverwijzingen = []
  stand.ik = 'baas'
  assert.equal((await zet(ANDER)).status, 200)
})

test('regels: een contract met een deal hoort bij Solutions; zonder bedrijf enkel wat hij zelf maakte', () => {
  const uit = keuzesVoorVast({
    vast: S, userId: 'ik', kaarten: [], eigenKlant: () => true, facturen: [],
    contracten: [{ id: 'a', client_id: null, bedrijf: null, ngs_deal_id: 'd' }, { id: 'b', client_id: null, bedrijf: null }, { id: 'c', client_id: null, bedrijf: null, created_by: 'ik' }],
  })
  assert.deepEqual([...uit.contracten], ['a', 'c'])
  assert.equal(kantVanMail(['info', 'nextgensolutions.be'].join('@'), []), S)
  assert.equal(kantVanMail(['info', 'nextgenmedia.be'].join('@'), ['ngs']), S)
  assert.equal(kantVanMail(['info', 'foundersofflanders.be'].join('@'), null), M)
})
