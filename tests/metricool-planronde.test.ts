import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank, type Rij } from './hulp-nep-databank'

// De planner voor Metricool met een nagebootste databank en Metricool: een post die niet meer goedgekeurd is,
// verplaatst of verwijderd wordt, mag nooit stil op zijn oude moment verschijnen.

type Post = { id: string; uuid: string; draft: boolean; autoPublish?: boolean; text: string; media: string[]; publicationDate: { dateTime: string }; providers: { network: string }[] }
const mc = { posts: [] as Post[], down: false, weiger: false, puts: [] as Post[], vensters: [] as [string, string][] }
const nep = {
  metricoolConfigured: () => true,
  ruweGeplandePosts: async (_blog: string, van: string, tot: string) => {
    if (mc.down) throw new Error('Geen antwoord binnen 10 seconden')
    mc.vensters.push([van, tot])
    return mc.posts.filter((p) => { const d = p.publicationDate.dateTime.slice(0, 10); return d >= van && d <= tot }).map((p) => structuredClone(p))
  },
  mcSchrijf: async (_m: string, _pad: string, _q: unknown, body: Post) => {
    if (mc.weiger) return { ok: false, status: 500, json: null, tekst: 'fout' }
    mc.puts.push(body)
    const p = mc.posts.find((x) => x.uuid === body.uuid)
    if (p) Object.assign(p, body)
    return { ok: true, status: 200, json: null, tekst: '' }
  },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/metricool') return nep
  return oud.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { planRonde, haalTerugVoorVerwijderen } = require('../lib/content/metricool-plannen-server') as typeof import('../lib/content/metricool-plannen-server')

const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const post = (over: Partial<Post> = {}): Post => ({ id: '1', uuid: '900', draft: false, text: 'Nieuwe collectie herfst winkel', media: ['https://cdn.test/a.jpg'], publicationDate: { dateTime: `${dag(5)}T10:00:00` }, providers: [{ network: 'linkedin' }], ...over })
const item = (over: Rij = {}): Rij => ({
  id: 'a', client_id: 'k', status: 'scheduled', content_type: 'post', platform: 'linkedin', platforms: ['linkedin'], planned_date: dag(5), scheduled_date: null, planned_time: '10:00',
  title: 'Herfst', caption: 'Nieuwe collectie herfst winkel', body: null, metricool_post_id: '1', metricool_uuid: '900', metricool_status: 'ingepland',
  metricool_gepland_voor: `${dag(5)}T10:00:00`, metricool_netwerken: ['linkedin'], metricool_poging_op: null, metricool_fout: null, ...over,
})
const db = (...items: Rij[]) => nepDatabank({ social_content_items: items, clients: [{ id: 'k', metricool_blog_id: '77' }], app_settings: [] })
beforeEach(() => { mc.posts = [post()]; mc.down = false; mc.weiger = false; mc.puts = []; mc.vensters = [] })

test('Metricool even weg: een teruggetrokken post gaat de volgende ronde alsnog terug naar concept', async () => {
  const d = db(item({ status: 'changes_requested' }))
  mc.down = true
  await planRonde(d)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'ingepland')
  assert.match(d.tabellen.social_content_items[0].metricool_fout, /niet bereikbaar/)
  mc.down = false
  await planRonde(d)
  assert.equal(mc.puts.length, 1)
  assert.equal(mc.posts[0].draft, true)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'teruggezet')
  assert.equal(d.tabellen.social_content_items[0].metricool_fout, null)
})

test('Metricool even weg: een goedgekeurde post die nog moet staat op fout, zoals vroeger', async () => {
  const d = db(item({ status: 'approved', metricool_status: null, metricool_gepland_voor: null, metricool_uuid: null, metricool_netwerken: null }))
  mc.down = true
  await planRonde(d)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'fout')
})

test('Verschuiven dat mislukt, wordt opnieuw geprobeerd', async () => {
  const d = db(item({ planned_date: dag(6) }))
  mc.weiger = true
  await planRonde(d)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'ingepland')
  mc.weiger = false
  await planRonde(d)
  assert.equal(mc.posts[0].publicationDate.dateTime, `${dag(6)}T10:00:00`)
})

