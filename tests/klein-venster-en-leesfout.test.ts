/**
 * Social media op de klantfiche, start en einde van een contract en een regel in de Maandplanning: enkel wat je zelf
 * veranderde gaat mee, en de server laat de rest staan. En: "geen facturen" of offertenummer 001 enkel als het lezen lukte.
 * Draaien: npx tsx --test tests/klein-venster-en-leesfout.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'
import { NextRequest } from 'next/server'

const h = React.createElement
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const KLANT = id(1), CONTRACT = id(2), REGEL = id(3)
const ik = { id: id(99), userId: id(99), email: null, naam: 'Team' }
let db: ReturnType<typeof nepDatabank>
const logboek: string[] = []
const altijd = async () => true
const NEP: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => ik, requireStaff: async () => ik, isActiveStaff: altijd, getSessionUser: async () => ik, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: ik } }) }, from: (t: string) => db.from(t) }) },
  '@/lib/instellingen/laden': { magIk: async () => ik, leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 } }) },
  '@/lib/bedrijven/afscherming-server': { magKlantZien: altijd, magRijZien: altijd, magKlantKoppelen: altijd, vastVoor: async () => null },
  '@/lib/audit': { logAudit: async (a: { summary?: string }) => { logboek.push(a.summary ?? '') }, requestMeta: () => ({}) },
  '@/lib/contract-audit': { logContractEvent: async () => {} },
  '@/lib/content/stil-akkoord-server': { mediaOfFout: async () => ({ pakketten: PAKKETTEN, community_management: { naam: 'Community management' }, goedkeuring_dagen: 5, rondes: 2 }), zetStilAkkoord: async () => ({}) },
}
const PAKKETTEN = [{ key: 'klein', naam: 'Klein', prijs: 595, posts: 4, community: 125 }, { key: 'groot', naam: 'Groot', prijs: 1495, posts: 12, community: 295 }]
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in NEP ? NEP[req] : vorige.call(this, req, ...rest) }
nep['@/app/admin/instellingen/ui'] = { INP: '', Dialoog: (p: any) => p.children }

const route = async (pad: string, methode: string, url: string, body?: unknown, params: Rij = {}) => {
  const r: Response = await require(`../app${pad}/route`)[methode](new NextRequest(`http://app.test${url}`, { method: methode, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve(params) })
  return { status: r.status, ...(await r.json()) } as Rij
}
const MEDIA = '/api/admin/social-content/klant'
server.antwoord = async ({ url, body }) => {
  if (url.startsWith(MEDIA)) return route(MEDIA, body ? 'POST' : 'GET', url, body)
  if (url === '/api/admin/assignments') return route(url, 'PATCH', url, body)
  if (url.startsWith('/api/admin/contracts/')) return route('/api/admin/contracts/[id]', 'PATCH', url, body, { id: CONTRACT })
  return { ok: true }
}
/** Het eerste veld van een soort (keuzelijst, datum, tekstvak) op een waarde zetten. */
const zet = async (s: Awaited<ReturnType<typeof open>>, soort: string, value: string) => { s.velden().find((v) => v.type === soort && v.props.type !== 'checkbox')!.props.onChange({ target: { value } }); await s.rust() }
const verstuurd = () => vragen.filter((v) => v.body).map((v) => v.body)
beforeEach(() => { meldingen.length = vragen.length = logboek.length = 0 })

test('pakket op de klantfiche: de start die het contract intussen invulde, blijft staan (met haar bron)', async () => {
  db = nepDatabank({ clients: [{ id: KLANT, media_pakket: 'klein', media_opties: ['community_management'], media_start: null, media_start_bron: null, stil_akkoord: false }], client_services: [{ client_id: KLANT, service_slug: 'social-media', active: true }], content_goedkeuring_deadlines: [] })
  const { MediaKlantKaart } = require('../components/admin/media-klant-kaart')
  const s = await open(h(MediaKlantKaart, { clientId: KLANT }))
  await s.rust()
  // Het contract wordt getekend terwijl de klantfiche openstaat.
  Object.assign(db.tabellen.clients[0], { media_start: '2027-01-01', media_start_bron: 'contract' })
  await zet(s, 'select', 'groot')
  await s.klik('Bewaren')
  assert.deepEqual(verstuurd(), [{ client_id: KLANT, actie: 'gegevens', media_pakket: 'groot' }])
  const k = db.tabellen.clients[0]
  assert.deepEqual([k.media_pakket, k.media_opties, k.media_start, k.media_start_bron], ['groot', ['community_management'], '2027-01-01', 'contract'])
  assert.equal(logboek.at(-1), 'Social media: pakket groot, community_management, start 2027-01-01')
  // Een eigen start blijft "hand", en Community management uit gaat apart mee.
  assert.equal((await route(MEDIA, 'POST', MEDIA, { client_id: KLANT, actie: 'gegevens', media_start: '2027-02-01', media_opties: [] })).status, 200)
  assert.deepEqual([k.media_pakket, k.media_opties, k.media_start, k.media_start_bron], ['groot', [], '2027-02-01', 'hand'])
})

