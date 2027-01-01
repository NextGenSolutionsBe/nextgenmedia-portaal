// Wie aan NextGenMedia vastzit, ziet nergens een klant die enkel bij NextGenSolutions hoort en hangt er niets aan: niet in
// Klantuploads, Planning Media of Maandplanning, en niet met een shoot of een contentpost. Omgekeerd en voor wie bij beide hoort
// verandert er niets. Uitvoeren: npx tsx --test tests/afscherming-media.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, NIEUW, WEG] = [1, 2, 3, 4].map(id), [MILA, SOFIE, BAAS] = [11, 12, 13].map(id)
let ik = MILA
const wie = () => ({ id: ik, email: ['wie', 'voorbeeld.test'].join('@') })
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === '@vercel/functions') return { waitUntil: () => undefined }
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  const m = vorige.call(this, req, ...rest)
  if (req === 'react') return { ...m, cache: (f: unknown) => f }
  if (/supabase\/server$/.test(req)) return {
    ...m, requireStaff: async () => wie(), getSessionUser: async () => wie(), isActiveStaff: async () => true, signedUrlMap: async () => new Map(),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: wie() } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: ik === BAAS ? 'admin' : 'employee' } }) }) }) }) }),
  }
  if (/instellingen\/laden$/.test(req)) return { ...m, magIk: async () => ({ userId: ik, naam: 'Test', email: null, isAdmin: ik === BAAS }) }
  if (/bedrijven\/pagina-blok$/.test(req)) return { bedrijfBlok: async () => null }
  return m
}
Object.assign(globalThis, { React: require('react') })
const { NextRequest } = require('next/server') as typeof import('next/server')
const overzicht = require('../app/admin/uploads/page').default as (p: object) => Promise<unknown>
const map = require('../app/admin/uploads/[clientId]/page').default as (p: { params: { clientId: string } }) => Promise<unknown>
const { MaandKlanten } = require('../app/admin/maandplanning/maand-klanten') as { MaandKlanten: () => Promise<unknown> }
const planning = require('../app/api/admin/contentplanning/route') as any
const maand = require('../app/api/admin/month-planning-clients/route') as any
const shoots = require('../app/api/admin/shoots/route') as any
const shoot = require('../app/api/admin/shoots/[id]/route') as any
const briefings = require('../app/api/admin/clients/[id]/shoot-briefings/route') as any
const content = require('../app/api/admin/social-content/route') as any
const [formulier, inzendingen, perKlant, inzending] = ['[id]', '[id]/inzendingen', 'inzendingen', '[id]/inzendingen/[inzendingId]'].map((x) => require(`../app/api/admin/formulieren/${x}/route`) as any)

const vraag = (pad: string, body?: unknown, method = 'POST') => new NextRequest(`https://app.test${pad}`, body === undefined ? {} : { method, body: JSON.stringify(body) })
const lees = async (r: Response) => ({ status: r.status, tekst: JSON.stringify(await r.json()) })
const plan = () => planning.GET(vraag('/api/admin/contentplanning?van=2026-12-21&tot=2026-12-27')).then(lees)
const zet = (body: object) => planning.POST(vraag('/api/admin/contentplanning', body)).then(lees)
const params = (x: string) => ({ params: Promise.resolve({ id: x }) })
/** De opbouw van een scherm als tekst: enkel de props, niet de componenten zelf (die verwijzen naar zichzelf). */
const schermTekst = (x: unknown) => JSON.stringify(x, (k, v) => (k === 'type' && typeof v !== 'string' ? undefined : v))
const heeft = (x: unknown) => { const t = typeof x === 'string' ? x : schermTekst(x); return { a: t.includes('Klant Media') || t.includes(A), b: t.includes('Klant Solutions') || t.includes(B) } }

