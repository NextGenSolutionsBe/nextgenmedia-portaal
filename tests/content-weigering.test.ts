// Content en de databank die even niet meewerkt: niets telt als gelukt, goedgekeurd of ingepland als het dat niet is, en de
// volgende poging maakt het af. Uitvoeren: npx tsx --test tests/content-weigering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen, type Rij } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const mc = { posts: [] as any[], puts: 0, weiger: false, bijLezen: null as (() => void) | null }
const metricool = {
  metricoolConfigured: () => true, listBrands: async () => [{ blogId: '77', name: '77' }],
  ruweGeplandePosts: async () => { mc.bijLezen?.(); return mc.posts.map((p) => structuredClone(p)) },
  mcSchrijf: async (_m: string, _p: string, _q: unknown, body: any) => {
    mc.puts++
    if (mc.weiger) return { ok: false, status: 400, json: null, tekst: 'nee' }
    Object.assign(mc.posts.find((x) => x.uuid === body.uuid)!, body)
    return { ok: true, status: 200, json: null, tekst: '' }
  },
}
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === '@/lib/audit') return { logAudit: async () => undefined }
  if (n === './kalender-beheer-server' || n === '@/lib/content/kalender-beheer-server') return { logContentActiviteit: async () => undefined }
  if (n === '@/lib/metricool') return metricool
  if (n === '@/lib/agenda/app-taken-server') return { appPersonen: async () => [{ id: 'p1', naam: 'Planner' }], kiesPersoon: () => 'p1' }
  if (n === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ organisatie: { planning_persoon: 'Planner' }, werking: {} }) }
  return laad.call(this, n, ...r)
}
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { keurAllesGoed, conceptenNaarKlant, maandTellingen } = require('../lib/content/goedkeuring-deadlines') as typeof import('../lib/content/goedkeuring-deadlines')
const { stilAkkoordRonde, zetStilAkkoord } = require('../lib/content/stil-akkoord-server') as typeof import('../lib/content/stil-akkoord-server')
const { pakketNaAkkoord } = require('../lib/content/media-pakket-server') as typeof import('../lib/content/media-pakket-server')
const { zetItemLabels } = require('../lib/content/kalender-stijl-server') as typeof import('../lib/content/kalender-stijl-server')
const { syncContentNaarAgenda } = require('../lib/content/agenda-sync-server') as typeof import('../lib/content/agenda-sync-server')
const { planRonde } = require('../lib/content/metricool-plannen-server') as typeof import('../lib/content/metricool-plannen-server')
const { vandaagBrussel } = require('../lib/content/deadline-model') as typeof import('../lib/content/deadline-model')