test('start en einde van een contract: een datum die je niet aanraakt blijft, en samen moeten ze kloppen', async () => {
  db = nepDatabank({ contracts: [{ id: CONTRACT, title: 'Contract', start_date: '2027-01-01', end_date: null }] })
  const { LooptijdDatums } = require('../app/admin/contracts/[id]/looptijd-datums')
  const s = await open(h(LooptijdDatums, { contractId: CONTRACT, start: '2027-01-01', eind: null }))
  await s.klik('Startdatum')
  db.tabellen.contracts[0].end_date = '2027-12-31' // Een collega vult intussen het einde in.
  await zet(s, 'input', '2027-02-01')
  await s.klik('Bewaren')
  assert.deepEqual(verstuurd(), [{ action: 'looptijd_datums', start_date: '2027-02-01' }])
  assert.deepEqual(meldingen, ['Start- en einddatum bewaard.'])
  assert.deepEqual([db.tabellen.contracts[0].start_date, db.tabellen.contracts[0].end_date], ['2027-02-01', '2027-12-31'])
  const na = await route('/api/admin/contracts/[id]', 'PATCH', '/x', { action: 'looptijd_datums', start_date: '2028-01-01' }, { id: CONTRACT })
  assert.deepEqual([na.status, na.error], [400, 'De einddatum ligt vóór de startdatum.'])
  // Leegmaken gaat uitdrukkelijk mee.
  assert.equal((await route('/api/admin/contracts/[id]', 'PATCH', '/x', { action: 'looptijd_datums', end_date: null }, { id: CONTRACT })).status, 200)
  assert.equal(db.tabellen.contracts[0].end_date, null)
})

test('regel in de Maandplanning: enkel wat je veranderde gaat mee, en zonder wijziging vertrekt er niets', async () => {
  const { EntryEditDialog } = require('../app/admin/maandplanning/entry-edit-dialog')
  const klaar: unknown[] = [], dicht: string[] = []
  const entry = { id: REGEL, planning_type: 'new', note: null }
  const maak = () => open(h(EntryEditDialog, { entry, titel: 'Klant', onClose: () => dicht.push('dicht'), onSaved: (p: unknown) => klaar.push(p) }))
  await (await maak()).klik('Opslaan')
  assert.deepEqual([verstuurd().length, dicht], [0, ['dicht']])
  const s = await maak()
  await zet(s, 'textarea', 'Eerst bellen')
  await s.klik('Opslaan')
  assert.deepEqual([verstuurd(), klaar], [[{ id: REGEL, note: 'Eerst bellen' }], [{ note: 'Eerst bellen' }]])
})

test('facturen op een contract en het volgende offertenummer: hapert het lezen, dan een fout en geen lege lijst', async () => {
  console.error = () => {}
  db = nepDatabank({ contracts: [{ id: CONTRACT, title: 'Contract', client_id: null, status: 'signed', contract_waarde_excl: 1000 }], invoices: [{ id: id(10), contract_id: CONTRACT, amount_excl: 1000, amount_incl: 1210, status: 'te_versturen', invoice_date: '2027-01-31' }] })
  const PAD = '/api/admin/contracts/[id]/facturatie'
  const goed = await route(PAD, 'GET', '/x', undefined, { id: CONTRACT })
  assert.deepEqual([goed.status, goed.facturen.length, goed.totalen.teFactureren], [200, 1, 1000])
  for (const stuk of ['invoices', 'recurring_invoices', 'invoice_lines']) {
    db.fout = (tabel, soort) => (tabel === stuk && soort === 'select' ? 'fetch failed' : undefined)
    const r = await route(PAD, 'GET', '/x', undefined, { id: CONTRACT })
    assert.ok(r.status !== 200 && r.facturen === undefined, stuk)
  }
  db.fout = null
  const { volgendNummer } = require('../lib/offertes-opmaak-server')
  const antwoord = (r: unknown) => { const q: any = new Proxy({}, { get: (_t, k) => (k === 'then' ? (ok: (x: unknown) => void) => Promise.resolve(r).then(ok) : () => q) }); return { from: () => q } }
  await assert.rejects(volgendNummer(antwoord({ data: null, error: { message: 'fetch failed' } })), /fetch failed/)
  const jaar = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 4)
  assert.equal(await volgendNummer(antwoord({ data: [{ offertenummer: `OF-${jaar}-007` }], error: null })), `OF-${jaar}-008`)
})

test('opdracht van een partner: een nieuwe titel zet het bedrag, de partner en de status van een ander niet terug', async () => {
  const opdracht = { id: id(50), title: 'Montage', description: null, service_slug: null, roles: ['editor'], status: 'open', budget: 400, payout: 400, deadline: null, client_id: null, freelancer_id: null, created_at: '2026-12-01T10:00:00Z', origin: 'admin' }
  db = nepDatabank({ freelancer_assignments: [{ ...opdracht }] })
  const { AssignmentsClient } = require('../app/admin/assignments/assignments-client')
  const open1 = () => open(h(AssignmentsClient, { initialAssignments: [{ ...opdracht }], partners: [{ id: id(51), name: 'Partner' }], clients: [], roleLabels: {} }))
  const bewerk = async (s: Awaited<ReturnType<typeof open>>) => { s.velden().find((v) => v.props.title === 'Bewerken')!.props.onClick(); await s.rust() }
  const s = await open1(), rij = db.tabellen.freelancer_assignments[0]
  await bewerk(s)
  Object.assign(rij, { status: 'in_progress', freelancer_id: id(51), budget: 550, payout: 550 }) // Een collega wees ze intussen toe.
  await s.typ('Titel *', 'Montage reel'); await s.klik('Opslaan')
  assert.deepEqual(verstuurd(), [{ id: id(50), title: 'Montage reel' }])
  assert.deepEqual([rij.title, rij.status, rij.freelancer_id, rij.budget, rij.payout], ['Montage reel', 'in_progress', id(51), 550, 550])
  // Een ander bedrag gaat als één geheel mee, en niets veranderd sluit gewoon.
  const t = await open1()
  await bewerk(t); await t.typ('Bedrag (€)', '600'); await t.klik('Opslaan')
  assert.deepEqual(verstuurd().at(-1), { id: id(50), budget: 600, payout: 600 })
  await bewerk(t); await t.klik('Opslaan')
  assert.equal(verstuurd().length, 2)
})
