// De vaste rondes (stil akkoord, Metricool, leads uit Meta) nemen geen beslissing op een lezing die mislukte: de volgende
// ronde doet het werk alsnog. Uitvoeren: npx tsx --test tests/ronde-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const adres = (n: string) => [n, 'bedrijf.test'].join('@')
const mc = { posts: [] as any[], puts: 0 }
let blad: string[][] = []
const metricool = {
  metricoolConfigured: () => true, listBrands: async () => [{ blogId: '77', name: '77' }],
  ruweGeplandePosts: async () => mc.posts.map((p) => structuredClone(p)),
  mcSchrijf: async (_m: string, _p: string, _q: unknown, body: any) => { mc.puts++; Object.assign(mc.posts.find((x) => x.uuid === body.uuid)!, body); return { ok: true, status: 200, data: { data: body } } },
}
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === '@/lib/audit') return { logAudit: async () => undefined }
  if (n === './kalender-beheer-server' || n === '@/lib/content/kalender-beheer-server') return { logContentActiviteit: async () => undefined }
  if (n === '@/lib/metricool') return metricool
  if (/leads\/google-sheets-server/.test(n)) return { geldigToken: async () => ({ token: 't', nieuw: null }), leesBlad: async () => ({ rijen: blad }) }
  if (/instellingen\/laden/.test(n)) return { leesInstellingen: async () => ({ werking: {} }) }
  return laad.call(this, n, ...r)
}
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { stilAkkoordRonde } = require('../lib/content/stil-akkoord-server') as typeof import('../lib/content/stil-akkoord-server')
const { planRonde } = require('../lib/content/metricool-plannen-server') as typeof import('../lib/content/metricool-plannen-server')
const { leesBron } = require('../lib/leads/meta-leads-server') as typeof import('../lib/leads/meta-leads-server')
const { vandaagBrussel } = require('../lib/content/deadline-model') as typeof import('../lib/content/deadline-model')