beforeEach(() => {
  leegDb(); ik = MILA; console.error = () => {}; console.warn = () => {}
  Object.assign(db.tabellen, {
    user_roles: [{ user_id: BAAS, role: 'admin' }],
    staff_members: [{ id: 's1', auth_user_id: MILA, active: true, bedrijven: ['nextgenmedia'] }, { id: 's2', auth_user_id: SOFIE, active: true, bedrijven: [] }],
    clients: [[A, 'Klant Media'], [B, 'Klant Solutions'], [NIEUW, 'Net aangemaakt']].map(([x, company_name]) => ({ id: x, company_name, contact_name: `Contact ${company_name}`, email: null, archived_at: null, batch_id: null, ngs_diensten: x === B ? ['software'] : null, created_by: x === NIEUW ? MILA : null })),
    opdrachten: [{ id: id(21), client_id: A, bedrijf: 'nextgenmedia', merk: 'nextgenmedia', diensten: [] }],
    client_services: [{ id: id(31), client_id: A, service_slug: 'social-media', active: true }],
    client_uploads: [A, B, WEG].map((c, i) => ({ id: id(41 + i), client_id: c, titel: `Bestand ${c}`, bestandspad: `${c}/x.jpg`, bestandsnaam: 'x.jpg', status: 'nieuw', created_at: '2026-12-01T10:00:00Z', map_id: null })),
    cp_klanten: [{ client_id: A, actief: true }, { client_id: B, actief: true }],
    cp_taken: [{ id: id(51), titel: 'Taak A', client_id: A, werkdatum: '2026-12-22', verwijderd_op: null }, { id: id(52), titel: 'Taak B', client_id: B, werkdatum: '2026-12-22', verwijderd_op: null }, { id: id(53), titel: 'Zonder klant', client_id: null, werkdatum: '2026-12-22', verwijderd_op: null }],
    cp_notities: [{ id: id(61), tekst: 'Notitie B', client_id: B, verwijderd_op: null }],
    social_content_items: [{ id: id(71), client_id: B, planned_date: '2026-12-22' }],
    month_planning_clients: [{ id: id(81), client_id: A, plan_month: '2026-12' }, { id: id(82), client_id: B, plan_month: '2026-12' }],
    shoot_briefings: [{ id: id(91), client_id: A, versie: 1, titel: 'Shoot A' }, { id: id(92), client_id: B, versie: 1, titel: 'Shoot B' }],
  })
})

test('Klantuploads: enkel de mappen van zijn klanten, ook niet met het adres van een andere map', async () => {
  assert.deepEqual(heeft(await overzicht({})), { a: true, b: false })
  assert.doesNotMatch(schermTekst(await overzicht({})), /Niet toegewezen/)
  assert.deepEqual(heeft(await map({ params: { clientId: A } })), { a: true, b: false })
  for (const x of [B, B.toUpperCase(), 'niet-toegewezen']) await assert.rejects(map({ params: { clientId: x } }), /NEXT_NOT_FOUND/, x)
  for (const w of [SOFIE, BAAS]) {
    ik = w
    assert.deepEqual(heeft(await overzicht({})), { a: true, b: true })
    assert.match(schermTekst(await overzicht({})), /Niet toegewezen/)
    assert.equal(heeft(await map({ params: { clientId: B } })).b, true)
    assert.ok(schermTekst(await map({ params: { clientId: 'niet-toegewezen' } })).includes(WEG))
  }
})

test('Klantuploads: ook met meer dan duizend bestanden staat het juiste aantal bij elke klant', async () => {
  for (let i = 0; i < 1500; i++) rijen('client_uploads').push({ id: id(5000 + i), client_id: NIEUW, titel: 'x', created_at: '2026-12-20T10:00:00Z' })
  ik = BAAS
  const { mappen } = (JSON.parse(schermTekst(await overzicht({}))) as any).props.children.at(-1).props
  assert.deepEqual(mappen.map((m: any) => [m.naam, m.aantal, m.laatste]).sort(), [['Klant Media', 1, '2026-12-01T10:00:00Z'], ['Klant Solutions', 1, '2026-12-01T10:00:00Z'], ['Net aangemaakt', 1500, '2026-12-20T10:00:00Z']])
})

test('Planning Media en Maandplanning: geen klant, taak, notitie of contentmaand van een klant van Solutions', async () => {
  const mijn = await plan()
  assert.deepEqual([mijn.status, heeft(mijn.tekst)], [200, { a: true, b: false }])
  assert.match(mijn.tekst, /Zonder klant/)
  assert.doesNotMatch(mijn.tekst, /Taak B|Notitie B/)
  assert.deepEqual(heeft(await MaandKlanten()), { a: true, b: false })
  assert.deepEqual(heeft((await lees(await maand.GET(vraag('/api/admin/month-planning-clients?month=2026-12')))).tekst), { a: true, b: false })
  ik = BAAS
  assert.deepEqual(heeft((await plan()).tekst), { a: true, b: true })
  assert.match((await plan()).tekst, /Taak B.*Notitie B/)
  assert.deepEqual(heeft(await MaandKlanten()), { a: true, b: true })
})

