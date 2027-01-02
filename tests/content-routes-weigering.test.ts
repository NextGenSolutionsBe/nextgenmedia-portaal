// Media Planning en contentkalender: hapert de databank, dan zegt de route het en blijft alles staan zoals het was. Geen
// tweede batch, klant, taak of termijn, geen gewiste notitie en nooit "gelukt" als er niets bewaard werd.
// Uitvoeren: npx tsx --test tests/content-routes-weigering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const STORING = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
/** Tellen (HEAD) en wissen kan de gedeelde nagebootste databank niet laten mislukken: dat gebeurt hier. */
let stuk: ((methode: string, tabel: string) => boolean) | null = null
const echt = globalThis.fetch
globalThis.fetch = (async (u: any, init: RequestInit = {}) => {
  const url = new URL(String(u)), methode = init.method ?? 'GET', tabel = url.pathname.split('/').pop()!
  if (stuk?.(methode, tabel)) return new Response(methode === 'HEAD' ? null : JSON.stringify(STORING), { status: 500 })
  if (methode === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${rijen(tabel).filter((r) => [...url.searchParams].every(([k, v]) => k === 'select' || `eq.${r[k]}` === v)).length}` } })
  return echt(u, init)
}) as typeof fetch

let vast: { bedrijf: string; klanten: Set<string> } | null = null
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const ik = { id: 'team', email: ['team', 'voorbeeld.test'].join('@') }
const NEP: Record<string, any> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => undefined }, '@vercel/functions': { waitUntil: () => undefined },
  '@/lib/supabase/server': { createAdminSupabaseClient, requireStaff: async () => ik, isActiveStaff: async () => true, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: ik } }) }, from: (t: string) => createAdminSupabaseClient().from(t) }) },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: ik.id, naam: 'Team', email: ik.email, isAdmin: true }), leesInstellingen: async () => ({ werking: { planning: { uitvoering: 'Team', shoot: 'Team' } } }) },
  '@/lib/actor-namen': { leesActorNamen: async () => ({}) },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({}) },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => vast?.bedrijf ?? null, klantenVoor: async () => vast?.klanten ?? null, magKlantZien: async (_: string, k: string) => !vast || vast.klanten.has(k), magKlantKoppelen: async (_: string, k: string) => !vast || vast.klanten.has(k), mijnKlanten: async () => vast?.klanten ?? null },
  '@/lib/team/nakijken-server': { contentControle: async () => null, contentMaandenControle: async () => null },
  '@/lib/content/agenda-sync-server': { naContentWijziging: () => undefined },
  '@/lib/content/metricool-plannen-server': { planRonde: async () => undefined, haalTerugVoorVerwijderen: async () => [] },
  '@/lib/content/kalender-beheer-server': { logContentActiviteit: async () => undefined },
  '@/lib/clickup': { clickupConfigured: () => false },
}
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'react') return { ...laad.call(this, n, ...r), cache: (f: any) => f }
  return n in NEP ? NEP[n] : laad.call(this, n, ...r)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const planning = require('../app/api/admin/contentplanning/route') as typeof import('../app/api/admin/contentplanning/route')
const perMaand = require('../app/api/admin/month-planning-clients/route') as typeof import('../app/api/admin/month-planning-clients/route')
const posts = require('../app/api/admin/social-content/route') as typeof import('../app/api/admin/social-content/route')
const status = require('../app/api/admin/social-content/status/route') as typeof import('../app/api/admin/social-content/status/route')
const klantkaart = require('../app/api/admin/social-content/klant/route') as typeof import('../app/api/admin/social-content/klant/route')
const herstel = require('../app/api/admin/social-content/recover/route') as typeof import('../app/api/admin/social-content/recover/route')
const termijnen = require('../app/api/admin/social-content/deadlines/route') as typeof import('../app/api/admin/social-content/deadlines/route')

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
const K1 = id(1), K2 = id(2), B = id(5), C = id(6)
const leesStuk = (tabel: string, welke = 1) => { let n = 0; db.leesfout = (t) => (t === tabel && ++n === welke ? STORING : null) }
const schrijfStuk = (tabel: string) => { db.weiger = (t) => (t === tabel ? STORING : null) }
const heel = () => { db.weiger = null; db.leesfout = null; stuk = null }
const vraag = async (route: (r: any) => Promise<Response>, body: unknown, methode = 'POST', pad = '') => {
  const r = await route(new NextRequest(`http://app.test/x${pad}`, { method: methode, ...(methode === 'GET' ? {} : { body: JSON.stringify(body) }) }))
  return { code: r.status, j: await r.json() as any }
}
const doe = (body: unknown) => vraag(planning.POST, body)
/** Een duidelijke fout, geen techniek en geen "ok". */
const isFout = (r: { code: number; j: any }) => { assert.ok(r.code >= 400, JSON.stringify(r)); assert.ok(r.j.error && !r.j.ok); assert.doesNotMatch(r.j.error, /statement/) }
beforeEach(() => { leegDb(); heel(); vast = null; console.error = () => {}; console.warn = () => {} })

test('Media Planning openen: klantafspraken of reeksen die niet te lezen zijn, komen nooit als leeg op het scherm', async () => {
  rijen('cp_klanten').push({ client_id: K1, actief: true, extra_taken: [{ key: 'a', titel: 'Vast overleg', reeks: 1 }] })
  const open = () => vraag(planning.GET, null, 'GET', '?van=2027-01-04&tot=2027-01-04')
  // Ook de batches: zonder hen leek elke klant op het klantenbord zonder batch te zitten.
  for (const tabel of ['cp_klanten', 'month_planning_overrides', 'batches']) { leesStuk(tabel); isFout(await open()); heel() }
  assert.equal((await open()).j.cpKlanten[0].extra_taken[0].titel, 'Vast overleg')
})

test('Media Planning openen: is niet te lezen wat er al gepland staat, dan weet het scherm dat, in plaats van "nog niets gepland"', async () => {
  rijen('social_content_items').push({ id: 'p1', client_id: K1, planned_date: '2027-02-03' })
  const gepland = async () => (await vraag(planning.GET, null, 'GET', '?van=2027-01-04&tot=2027-01-04')).j.contentMaanden
  for (const tabel of ['social_content_items', 'cp_meeting_planning']) { leesStuk(tabel); assert.equal(await gepland(), null, tabel) }
  heel(); assert.deepEqual(await gepland(), { [K1]: ['2027-02'] })
})

test('Klantenbord: niet te lezen is niet "bestaat nog niet": geen tweede batch, geen tweede klant', async () => {
  rijen('batches').push({ id: B, name: 'Batch 1', start_month: 0 })
  rijen('clients').push({ id: K1, company_name: 'Bakkerij Voorbeeld', batch_id: null })
  leesStuk('batches'); isFout(await doe({ actie: 'bord.batch', client_id: K1, batch_nr: 1 }))
  assert.deepEqual([rijen('batches').length, rijen('clients')[0].batch_id], [1, null])
  leesStuk('clients'); isFout(await doe({ actie: 'klant.nieuw', naam: 'Bakkerij Voorbeeld', batch_nr: 1 }))
  assert.equal(rijen('clients').length, 1)
  heel()
  assert.equal((await doe({ actie: 'klant.nieuw', naam: 'Bakkerij Voorbeeld', batch_nr: 1 })).j.bestond, true)
  assert.deepEqual([rijen('clients').length, rijen('batches').length, rijen('clients')[0].batch_id], [1, 1, B])
})

test('Klantenbord: uit een batch gesleept houdt een klant zijn ritme, ook als dat even niet te lezen is', async () => {
  rijen('clients').push({ id: K1, company_name: 'Bakkerij Voorbeeld', batch_id: B }); rijen('cp_klanten').push({ client_id: K1, actief: true, ritme: 'driemaandelijks' })
  const uitBatch = () => doe({ actie: 'bord.batch', client_id: K1, batch_nr: null })
  const stand = () => [rijen('clients')[0].batch_id, rijen('cp_klanten')[0].ritme]
  leesStuk('cp_klanten'); isFout(await uitBatch())
  assert.deepEqual(stand(), [B, 'driemaandelijks'])
  heel(); assert.equal((await uitBatch()).j.ok, true)
  assert.deepEqual(stand(), [null, 'driemaandelijks'])
})

test('Enkel deze cyclus aanpassen: de andere afspraken van de cyclus blijven, en niet bewaard is een fout', async () => {
  const begin = { ritme: 'driemaandelijks', batch_id: B, activiteiten: { shoot: 'nvt' } }
  rijen('cp_cycli').push({ id: C, client_id: K1, maand: '2027-01', status: 'actief', instellingen: begin })
  const wijzig = () => doe({ actie: 'klant.wijzig', client_id: K1, scope: 'cyclus', cyclus_id: C, ritme: 'maandelijks' })
  leesStuk('cp_cycli'); isFout(await wijzig())
  heel(); schrijfStuk('cp_cycli'); isFout(await wijzig())
  assert.deepEqual(rijen('cp_cycli')[0].instellingen, begin)
  heel(); assert.equal((await wijzig()).j.ok, true)
  assert.deepEqual(rijen('cp_cycli')[0].instellingen, { ...begin, ritme: 'maandelijks' })
})

test('Batch verwijderen: enkel als zeker is dat er geen klant meer in staat', async () => {
  rijen('batches').push({ id: B, name: 'Batch 1', start_month: 0 }); rijen('clients').push({ id: K1, company_name: 'Bakkerij Voorbeeld', batch_id: B })
  stuk = (m, t) => m === 'HEAD' && t === 'clients'
  isFout(await doe({ actie: 'batch.verwijder', id: B }))
  heel()
  assert.equal((await doe({ actie: 'batch.verwijder', id: B })).code, 409)
  assert.equal(rijen('batches').length, 1)
  rijen('clients')[0].batch_id = null
  assert.equal((await doe({ actie: 'batch.verwijder', id: B })).j.ok, true)
  assert.equal(rijen('batches').length, 0)
})

test('Vinkje weghalen en vakjes invullen: niet gelukt is een fout, geen "ok"', async () => {
  rijen('cp_routine_checks').push({ routine_key: 'copy', datum: '2027-01-05' })
  stuk = (m, t) => m === 'DELETE' && t === 'cp_routine_checks'
  isFout(await doe({ actie: 'routine.check', routine_key: 'copy', datum: '2027-01-05', aan: false }))
  heel()
  rijen('cp_maand_reeksen').push({ client_id: K1, maand: '2026-12', reeks: 1, actief: true })
  rijen('client_services').push({ client_id: K1, service_slug: 'social-media', active: true })
  leesStuk('cp_maand_reeksen'); isFout(await doe({ actie: 'batchbord.kopieer', van: '2026-12', naar: '2027-01' }))
  heel(); assert.equal((await doe({ actie: 'batchbord.kopieer', van: '2026-12', naar: '2027-03' })).j.overgenomen, 1)
  leesStuk('client_services'); isFout(await doe({ actie: 'reeks1.voorstel', maand: '2027-01', client_ids: [K1] }))
  heel(); schrijfStuk('cp_klanten')
  isFout(await doe({ actie: 'reeks1.voorstel', maand: '2027-01', client_ids: [K1] }))
  isFout(await doe({ actie: 'batchbord.zet', client_id: K1, maand: '2027-02', reeks: 1, actief: true }))
  heel()
  assert.equal((await doe({ actie: 'reeks1.voorstel', maand: '2027-01', client_ids: [K1] })).j.toegevoegd, 1)
  assert.equal(rijen('cp_klanten').length, 1)
})

test('Taken klaarzetten: geen taken voor wie niet aangevinkt staat of gepauzeerd is als dat even niet te lezen is', async () => {
  rijen('cp_klanten').push({ client_id: K1, actief: true, ritme: 'maandelijks' }, { client_id: K2, actief: true, ritme: 'maandelijks' })
  rijen('clients').push({ id: K1, batch_id: null, company_name: 'A' }, { id: K2, batch_id: null, company_name: 'B' })
  // K1 doet deze maand enkel reeks 1; K2 staat aangevinkt, maar de cyclus is gepauzeerd.
  rijen('cp_maand_reeksen').push({ client_id: K1, maand: '2027-01', reeks: 1, actief: true }, { client_id: K1, maand: '2027-01', reeks: 2, actief: false }, { client_id: K1, maand: '2027-01', reeks: 3, actief: false }, { client_id: K2, maand: '2027-01', reeks: 1, actief: true })
  rijen('cp_cycli').push({ id: C, client_id: K2, maand: '2027-01', status: 'gepauzeerd', instellingen: {} })
  db.uniek.cp_cycli = [['client_id', 'maand']]
  const zet = (client_id: string) => doe({ actie: 'cyclus.klaarzetten', maand: '2027-01', client_id })
  leesStuk('cp_maand_reeksen'); isFout(await zet(K1))
  heel(); leesStuk('cp_cycli'); isFout(await zet(K2))
  assert.equal(rijen('cp_taken').length, 0)
  heel()
  assert.equal((await zet(K2)).j.taken, 0)
  await zet(K1)
  assert.deepEqual([...new Set(rijen('cp_taken').map((t) => t.reeks))], [1])
  // Maakte iemand de cyclus net op hetzelfde moment, en is die dan niet te lezen: een fout, geen "0 taken klaargezet".
  db.tabellen.cp_cycli = []
  db.weiger = (t) => { if (t === 'cp_cycli') rijen(t).push({ id: C, client_id: K1, maand: '2027-01', status: 'actief', instellingen: {} }); return null }
  leesStuk('cp_cycli', 2); isFout(await zet(K1))
})

test('Klanten per maand: niet te lezen is niet "staat er nog niet"', async () => {
  rijen('month_planning_clients').push({ id: 'm1', plan_month: '2027-01', client_id: K1 })
  leesStuk('month_planning_clients'); isFout(await vraag(perMaand.POST, { plan_month: '2027-01', client_id: K1, planning_type: 'new' }))
  assert.equal(rijen('month_planning_clients').length, 1)
})

const post = (o = {}) => ({ id: 'p1', client_id: K1, title: 'Post', status: 'draft', planned_date: '2027-01-10', platforms: ['meta'], rondes: 0, reviewed_at: null, extra_ronde_bevestigd_op: null, stil_goedgekeurd_op: null, ...o })
test('Contentkalender: een interne notitie die niet te lezen is, komt nooit als lege notitie op het scherm', async () => {
  rijen('user_roles').push({ user_id: ik.id, role: 'admin' }); rijen('social_content_items').push(post()); rijen('social_content_interne_notities').push({ item_id: 'p1', notitie: 'Enkel met het nieuwe logo.' })
  const lijst = () => vraag(posts.GET, null, 'GET', `?clientId=${K1}`)
  leesStuk('social_content_interne_notities'); isFout(await lijst())
  heel(); assert.equal((await lijst()).j.items[0].interne_notitie, 'Enkel met het nieuwe logo.')
})

test('Contentkalender: een interne notitie komt nooit over een notitie heen die het scherm niet toonde', async () => {
  const VAN_COLLEGA = 'Enkel met het nieuwe logo.', notities = () => rijen('social_content_interne_notities')
  rijen('user_roles').push({ user_id: ik.id, role: 'admin' }); rijen('social_content_items').push(post()); notities().push({ item_id: 'p1', notitie: VAN_COLLEGA })
  /** Zoals het paneel: de notitie, de titel, en wat er van de notitie op het scherm stond toen je begon. */
  const bewaar = (interne_notitie: string, stond: string | null) => vraag(posts.PATCH, { id: 'p1', title: 'Nieuwe titel', interne_notitie, gezien: { title: 'Post', interne_notitie: stond } }, 'PATCH')
  const r = await bewaar('Foto van het team', null)
  assert.equal(r.code, 409); assert.match(r.j.error, /intussen ook aan/)
  leesStuk('social_content_interne_notities'); isFout(await bewaar('Foto van het team', null))
  assert.deepEqual([notities()[0].notitie, rijen('social_content_items')[0].title], [VAN_COLLEGA, 'Post'])
  heel()
  // Wie ze wel zag, past ze gewoon aan, ook twee keer na elkaar zonder te vernieuwen; enkel spaties = geen notitie.
  let stond = VAN_COLLEGA
  for (const [typt, bewaard] of [['Nieuw logo en het team', 'Nieuw logo en het team'], ['  ', null], ['Toch het oude logo', 'Toch het oude logo']] as const) {
    assert.equal((await vraag(posts.PATCH, { id: 'p1', interne_notitie: typt, gezien: { interne_notitie: stond } }, 'PATCH')).j.ok, true, typt)
    assert.deepEqual(notities().map((n) => n.notitie), [bewaard]); stond = typt
  }
  // Stond er nog geen notitie, dan komt de eerste er gewoon bij.
  db.tabellen.social_content_interne_notities = []
  assert.equal((await bewaar('Eerste notitie', null)).j.ok, true)
  assert.deepEqual([notities()[0].notitie, rijen('social_content_items')[0].title], ['Eerste notitie', 'Nieuwe titel'])
})

test('Contentkalender: een post die intussen weg is, geeft "niet gevonden" en geen "bewaard"', async () => {
  rijen('user_roles').push({ user_id: ik.id, role: 'admin' }); rijen('social_content_items').push(post())
  for (const [r, body, m] of [[posts.PATCH, { id: 'weg', caption: 'Nieuwe tekst' }, 'PATCH'], [status.POST, { id: 'weg', status: 'approved' }, 'POST']] as const) {
    const a = await vraag(r, body, m)
    assert.deepEqual([a.code, a.j.error], [404, 'Item niet gevonden.'])
  }
  assert.equal((await vraag(posts.PATCH, { id: 'p1', caption: 'Nieuwe tekst' }, 'PATCH')).j.ok, true)
  assert.equal((await vraag(status.POST, { id: 'p1', status: 'approved' })).j.item.status, 'approved')
})

test('Naar klant boven het aantal rondes: niet te lezen slaat de vraag om bevestiging nooit over', async () => {
  rijen('user_roles').push({ user_id: ik.id, role: 'admin' })
  rijen('social_content_items').push(post({ status: 'changes_requested', rondes: 2 }))
  rijen('app_settings').push({ key: 'werking', value: { media: { rondes: 1 } } }) // hier zit er één ronde in, standaard zijn het er twee
  const naar = () => vraag(status.POST, { id: 'p1', status: 'ready_for_review' })
  for (const tabel of ['social_content_items', 'app_settings']) {
    leesStuk(tabel); isFout(await naar()); heel()
    assert.equal(rijen('social_content_items')[0].status, 'changes_requested', tabel)
  }
  const r = await naar()
  assert.deepEqual([r.code, r.j.bevestigen], [409, true])
})

test('Social media van een klant bewaren: de start uit het contract blijft een start uit het contract', async () => {
  rijen('clients').push({ id: K1, media_pakket: null, media_start: '2027-01-01', media_start_bron: 'contract' })
  const bewaar = () => vraag(klantkaart.POST, { client_id: K1, actie: 'gegevens', media_pakket: 'klein', media_opties: [], media_start: '2027-01-01' })
  leesStuk('clients'); isFout(await bewaar())
  assert.deepEqual([rijen('clients')[0].media_start_bron, rijen('clients')[0].media_pakket], ['contract', null])
  heel(); assert.equal((await bewaar()).j.ok, true)
  assert.deepEqual([rijen('clients')[0].media_start_bron, rijen('clients')[0].media_pakket], ['contract', 'klein'])
})

test('Content herstellen: zijn de klanten niet te lezen, dan is niet elke post er een zonder klant', async () => {
  vast = { bedrijf: 'nextgensolutions', klanten: new Set([K2]) }
  rijen('clients').push({ id: K1, company_name: 'A' }, { id: K2, company_name: 'B' })
  rijen('social_content_items').push(post({ title: 'Van klant A' }), post({ id: 'p2', client_id: null, title: 'Zonder klant' }))
  leesStuk('clients'); isFout(await vraag(herstel.GET, null, 'GET'))
  heel(); assert.deepEqual((await vraag(herstel.GET, null, 'GET')).j.orphans.map((o: any) => o.title), ['Zonder klant'])
})

test('Goedkeuring aanvragen: geen tweede termijn voor dezelfde maanden, en geen klant "zonder e-mailadres"', async () => {
  rijen('clients').push({ id: K1, company_name: 'A', contact_name: 'An', email: ['an', 'voorbeeld.test'].join('@') })
  rijen('content_goedkeuring_deadlines').push({ id: 't1', client_id: K1, maanden: ['2027-02'], deadline: '2027-01-20', status: 'open' })
  const vraagAan = (dagen: number) => vraag(termijnen.POST, { client_id: K1, maanden: ['2027-02'], termijn_dagen: dagen })
  leesStuk('content_goedkeuring_deadlines'); isFout(await vraagAan(9))
  assert.equal(rijen('content_goedkeuring_deadlines').length, 1)
  heel(); assert.equal((await vraagAan(9)).j.bijgewerkt, true)
  assert.equal(rijen('content_goedkeuring_deadlines').length, 1)
  const venster = () => vraag(termijnen.GET, null, 'GET', `?client_id=${K1}&voorbereiding=1`)
  leesStuk('clients', 2); isFout(await venster()) // de eerste lezing haalt enkel de namen bij de termijnen
  heel(); assert.equal((await venster()).j.klant.voornaam, 'An')
})

test('Een termijn aanpassen, afronden of schrappen: enkel voor een klant die je mag zien', async () => {
  const termijn = { id: C, client_id: K1, maanden: ['2027-02'], deadline: '2027-01-20', status: 'open' }
  const doe = [
    () => vraag(termijnen.PATCH, { id: C, notitie: 'x' }, 'PATCH'), () => vraag(termijnen.PATCH, { id: C, actie: 'alles_goedkeuren' }, 'PATCH'),
    () => termijnen.DELETE(new NextRequest(`http://app.test/x?id=${C}`, { method: 'DELETE' })).then(async (r) => ({ code: r.status, j: await r.json() as any })),
  ]
  for (const actie of doe) {
    leegDb(); rijen('content_goedkeuring_deadlines').push({ ...termijn }); rijen('social_content_items').push(post({ status: 'ready_for_review', planned_date: '2027-02-03' }))
    vast = { bedrijf: 'nextgensolutions', klanten: new Set([K2]) }
    assert.deepEqual([(await actie()).code, rijen('content_goedkeuring_deadlines'), rijen('social_content_items')[0].status], [404, [termijn], 'ready_for_review'])
    vast = null
    assert.equal((await actie()).code, 200)
  }
})