const STORING = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
/** De zoveelste lezing van deze tabel mislukt, één keer. */
const leesStuk = (tabel: string, welke = 1) => { let n = 0; db.leesfout = (t) => (t === tabel && ++n === welke ? STORING : null) }
/** Deze schrijfactie weigert de databank. */
const schrijfStuk = (tabel: string, als: (r: Rij) => boolean = () => true) => { db.weiger = (t, r) => (t === tabel && als(r) ? STORING : null) }
/** Na zoveel gelukte schrijfacties weigert de databank alles. */
const valtUitNa = (goed: number) => { let n = 0; db.weiger = () => (++n > goed ? STORING : null) }
const heel = () => { db.weiger = null; db.leesfout = null }
const plus = (n: number) => new Date(Date.parse(`${vandaagBrussel()}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const admin = () => createAdminSupabaseClient() as any
const wie = { id: 'u1', email: null }
beforeEach(() => { leegDb(); Object.assign(mc, { posts: [], puts: 0, weiger: false, bijLezen: null }); console.warn = () => {}; console.error = () => {} })

test('alles goedkeuren: lukt één maand niet, dan blijft de termijn open en maakt een nieuwe klik het af', async () => {
  rijen('content_goedkeuring_deadlines').push({ id: 't1', client_id: 'k1', maanden: ['2027-01', '2027-02'], deadline: '2027-01-05', status: 'open' })
  rijen('social_content_items').push({ id: 'a', client_id: 'k1', status: 'ready_for_review', planned_date: '2027-01-10' }, { id: 'b', client_id: 'k1', status: 'ready_for_review', planned_date: '2027-02-10' })
  let keer = 0
  schrijfStuk('content_goedkeuring_deadlines')
  await assert.rejects(keurAllesGoed(admin(), 't1', wie), /timeout/) // en niet "al afgerond"
  schrijfStuk('social_content_items', () => ++keer === 2)
  await assert.rejects(keurAllesGoed(admin(), 't1', wie), /timeout/)
  assert.deepEqual(rijen('social_content_items').map((r) => r.status), ['approved', 'ready_for_review'])
  assert.equal(rijen('content_goedkeuring_deadlines')[0].status, 'open')
  heel()
  assert.equal((await keurAllesGoed(admin(), 't1', wie)).ok, true)
  assert.deepEqual([rijen('social_content_items')[1].status, rijen('content_goedkeuring_deadlines')[0].status], ['approved', 'afgerond'])
})

test('alles goedkeuren: valt de databank onderweg uit, dan staat de termijn nog open en doet een nieuwe klik de rest', async () => {
  // Na elke stap: termijn aangeraakt, eerste maand goedgekeurd, tweede maand goedgekeurd.
  for (const goed of [1, 2, 3]) {
    leegDb()
    rijen('content_goedkeuring_deadlines').push({ id: 't1', client_id: 'k1', maanden: ['2027-01', '2027-02'], deadline: '2027-01-05', status: 'open' })
    rijen('social_content_items').push({ id: 'a', client_id: 'k1', status: 'ready_for_review', planned_date: '2027-01-10' }, { id: 'b', client_id: 'k1', status: 'ready_for_review', planned_date: '2027-02-10' })
    valtUitNa(goed)
    await assert.rejects(keurAllesGoed(admin(), 't1', wie), /timeout/)
    assert.equal(rijen('content_goedkeuring_deadlines')[0].status, 'open')
    heel()
    assert.equal((await keurAllesGoed(admin(), 't1', wie)).ok, true)
    assert.deepEqual([rijen('social_content_items').map((r) => r.status), rijen('content_goedkeuring_deadlines')[0].status], [['approved', 'approved'], 'afgerond'])
    assert.deepEqual(await keurAllesGoed(admin(), 't1', wie), { ok: false, fout: 'Deze deadline is al afgerond.' })
  }
})

test('goedkeuring aanvragen: niet verstuurde concepten en niet gelezen aantallen zijn een fout, geen nul', async () => {
  rijen('social_content_items').push({ id: 'a', client_id: 'k1', status: 'draft', planned_date: '2027-01-10' })
  schrijfStuk('social_content_items')
  await assert.rejects(conceptenNaarKlant(admin(), 'k1', ['2027-01'], null), /timeout/)
  heel(); leesStuk('social_content_items')
  await assert.rejects(maandTellingen(admin(), 'k1', ['2027-01']), /timeout/)
  heel()
  assert.equal(await conceptenNaarKlant(admin(), 'k1', ['2027-01'], null), 1)
})

test('stil akkoord: lukt het goedkeuren bij één klant niet, dan volgt die de volgende ronde en gaan de anderen door', async () => {
  for (const k of ['k1', 'k2']) {
    rijen('clients').push({ id: k, company_name: k, stil_akkoord: true, stil_akkoord_sinds: `${plus(-30)}T08:00:00Z` })
    rijen('content_goedkeuring_deadlines').push({ id: `t-${k}`, client_id: k, maanden: [plus(20).slice(0, 7)], deadline: plus(-1), status: 'open' })
    rijen('social_content_items').push({ id: `p-${k}`, client_id: k, status: 'ready_for_review', planned_date: plus(20), goedkeuring_deadline: null, stil_goedgekeurd_op: null })
  }
  let keer = 0
  schrijfStuk('social_content_items', () => ++keer === 1)
  assert.equal((await stilAkkoordRonde(admin())).goedgekeurd, 1)
  assert.deepEqual(rijen('social_content_items').map((r) => r.status).sort(), ['approved', 'ready_for_review'])
  assert.deepEqual(rijen('content_goedkeuring_deadlines').map((r) => r.status).sort(), ['afgerond', 'open'])
  heel()
  assert.equal((await stilAkkoordRonde(admin())).goedgekeurd, 1)
  assert.deepEqual(rijen('social_content_items').map((r) => r.status), ['approved', 'approved'])
  assert.deepEqual(rijen('content_goedkeuring_deadlines').map((r) => r.status), ['afgerond', 'afgerond'])
})

test('stil akkoord: valt de databank onderweg uit, dan staat de termijn nog open en doet de volgende ronde de rest', async () => {
  for (const goed of [1, 2]) {
    leegDb()
    rijen('clients').push({ id: 'k1', company_name: 'k1', stil_akkoord: true, stil_akkoord_sinds: `${plus(-30)}T08:00:00Z` })
    rijen('content_goedkeuring_deadlines').push({ id: 't1', client_id: 'k1', maanden: [plus(20).slice(0, 7)], deadline: plus(-1), status: 'open' })
    rijen('social_content_items').push({ id: 'p1', client_id: 'k1', status: 'ready_for_review', planned_date: plus(20), goedkeuring_deadline: null, stil_goedgekeurd_op: null })
    valtUitNa(goed)
    assert.equal((await stilAkkoordRonde(admin())).termijnen, 0)
    assert.equal(rijen('content_goedkeuring_deadlines')[0].status, 'open')
    heel()
    assert.equal((await stilAkkoordRonde(admin())).termijnen, 1)
    assert.deepEqual([rijen('social_content_items')[0].status, rijen('content_goedkeuring_deadlines')[0].status], ['approved', 'afgerond'])
  }
})

test('stil akkoord op de deadline van de post zelf: één klant die niet lukt, houdt de anderen niet tegen', async () => {
  for (const k of ['k1', 'k2']) {
    rijen('clients').push({ id: k, company_name: k, stil_akkoord: true, stil_akkoord_sinds: `${plus(-30)}T08:00:00Z` })
    rijen('social_content_items').push({ id: `p-${k}`, client_id: k, status: 'ready_for_review', planned_date: plus(20), goedkeuring_deadline: plus(-1), stil_goedgekeurd_op: null })
  }
  let keer = 0
  schrijfStuk('social_content_items', () => ++keer === 1)
  assert.equal((await stilAkkoordRonde(admin())).goedgekeurd, 1)
  heel()
  assert.equal((await stilAkkoordRonde(admin())).goedgekeurd, 1)
  assert.deepEqual(rijen('social_content_items').map((r) => r.status), ['approved', 'approved'])
})

test('stil akkoord aanzetten: pas aan als de wachtende posts hun deadline hebben, met de termijn uit de instellingen', async () => {
  rijen('clients').push({ id: 'k1', stil_akkoord: false, stil_akkoord_sinds: null })
  rijen('social_content_items').push({ id: 'a', client_id: 'k1', status: 'ready_for_review', planned_date: '2027-01-10', goedkeuring_deadline: null })
  rijen('app_settings').push({ key: 'werking', value: { media: { goedkeuring_dagen: 12 } } })
  for (const maakStuk of [() => schrijfStuk('social_content_items'), () => leesStuk('app_settings')]) {
    maakStuk()
    await assert.rejects(zetStilAkkoord(admin(), 'k1', true), /timeout/)
    assert.deepEqual([rijen('clients')[0].stil_akkoord, rijen('social_content_items')[0].goedkeuring_deadline], [false, null])
    heel()
  }
  assert.equal((await zetStilAkkoord(admin(), 'k1', true)).nieuweDeadlines, 1)
  assert.deepEqual([rijen('clients')[0].stil_akkoord, rijen('social_content_items')[0].goedkeuring_deadline], [true, plus(12)])
})

test('pakket uit een aanvaarde offerte: nooit met de standaardaantallen als de instellingen niet te lezen zijn', async () => {
  rijen('offertes').push({ id: 'o1', client_id: 'k1', merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', inhoud: { diensten: ['social_media'], fiches: { social_media: { pakket: 'Klein' } } } })
  rijen('clients').push({ id: 'k1', media_pakket: null }); rijen('client_services').push({ id: 's1', client_id: 'k1', service_slug: 'social-media', config: {} })
  rijen('app_settings').push({ key: 'werking', value: { media: { pakketten: [{ key: 'klein', naam: 'Klein', prijs: 595, posts: 9, reels: 1, stories: 0, community: 125 }] } } })
  for (const tabel of ['offertes', 'app_settings']) {
    leesStuk(tabel)
    await assert.rejects(pakketNaAkkoord(admin(), 'o1'), /timeout/, tabel)
  }
  assert.deepEqual([rijen('clients')[0].media_pakket, rijen('client_services')[0].config], [null, {}])
  heel()
  await pakketNaAkkoord(admin(), 'o1')
  assert.deepEqual([rijen('clients')[0].media_pakket, rijen('client_services')[0].config.posts], ['klein', 9])
})

test('labels van een post: zijn de labels niet te lezen, dan blijft staan wat er stond', async () => {
  rijen('social_content_items').push({ id: 'a', client_id: 'k1', labels: ['l1'] })
  rijen('content_labels').push({ id: 'l1', client_id: 'k1' }, { id: 'l2', client_id: 'k1' })
  leesStuk('content_labels')
  await assert.rejects(zetItemLabels(admin(), 'k1', 'a', ['l1', 'l2']), /timeout/)
  assert.deepEqual(rijen('social_content_items')[0].labels, ['l1'])
  heel()
  assert.deepEqual(await zetItemLabels(admin(), 'k1', 'a', ['l1', 'l2']), ['l1', 'l2'])
})

const agenda = () => {
  rijen('ag_mappen').push({ id: 'm', parent_id: null, naam: 'Klant', client_id: 'k1', verwijderd_op: null })
  rijen('ag_lijsten').push({ id: 'l', map_id: 'm', naam: 'Contentkalender', volgorde: 1, verwijderd_op: null })
  rijen('social_content_items').push({ id: 'a', client_id: 'k1', title: 'Post', content_type: 'post', platform: 'meta', platforms: ['meta'], status: 'approved', planned_date: '2099-01-10', clickup_task_id: null })
  rijen('clients').push({ id: 'k1', company_name: 'Klant' })
}
test('contentkalender naar de agenda: niet te lezen is niet "geen mapje voor deze klant"', async () => {
  agenda()
  for (const [tabel, welke] of [['ag_mappen', 1], ['ag_mappen', 2], ['ag_lijsten', 1]] as const) {
    leesStuk(tabel, welke)
    await assert.rejects(syncContentNaarAgenda(admin(), 'k1'), /timeout/, `${tabel} ${welke}`)
  }
  assert.equal(rijen('ag_items').length, 0)
  // Hapert er niets, dan is het na één ronde klaar: taak, planner en stand.
  heel()
  const tel = () => syncContentNaarAgenda(admin(), 'k1').then((r) => r.ok && [r.nieuw, r.bijgewerkt, r.ongewijzigd])
  assert.deepEqual([await tel(), await tel(), rijen('ag_toegewezen').length], [[1, 0, 0], [0, 0, 1], 1])
})

test('contentkalender naar de agenda: raakt er niemand op de taak, dan zet de volgende ronde de planner er alsnog op', async () => {
  agenda()
  schrijfStuk('ag_toegewezen')
  await syncContentNaarAgenda(admin(), 'k1')
  assert.deepEqual([rijen('ag_items').length, rijen('ag_toegewezen').length], [1, 0])
  await syncContentNaarAgenda(admin(), 'k1') // nog altijd niet: de taak blijft wachten
  heel()
  await syncContentNaarAgenda(admin(), 'k1')
  assert.deepEqual(rijen('ag_toegewezen').map((r) => [r.item_id, r.persoon_id]), [[rijen('ag_items')[0].id, 'p1']])
  // Daarna is er niets meer te doen, ook niet als iemand de taak aan een ander gaf.
  db.tabellen.ag_toegewezen = []
  assert.deepEqual(await syncContentNaarAgenda(admin(), 'k1').then((r) => r.ok && [r.nieuw, r.bijgewerkt, r.ongewijzigd]), [0, 0, 1])
  assert.deepEqual([rijen('ag_items').length, rijen('ag_toegewezen').length], [1, 0])
})

const post = (o = {}) => ({ id: '1', uuid: '900', draft: true, text: 'Nieuwe collectie herfst winkel', media: ['https://cdn.test/a.jpg'], publicationDate: { dateTime: `${plus(5)}T10:00:00`, timezone: 'Europe/Brussels' }, providers: [{ network: 'linkedin' }], ...o })
const start = () => {
  mc.posts = [post()]
  rijen('clients').push({ id: 'k', metricool_blog_id: '77' })
  rijen('social_content_items').push({ id: 'a', client_id: 'k', status: 'approved', content_type: 'post', platform: 'linkedin', platforms: ['linkedin'], planned_date: plus(5), scheduled_date: null, planned_time: '10:00', title: 'Herfst', caption: 'Nieuwe collectie herfst winkel', metricool_post_id: null, metricool_uuid: null, metricool_status: null, metricool_gepland_voor: null, metricool_netwerken: null, metricool_poging_op: null, metricool_fout: null })
  return rijen('social_content_items')[0]
}
test('Metricool: raakt het inplannen niet bewaard, dan gaat de post na feedback van de klant toch terug naar concept', async () => {
  const r = start()
  schrijfStuk('social_content_items', (x) => x.metricool_status === 'ingepland')
  await planRonde(admin())
  assert.deepEqual([mc.puts, mc.posts[0].draft], [1, false])
  heel()
  r.status = 'changes_requested'
  await planRonde(admin(), { itemIds: ['a'], vanzelf: true })
  assert.equal(mc.posts[0].draft, true)
})

test('Metricool: bewaart de databank niets, dan wordt er niets ingepland; de volgende ronde doet het', async () => {
  const r = start()
  schrijfStuk('social_content_items')
  assert.equal((await planRonde(admin())).problemen, 1)
  assert.deepEqual([mc.puts, r.metricool_status], [0, null])
  heel()
  assert.equal((await planRonde(admin())).ingepland, 1)
  assert.deepEqual([mc.puts, r.metricool_status, r.status], [1, 'ingepland', 'scheduled'])
})

test('Metricool: weigert Metricool de post, dan eigent de app zich niets toe', async () => {
  const r = start()
  mc.weiger = true
  await planRonde(admin())
  assert.deepEqual([r.metricool_status, r.metricool_gepland_voor, r.metricool_netwerken], ['fout', null, null])
})

test('Metricool: plande een andere ronde hem net in, dan blijft hij van de app, ook als het nalezen mislukt', async () => {
  const r = start()
  mc.bijLezen = () => { mc.posts[0].draft = false; Object.assign(r, { status: 'scheduled', metricool_status: 'ingepland', metricool_uuid: '900', metricool_gepland_voor: `${plus(5)}T10:00:00`, metricool_netwerken: ['linkedin'], metricool_poging_op: new Date().toISOString() }) }
  leesStuk('social_content_items', 3)
  await planRonde(admin())
  assert.deepEqual([mc.puts, r.metricool_status], [0, 'ingepland'])
})

test('Metricool: twee rondes tegelijk op dezelfde post plannen hem één keer in', async () => {
  const r = start()
  // De andere ronde begon er net aan: wij lazen de post nog zonder stand.
  mc.bijLezen = () => { Object.assign(r, { metricool_status: 'fout', metricool_uuid: '900', metricool_gepland_voor: `${plus(5)}T10:00:00`, metricool_netwerken: ['linkedin'], metricool_poging_op: new Date().toISOString() }) }
  await planRonde(admin())
  assert.deepEqual([mc.puts, r.metricool_netwerken], [0, ['linkedin']])
})