test('niets nieuws bij een klant van het andere bedrijf, wel bij een eigen of een net aangemaakte klant', async () => {
  const shootPlan = (client_id: string) => ({ client_id, plan: { titel: 'Nieuwe shoot', datum: '2027-01-12', status: 'concept' } })
  const poging: [string, string, (c: string) => Promise<Response>][] = [
    ['shoot in de planner', 'shoot_briefings', (c) => shoots.POST(vraag('/api/admin/shoots', shootPlan(c)))],
    ['shoot op de klantfiche', 'shoot_briefings', (c) => briefings.POST(vraag('/x', { briefing: 'Hallo' }), params(c))],
    ['contentpost', 'social_content_items', (c) => content.POST(vraag('/x', { clientId: c, title: 'Post', platforms: ['meta'], content_type: 'post', planned_date: '2027-01-05' }))],
    ['notitie in de planning', 'cp_notities', (c) => planning.POST(vraag('/x', { actie: 'notitie.maak', soort: 'kalender', client_id: c, tekst: 'Idee' }))],
    ['klant in een maand', 'month_planning_clients', (c) => maand.POST(vraag('/x', { plan_month: '2027-02', client_id: c }))],
  ]
  for (const [naam, tabel, doe] of poging) {
    const voor = rijen(tabel).length
    for (const c of [B, B.toUpperCase()]) assert.equal((await doe(c)).status, 403, naam)
    assert.equal(rijen(tabel).length, voor, naam)
    for (const c of [A, NIEUW]) assert.equal((await doe(c)).status, 200, naam)
    assert.equal(rijen(tabel).length, voor + 2, naam)
  }
  assert.equal((await zet({ actie: 'kwartaal.shoot', client_id: B, maand: '2027-01' })).status, 403)
  assert.equal((await zet({ actie: 'reeks1.voorstel', maand: '2027-01', client_ids: [A, B] })).status, 403)
  assert.equal((await zet({ actie: 'klant.nieuw', naam: 'klant solutions', batch_nr: 1 })).status, 403)
  // Een shoot naar een klant van het andere bedrijf verhuizen kan niet; een bestaande shoot bewaren zonder de klant te wijzigen wel.
  assert.equal((await shoot.PATCH(vraag('/x', { ...shootPlan(B), versie: 1 }, 'PATCH'), params(id(91)))).status, 403)
  assert.equal(rijen('shoot_briefings').find((s) => s.id === id(91))!.client_id, A)
  assert.equal((await shoot.PATCH(vraag('/x', { ...shootPlan(B), versie: 1 }, 'PATCH'), params(id(92)))).status, 200)
  ik = SOFIE
  for (const [naam, , doe] of poging) assert.equal((await doe(B)).status, 200, naam)
})

test('Planning Media: een klant die er pas op gezet werd, blijft zichtbaar, ook zonder project of dienst', async () => {
  rijen('clients').find((k) => k.id === NIEUW)!.created_by = BAAS
  assert.doesNotMatch((await plan()).tekst, /Net aangemaakt/)
  rijen('cp_klanten').push({ client_id: NIEUW, actief: true })
  assert.match((await plan()).tekst, /Net aangemaakt/)
})

test('Formulieren: geen link, antwoord of inzending van een klant van Solutions, wel die zonder klant', async () => {
  const F = id(101), stuk = (n: number, client_id: string | null, naam: string) => ({ id: id(n), formulier_id: F, client_id, link_id: null, naam, status: 'nieuw', antwoorden: {}, velden_snapshot: [], created_at: `2026-12-0${n - 110}T10:00:00Z` })
  Object.assign(db.tabellen, {
    formulieren: [{ id: F, titel: 'Intake', status: 'actief', velden: [], instellingen: {} }],
    formulier_links: [A, B, null].map((client_id, i) => ({ id: id(105 + i), formulier_id: F, client_id, token: `token-${i}`, eenmalig: false, created_at: '2026-12-01T10:00:00Z' })),
    formulier_inzendingen: [stuk(111, A, 'Van A'), stuk(112, B, 'Van B'), stuk(113, null, 'Zonder klant')],
  })
  const p = (x: object) => ({ params: Object.assign(Promise.resolve(x), x) })
  const beeld = async () => {
    const [f, i] = await Promise.all([formulier.GET(vraag('/x'), p({ id: F })), inzendingen.GET(vraag('/x'), p({ id: F }))])
    return [(await f.json()).links.map((l: any) => l.token).sort().join(), (await i.json()).inzendingen.map((x: any) => x.naam).sort().join()]
  }
  assert.deepEqual(await beeld(), ['token-0,token-2', 'Van A,Zonder klant'])
  const open = async (n: number) => (await inzending.GET(vraag('/x'), p({ id: F, inzendingId: id(n) }))).status
  assert.deepEqual([await open(111), await open(112), await open(113)], [200, 404, 200])
  assert.equal((await inzending.PATCH(vraag('/x', { status: 'verwerkt' }, 'PATCH'), p({ id: F, inzendingId: id(112) }))).status, 404)
  assert.equal(rijen('formulier_inzendingen')[1].status, 'nieuw')
  assert.equal((await perKlant.GET(vraag(`/x?klant=${B}`))).status, 404)
  ik = SOFIE
  assert.deepEqual(await beeld(), ['token-0,token-1,token-2', 'Van A,Van B,Zonder klant'])
  assert.equal(await open(112), 200)
})