test('Deels ingepland door de app: gaat terug naar concept; wat het team zelf inplande nooit', async () => {
  const d = db(item({ status: 'draft', metricool_status: 'fout' }), item({ id: 'b', status: 'draft', metricool_uuid: '901', metricool_status: 'fout', metricool_netwerken: null }), item({ id: 'c', status: 'draft', metricool_uuid: '902', metricool_status: 'al_ingepland', metricool_netwerken: null }))
  mc.posts = [post(), post({ id: '2', uuid: '901' }), post({ id: '3', uuid: '902' })]
  await planRonde(d)
  assert.deepEqual(mc.puts.map((p) => p.uuid), ['900'])
})

test('Opnieuw nakijken houdt "door de app ingepland"', async () => {
  const d = db(item())
  await planRonde(d, { itemIds: ['a'] })
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'ingepland')
  d.tabellen.social_content_items[0].status = 'changes_requested'
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Een post die het team zelf inplande blijft "al ingepland" en wordt nooit teruggezet', async () => {
  const d = db(item({ status: 'approved', metricool_status: null, metricool_uuid: null, metricool_gepland_voor: null, metricool_netwerken: null }))
  await planRonde(d)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'al_ingepland')
  assert.equal(d.tabellen.social_content_items[0].status, 'scheduled')
  d.tabellen.social_content_items[0].status = 'draft'
  await planRonde(d)
  assert.equal(mc.puts.length, 0)
})

test('Een maand verzet: dezelfde post schuift mee, ook buiten de week rond de nieuwe datum', async () => {
  const d = db(item({ planned_date: dag(35) }))
  await planRonde(d)
  assert.equal(mc.puts.length, 1)
  assert.equal(mc.posts[0].publicationDate.dateTime, `${dag(35)}T10:00:00`)
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'ingepland')
})

test('Verzet en terug naar concept: de post op de oude dag gaat terug', async () => {
  const d = db(item({ planned_date: dag(35), status: 'draft' }))
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Een oud moment in het verleden telt niet mee (al verschenen)', async () => {
  const d = db(item({ planned_date: dag(35), metricool_gepland_voor: `${dag(-3)}T10:00:00` }))
  mc.posts = [post({ publicationDate: { dateTime: `${dag(-3)}T10:00:00` } })]
  await planRonde(d)
  assert.equal(mc.puts.length, 0)
})

test('Te laat of zonder merk: na een nieuwe datum of koppeling vanzelf opnieuw, met een pauze ertussen', async () => {
  const basis = { status: 'approved', metricool_uuid: null, metricool_gepland_voor: null, metricool_netwerken: null }
  mc.posts = [post({ draft: true }), post({ id: '2', uuid: '901', draft: true, publicationDate: { dateTime: `${dag(20)}T10:00:00` } })]
  const d = db(item({ ...basis, metricool_status: 'te_laat' }), item({ ...basis, id: 'b', planned_date: dag(20), metricool_status: 'geen_merk' }))
  await planRonde(d)
  assert.equal(mc.puts.length, 2)
  const e = db(item({ ...basis, metricool_status: 'te_laat', metricool_poging_op: new Date().toISOString() }))
  assert.equal((await planRonde(e)).bekeken, 0)
})

test('Meer dan 1000 posts: ook de laatste komt aan de beurt', async () => {
  const klaar = Array.from({ length: 1200 }, (_, i) => item({ id: `p${String(i).padStart(4, '0')}`, metricool_uuid: `x${i}` }))
  const d = db(...klaar, item({ id: 'zz', status: 'approved', metricool_status: null, metricool_uuid: null, metricool_gepland_voor: null, metricool_netwerken: null }))
  mc.posts = [post({ draft: true })]
  const u = await planRonde(d)
  assert.equal(u.bekeken, 1)
  assert.equal(u.ingepland, 1)
})

test('Verwijderen: eerst terug naar concept in Metricool', async () => {
  const d = db(item())
  assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a']), [])
  assert.equal(mc.posts[0].draft, true)
})

test('Verwijderen: lukt het terugzetten niet, dan zegt de app welke post nog ingepland staat', async () => {
  const d = db(item())
  mc.down = true
  assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a']), ['a'])
  mc.down = false; mc.weiger = true
  assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a']), ['a'])
  assert.equal(d.tabellen.social_content_items[0].metricool_status, 'ingepland')
})

test('Verwijderen: een concept, een post van het team of een post die al verscheen vraagt niets aan Metricool', async () => {
  mc.down = true
  const d = db(item({ status: 'draft', metricool_status: null }), item({ id: 'b', metricool_status: 'al_ingepland', metricool_netwerken: null }), item({ id: 'c', metricool_gepland_voor: `${dag(-1)}T10:00:00` }))
  assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a', 'b', 'c']), [])
})
