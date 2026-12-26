import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank, type Rij } from './hulp-nep-databank'

// Storingen onderweg (databank, geen antwoord, een weigering): de app vergeet nooit wat ze zelf inplande,
// en één post die niet lukt houdt de andere niet tegen.

type Post = { id: string; uuid: string; draft: boolean; text: string; media: string[]; publicationDate: { dateTime: string }; providers: { network: string }[] }
/** Per uuid: 'gooi' = geen antwoord maar wel verwerkt, een getal = die status, niet verwerkt. */
const mc = { posts: [] as Post[], fout: {} as Record<string, 'gooi' | number>, puts: [] as string[], vragen: 0, merken: ['77'] }
const nep = {
  metricoolConfigured: () => true,
  listBrands: async () => mc.merken.map((blogId) => ({ blogId, name: blogId })),
  ruweGeplandePosts: async (_b: string, van: string, tot: string) => {
    mc.vragen++
    return mc.posts.filter((p) => { const d = p.publicationDate.dateTime.slice(0, 10); return d >= van && d <= tot }).map((p) => structuredClone(p))
  },
  mcSchrijf: async (_m: string, _p: string, _q: unknown, body: Post) => {
    mc.puts.push(body.uuid)
    const f = mc.fout[body.uuid]
    if (typeof f === 'number') return { ok: false, status: f, json: null, tekst: 'nee' }
    Object.assign(mc.posts.find((x) => x.uuid === body.uuid)!, body)
    if (f === 'gooi') throw new Error('Geen antwoord binnen 10 seconden')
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
const { planRonde, haalTerugVoorVerwijderen, koppelEnPlan } = require('../lib/content/metricool-plannen-server') as typeof import('../lib/content/metricool-plannen-server')

const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const post = (over: Partial<Post> = {}): Post => ({ id: '1', uuid: '900', draft: false, text: 'Nieuwe collectie herfst winkel', media: ['https://cdn.test/a.jpg'], publicationDate: { dateTime: `${dag(5)}T10:00:00` }, providers: [{ network: 'linkedin' }], ...over })
const item = (over: Rij = {}): Rij => ({
  id: 'a', client_id: 'k', status: 'scheduled', content_type: 'post', platform: 'linkedin', platforms: ['linkedin'], planned_date: dag(5), scheduled_date: null, planned_time: '10:00',
  title: 'Herfst', caption: 'Nieuwe collectie herfst winkel', body: null, metricool_post_id: '1', metricool_uuid: '900', metricool_status: 'ingepland',
  metricool_gepland_voor: `${dag(5)}T10:00:00`, metricool_netwerken: ['linkedin'], metricool_poging_op: null, metricool_fout: null, ...over,
})
const NIEUW = { status: 'approved', metricool_status: null, metricool_uuid: null, metricool_gepland_voor: null, metricool_netwerken: null }
const klant = { id: 'k', metricool_blog_id: '77' as string | null }
const db = (items: Rij[], opties = {}) => nepDatabank({ social_content_items: items, clients: [{ ...klant }], app_settings: [] }, opties)
const rij = (d: ReturnType<typeof db>, id = 'a') => d.tabellen.social_content_items.find((r) => r.id === id)!
beforeEach(() => { mc.posts = [post()]; mc.fout = {}; mc.puts = []; mc.vragen = 0; mc.merken = ['77'] })

test('Klanten niet te lezen: de ronde stopt, geen enkele post verliest zijn stand', async () => {
  let stuk = true
  const d = db([item({ status: 'changes_requested' })], { fout: (v: { tabel: string }) => (stuk && v.tabel === 'clients' ? 'timeout' : null) })
  await assert.rejects(planRonde(d))
  assert.equal(rij(d).metricool_status, 'ingepland')
  stuk = false
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Merk even losgekoppeld: wat ingepland staat houdt zijn stand, een nieuwe post krijgt geen_merk', async () => {
  const d = db([item({ status: 'draft' }), item({ ...NIEUW, id: 'b' })])
  d.tabellen.clients[0].metricool_blog_id = null
  await planRonde(d)
  assert.equal(rij(d).metricool_status, 'ingepland')
  assert.equal(rij(d, 'b').metricool_status, 'geen_merk')
  d.tabellen.clients[0].metricool_blog_id = '77'
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Inplannen zonder antwoord dat toch lukte: blijft van de app en gaat bij feedback terug', async () => {
  const d = db([item(NIEUW)])
  mc.posts = [post({ draft: true })]; mc.fout = { 900: 'gooi' }
  await planRonde(d)
  assert.equal(rij(d).metricool_status, 'fout')
  mc.fout = {}
  await planRonde(d, { itemIds: ['a'] })
  assert.equal(rij(d).metricool_status, 'ingepland')
  assert.equal(rij(d).status, 'scheduled')
  rij(d).status = 'changes_requested'
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Een post zonder antwoord houdt de volgende niet tegen', async () => {
  const d = db([item(NIEUW), item({ ...NIEUW, id: 'b', planned_date: dag(20), caption: 'Winterjassen in de etalage' })])
  mc.posts = [post({ draft: true }), post({ id: '2', uuid: '901', draft: true, text: 'Winterjassen in de etalage', publicationDate: { dateTime: `${dag(20)}T10:00:00` } })]
  mc.fout = { 900: 'gooi' }
  await planRonde(d)
  assert.equal(rij(d, 'b').metricool_status, 'ingepland')
})

test('Weigert Metricool het verschuiven, dan een pauze van 30 minuten', async () => {
  const d = db([item({ planned_date: dag(6) })])
  mc.fout = { 900: 400 }
  assert.equal((await planRonde(d)).bekeken, 1)
  assert.equal((await planRonde(d)).bekeken, 0)
  rij(d).metricool_poging_op = new Date(Date.now() - 31 * 60_000).toISOString()
  assert.equal((await planRonde(d)).bekeken, 1)
})

test('Door het team in Metricool ver verzet: de app vindt hem toch en haalt hem terug', async () => {
  mc.posts = [post({ publicationDate: { dateTime: `${dag(40)}T10:00:00` } })]
  const d = db([item({ status: 'changes_requested' })])
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
  mc.posts = [post({ publicationDate: { dateTime: `${dag(40)}T10:00:00` } })]
  assert.deepEqual(await haalTerugVoorVerwijderen(db([item()]), ['a']), [])
  assert.equal(mc.posts[0].draft, true)
})

test('In de app naar een voorbije dag gesleept: terug naar concept, en met een nieuwe dag weer ingepland', async () => {
  const d = db([item({ planned_date: dag(-3) }), item({ id: 'b', status: 'draft', planned_date: dag(-3), metricool_uuid: '901' })])
  mc.posts = [post(), post({ id: '2', uuid: '901' })]
  await planRonde(d)
  assert.deepEqual(mc.posts.map((p) => p.draft), [true, true])
  assert.equal(rij(d).metricool_status, 'te_laat')
  assert.equal(rij(d, 'b').metricool_status, 'teruggezet')
  assert.equal((await planRonde(d)).bekeken, 0)
  Object.assign(rij(d), { planned_date: dag(8), metricool_poging_op: null })
  await planRonde(d)
  assert.equal(mc.posts[0].draft, false)
  assert.equal(mc.posts[0].publicationDate.dateTime, `${dag(8)}T10:00:00`)
})

test('Zelf kiezen: een post die de app inplande blijft van de app, de andere gaat terug', async () => {
  mc.posts = [post(), post({ id: '2', uuid: '901' })]
  const d = db([item({ metricool_status: 'fout', metricool_uuid: '900,901' })])
  await koppelEnPlan(d, 'a', '900')
  assert.equal(mc.posts[1].draft, true)
  assert.equal(rij(d).metricool_status, 'ingepland')
  rij(d).status = 'changes_requested'
  await planRonde(d)
  assert.equal(mc.posts[0].draft, true)
})

test('Zelf kiezen: een post van het team blijft van het team', async () => {
  mc.posts = [post({ draft: true }), post({ id: '2', uuid: '901' })]
  const d = db([item({ metricool_status: 'geen_concept', metricool_uuid: null, metricool_gepland_voor: null, metricool_netwerken: null })])
  await koppelEnPlan(d, 'a', '901')
  assert.equal(rij(d).metricool_status, 'al_ingepland')
  assert.deepEqual(mc.puts, [])
})

test('Meerdere verwijderen, één geweigerd: enkel die komt terug, de andere is meteen bewaard als concept', async () => {
  mc.posts = [post(), post({ id: '2', uuid: '901' })]
  mc.fout = { 901: 500 }
  const d = db([item(), item({ id: 'b', metricool_uuid: '901' })])
  assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a', 'b']), ['b'])
  assert.equal(rij(d).metricool_status, 'teruggezet')
  assert.equal(rij(d, 'b').metricool_status, 'ingepland')
})

test('Verwijderen stopt op tijd: wat niet meer aan de beurt kwam, blijft staan', async () => {
  mc.posts = [post(), post({ id: '2', uuid: '901' })]
  const d = db([item(), item({ id: 'b', metricool_uuid: '901' })])
  const echt = Date.now, schrijf = nep.mcSchrijf
  let extra = 0
  Date.now = () => echt() + extra
  nep.mcSchrijf = async (...a) => { const r = await schrijf(...a); extra += 45_000; return r }
  try { assert.deepEqual(await haalTerugVoorVerwijderen(d, ['a', 'b']), ['b']) } finally { Date.now = echt; nep.mcSchrijf = schrijf }
  assert.deepEqual(mc.puts, ['900'])
})

test('Verwijderen als het merk uit Metricool verdwenen is: dat mag, een storing of verlopen token niet', async () => {
  const lees = nep.ruweGeplandePosts, geval = async (fout: string, merken: string[]) => {
    mc.merken = merken
    nep.ruweGeplandePosts = async () => { throw new Error(fout) }
    try { return await haalTerugVoorVerwijderen(db([item()]), ['a']) } finally { nep.ruweGeplandePosts = lees }
  }
  const nee = (n: number) => `Metricool GET /v2/scheduler/posts → ${n}: nee`
  // Weg uit de lijst van merken: de app kan er niets meer terugzetten.
  for (const f of [nee(403), nee(404), 'Metricool gaf geen lijst van posts.']) assert.deepEqual(await geval(f, ['12', '34']), [], f)
  // Het merk bestaat nog, of we weten het niet (verlopen token = lege lijst): de post staat nog ingepland, dus niet verwijderen.
  for (const f of [nee(401), nee(403), nee(404)]) { assert.deepEqual(await geval(f, ['77', '12']), ['a'], f); assert.deepEqual(await geval(f, []), ['a'], f) }
  for (const f of [nee(429), nee(500), 'Geen antwoord binnen 10 seconden']) assert.deepEqual(await geval(f, ['12']), ['a'], f)
})