const plus = (n: number) => new Date(Date.parse(`${vandaagBrussel()}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const STORING = { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.', status: 504 }
/** De zoveelste lezing van deze tabel mislukt, één keer. */
const stuk = (tabel: string, welke = 1) => { let n = 0; db.leesfout = (t) => (t === tabel && ++n === welke ? STORING : null) }
const admin = () => createAdminSupabaseClient() as any
beforeEach(() => { leegDb(); console.warn = () => {}; console.error = () => {} })

test('stil akkoord: zonder de termijn uit de mail wordt er niets goedgekeurd', async () => {
  rijen('clients').push({ id: 'k1', company_name: 'Klant', stil_akkoord: true, stil_akkoord_sinds: `${plus(-30)}T08:00:00Z` })
  rijen('content_goedkeuring_deadlines').push({ id: 't1', client_id: 'k1', maanden: [plus(20).slice(0, 7)], deadline: plus(4), status: 'open' })
  rijen('social_content_items').push({ id: 'p1', client_id: 'k1', status: 'ready_for_review', planned_date: plus(20), goedkeuring_deadline: plus(-1), stil_goedgekeurd_op: null })
  stuk('content_goedkeuring_deadlines')
  await assert.rejects(stilAkkoordRonde(admin()))
  assert.equal(rijen('social_content_items')[0].status, 'ready_for_review')
  assert.equal((await stilAkkoordRonde(admin())).goedgekeurd, 0)
})

const post = () => ({ id: '1', uuid: '900', draft: true, text: 'Nieuwe collectie herfst winkel', media: [], publicationDate: { dateTime: `${plus(5)}T10:00:00`, timezone: 'Europe/Brussels' }, providers: [{ network: 'linkedin' }] })
const item = (o = {}) => ({ id: 'a', client_id: 'k', status: 'approved', content_type: 'post', platform: 'linkedin', platforms: ['linkedin'], planned_date: plus(5), scheduled_date: null, planned_time: '10:00', title: 'Herfst', caption: 'Nieuwe collectie herfst winkel', metricool_post_id: null, metricool_uuid: null, metricool_status: null, metricool_gepland_voor: null, metricool_netwerken: null, metricool_poging_op: null, metricool_fout: null, ...o })
test('Metricool: staat inplannen uit, dan ook als de instelling even niet te lezen is', async () => {
  mc.posts = [post()]; mc.puts = 0
  rijen('social_content_items').push(item()); rijen('clients').push({ id: 'k', metricool_blog_id: '77' })
  rijen('app_settings').push({ key: 'werking', value: { metricool: { inplannen: false } } })
  stuk('app_settings')
  await assert.rejects(planRonde(admin()))
  assert.match((await planRonde(admin())).overgeslagen ?? '', /staat uit/)
  assert.deepEqual([mc.puts, rijen('social_content_items')[0].status], [0, 'approved'])
})

test('Metricool: het concept van een andere post wordt nooit gekozen, ook niet na een mislukte lezing', async () => {
  mc.posts = [{ ...post(), draft: false }]; mc.puts = 0
  rijen('clients').push({ id: 'k', metricool_blog_id: '77' })
  rijen('social_content_items').push(item({ status: 'scheduled', metricool_post_id: '1', metricool_uuid: '900', metricool_status: 'ingepland', metricool_gepland_voor: `${plus(5)}T10:00:00`, metricool_netwerken: ['linkedin'] }), item({ id: 'b', planned_date: plus(8) }))
  stuk('social_content_items', 2)
  const r = await planRonde(admin())
  assert.deepEqual([r.ingepland, r.problemen, mc.puts, rijen('social_content_items')[1].status], [0, 1, 0, 'approved'])
})

test('Metricool: staat vanzelf inplannen uit, dan plant een goedkeuring niets in; de knop wel, en terugzetten altijd', async () => {
  const start = (o = {}, draft = true) => { leegDb(); mc.posts = [{ ...post(), draft }]; mc.puts = 0; rijen('social_content_items').push(item(o)); rijen('clients').push({ id: 'k', metricool_blog_id: '77' }); rijen('app_settings').push({ key: 'werking', value: { metricool: { inplannen: false } } }) }
  start()
  await planRonde(admin(), { itemIds: ['a'], vanzelf: true })
  assert.deepEqual([mc.puts, rijen('social_content_items')[0].status], [0, 'approved'])
  await planRonde(admin(), { itemIds: ['a'] })
  assert.deepEqual([mc.puts, rijen('social_content_items')[0].status], [1, 'scheduled'])
  start({ status: 'changes_requested', metricool_post_id: '1', metricool_uuid: '900', metricool_status: 'ingepland', metricool_gepland_voor: `${plus(5)}T10:00:00`, metricool_netwerken: ['linkedin'] }, false)
  await planRonde(admin(), { itemIds: ['a'], vanzelf: true })
  assert.equal(mc.posts[0].draft, true)
})

const KOPPEN = ['id', 'created_time', 'email', 'full_name', 'phone_number', 'form_name']
const bron = { id: 'b1', naam: 'blad', sheet_id: 's', tab_gid: 0, bedrijf: 'nextgenmedia', vanaf: null, actief: true, account_email: null, access_token: null, refresh_token: 'r', token_verloopt_op: null, laatst_gelezen_op: null, laatste_fout: null, rijen_gezien: null } as any
const lead = (naam: string) => { blad = [KOPPEN, ['l:900', '2026-12-25T08:00:00+0000', adres(naam), 'Jan Voorbeeld', 'p:+32470111222', 'Gratis gesprek']]; db.uniek.lead_bron_rijen = [['bron_id', 'extern_id']]; rijen('lead_bronnen').push({ ...bron }) }
test('lead uit Meta: na een mislukte lezing van de kaarten geen tweede kaart, de volgende ronde zet de notitie', async () => {
  lead('jan')
  rijen('opdrachten').push({ id: 'kaart-1', status: 'open', omschrijving: `Contact: Jan Voorbeeld\nE-mail: ${adres('jan')}`, created_at: '2026-12-20T10:00:00Z' })
  stuk('opdrachten')
  assert.equal((await leesBron(admin(), bron)).fouten, 1)
  assert.deepEqual([rijen('opdrachten').length, rijen('lead_bron_rijen')[0].status], [1, 'fout'])
  assert.equal((await leesBron(admin(), bron)).notities, 1)
  assert.deepEqual([rijen('opdrachten').length, rijen('opdracht_notities').length, rijen('opdracht_notities')[0].opdracht_id], [1, 1, 'kaart-1'])
})

test('lead uit Meta: mislukt het bewaren van de antwoorden, dan volgt een nieuwe poging op dezelfde kaart', async () => {
  lead('an')
  let keer = 0
  db.weiger = (t) => (t === 'opdracht_notities' && keer++ === 0 ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
  assert.equal((await leesBron(admin(), bron)).fouten, 1)
  assert.equal((await leesBron(admin(), bron)).notities, 1)
  assert.deepEqual([rijen('opdrachten').length, rijen('opdracht_notities').length], [1, 1])
})

test('lead uit Meta met enkel een naam: ook als de antwoorden niet bewaard raken, blijft het bij één kaart', async () => {
  lead('x'); blad[1][2] = ''; blad[1][4] = ''
  db.weiger = (t) => (t === 'opdracht_notities' ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
  for (let i = 0; i < 3; i++) await leesBron(admin(), bron)
  assert.equal(rijen('opdrachten').length, 1)
})
