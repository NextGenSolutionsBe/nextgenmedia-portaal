// Website van de klant (Framer) en Founders-video's als de databank even niet meewerkt: niets komt dubbel op de website, niets
// verdwijnt zonder dat de app het weet, en "opgehaald", "verwijderd" of "gepubliceerd" enkel als het zo is.
// Uitvoeren: npx tsx --test tests/cms-weigering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const STORING = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
/** Wissen kan de gedeelde nagebootste databank niet laten mislukken, en de opslag onthoudt niets: dat gebeurt hier. */
let wissenStuk = false, bestandenWeg: string[] = []
const echt = globalThis.fetch
globalThis.fetch = (async (u: any, init: RequestInit = {}) => {
  const pad = new URL(String(u)).pathname
  if (init.method === 'DELETE' && pad.startsWith('/storage/')) bestandenWeg.push(...JSON.parse(String(init.body)).prefixes)
  else if (init.method === 'DELETE' && wissenStuk) return new Response(JSON.stringify(STORING), { status: 500 })
  return echt(u, init)
}) as typeof fetch

/** Een kleine Framer in het geheugen: één collectie. Een slug die al bestaat, krijgt zoals daar een andere naam. */
type Item = { id: string; slug: string; fieldData: any }
const framer = { items: [] as Item[], volg: 0 }
const collectie = {
  id: 'fc', name: 'Nieuws', managedBy: 'user', slugFieldName: null,
  getFields: async () => [{ id: 'titel', name: 'Titel', type: 'string' }],
  getItems: async () => framer.items.map((i) => ({ ...i })),
  addItems: async (lijst: any[]) => {
    for (const x of lijst) {
      if (x.id) Object.assign(framer.items.find((i) => i.id === x.id)!, x)
      else framer.items.push({ id: `f${++framer.volg}`, slug: framer.items.some((i) => i.slug === x.slug) ? `${x.slug}-2` : x.slug, fieldData: x.fieldData })
    }
  },
  removeItems: async (ids: string[]) => { framer.items = framer.items.filter((i) => !ids.includes(i.id)) },
}
;(globalThis as any).nepFramer = { getCollections: async () => [collectie], publish: async () => ({}), disconnect: async () => undefined }
// lib/framer-cms.ts haalt framer-api pas op als het nodig is (import()): dat gaat langs deze haak, niet langs require.
const kanHaken = typeof (Module as any).registerHooks === 'function'
if (kanHaken) (Module as any).registerHooks({ resolve: (n: string, c: unknown, verder: any) => (n === 'framer-api' ? { url: 'data:text/javascript,export const connect = async () => globalThis.nepFramer', format: 'module', shortCircuit: true } : verder(n, c)) })
const cms = (naam: string, doe: () => Promise<void>) => test(naam, { skip: !kanHaken && 'deze Node kent registerHooks niet' }, doe)

const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const NEP: Record<string, any> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => undefined },
  '@/lib/supabase/server': { createAdminSupabaseClient },
  '@/lib/portal-auth': { requirePortalPermission: async () => ({ ok: true, session: { clientId: 'k1', userId: 'u' } }), logPortalAction: async () => undefined },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: 'team', isAdmin: true }) },
}
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) { return n in NEP ? NEP[n] : laad.call(this, n, ...r) }
const { NextRequest } = require('next/server') as typeof import('next/server')
const { importFramerCms } = require('../lib/cms-import') as typeof import('../lib/cms-import')
const publiceren = require('../app/api/portal/cms/publish/route') as typeof import('../app/api/portal/cms/publish/route')
const verversen = require('../app/api/portal/cms/sync/route') as typeof import('../app/api/portal/cms/sync/route')
const item = require('../app/api/portal/cms/item/route') as typeof import('../app/api/portal/cms/item/route')
const founders = require('../app/api/admin/founders-of-flanders/[id]/route') as typeof import('../app/api/admin/founders-of-flanders/[id]/route')
const { kopieerInstagramMedia } = require('../lib/founders-media-server') as typeof import('../lib/founders-media-server')

const leesStuk = (tabel: string, welke = 1) => { let n = 0; db.leesfout = (t) => (t === tabel && ++n === welke ? STORING : null) }
const schrijfStuk = (tabel: string, als: (r: any) => boolean = () => true) => { db.weiger = (t, r) => (t === tabel && als(r) ? STORING : null) }
const heel = () => { db.weiger = null; db.leesfout = null; wissenStuk = false }
const vraag = async (r: Promise<Response>) => { const a = await r; return { code: a.status, j: await a.json() as any } }
const isFout = (r: { code: number; j: any }) => { assert.ok(r.code >= 400 && r.j.error && !r.j.ok, JSON.stringify(r)); assert.doesNotMatch(r.j.error, /statement/) }
const verzoek = (methode = 'POST', body?: unknown) => new NextRequest('http://app.test/x', { method: methode, body: body === undefined ? undefined : JSON.stringify(body) })
const publiceer = () => vraag(publiceren.POST(verzoek()))
const rij = (o: any = {}) => ({ id: 'r1', collection_id: 'c1', framer_item_id: null, slug: 'nieuw', status: 'new', updated_at: 't1', field_data: { titel: 'Nieuw' }, ...o })

beforeEach(() => {
  leegDb(); heel(); bestandenWeg = []; framer.items = []; console.error = () => {}
  rijen('clients').push({ id: 'k1', cms_enabled: true, framer_project_url: 'https://framer.test/x', framer_api_key: 'x' })
  rijen('cms_collections').push({ id: 'c1', client_id: 'k1', framer_collection_id: 'fc', client_editable: true, fields: [{ id: 'titel', name: 'Titel', type: 'string', editable: true }] })
})

cms('publiceren: onthoudt de app een nieuw item niet, dan zegt ze dat en komt het de volgende keer niet dubbel', async () => {
  rijen('cms_items').push(rij())
  schrijfStuk('cms_items', (r) => 'framer_item_id' in r)
  const r = await publiceer()
  isFout(r); assert.match(r.j.error, /"nieuw" kon niet bewaard worden\. Publiceer opnieuw/)
  assert.deepEqual([r.j.summary.pushed, framer.items.length, rijen('cms_items')[0].status], [0, 0, 'new'])
  heel()
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual([framer.items.map((i) => i.slug), rijen('cms_items')[0].status, rijen('cms_items')[0].framer_item_id], [['nieuw'], 'synced', framer.items[0].id])
})

cms('publiceren: wat al op de website stond of bij een ander item hoort, gaat er nooit door zo\'n fout af', async () => {
  // In Framer zelf gemaakt met dezelfde slug: de app kent het nog niet.
  framer.items = [{ id: 'eigen', slug: 'nieuw', fieldData: {} }]
  rijen('cms_items').push(rij())
  schrijfStuk('cms_items', (r) => 'framer_item_id' in r)
  isFout(await publiceer())
  assert.ok(framer.items.some((i) => i.id === 'eigen'))
  // Twee nieuwe items met dezelfde slug: het eerste krijgt het nummer, het tweede niet.
  heel(); framer.items = []; db.tabellen.cms_items = [rij({ id: 'r1', slug: 'zelfde' }), rij({ id: 'r2', slug: 'zelfde' })]
  db.weiger = (t, r) => (t === 'cms_items' && r.framer_item_id && rijen(t).some((x) => x.framer_item_id === r.framer_item_id) ? { code: '23505', message: 'duplicate key value violates unique constraint' } : null)
  isFout(await publiceer())
  const eerste = rijen('cms_items').find((r) => r.framer_item_id)!
  assert.deepEqual([eerste.status, framer.items.some((i) => i.id === eerste.framer_item_id)], ['synced', true])
})

cms('ophalen: een collectie die dicht stond voor de klant gaat niet open, en wat niet lukte wordt gezegd', async () => {
  framer.items = [{ id: 'f1', slug: 'a', fieldData: { titel: { type: 'string', value: 'Nu op de website' } } }]
  rijen('cms_collections')[0].client_editable = false
  leesStuk('cms_collections')
  await assert.rejects(importFramerCms('k1'), /timeout/)
  assert.equal(rijen('cms_collections')[0].client_editable, false)
  heel()
  rijen('cms_items').push(rij({ framer_item_id: 'f1', slug: 'a', status: 'synced', field_data: { titel: 'Oud' } }))
  for (const tabel of ['cms_collections', 'cms_items']) {
    schrijfStuk(tabel)
    await assert.rejects(importFramerCms('k1'), /Niet alles is opgehaald \(Nieuws\)/, tabel)
  }
  heel()
  await importFramerCms('k1')
  assert.deepEqual([rijen('cms_items')[0].field_data.titel, rijen('cms_collections')[0].client_editable], ['Nu op de website', false])
})

cms('verversen in de klantapp: enkel "opgehaald" als de inhoud echt ververst is', async () => {
  framer.items = [{ id: 'f1', slug: 'a', fieldData: { titel: { type: 'string', value: 'Nu op de website' } } }]
  rijen('cms_items').push(rij({ framer_item_id: 'f1', slug: 'a', status: 'synced', field_data: { titel: 'Oud' } }))
  const ververs = () => vraag(verversen.POST())
  for (const welke of [1, 2]) { leesStuk('cms_collections', welke); isFout(await ververs()); heel() }
  schrijfStuk('cms_items'); isFout(await ververs())
  heel(); assert.deepEqual((await ververs()).j, { ok: true, synced: 1 })
  assert.equal(rijen('cms_items')[0].field_data.titel, 'Nu op de website')
})

test('een item verwijderen in de klantapp: niet gelukt is een fout, geen "verwijderd"', async () => {
  rijen('cms_items').push(rij({ id: 'r1', status: 'synced', framer_item_id: 'f1' }), rij({ id: 'r2' }))
  const weg = (id: string) => vraag(item.DELETE(new NextRequest(`http://app.test/x?id=${id}`, { method: 'DELETE' })))
  schrijfStuk('cms_items'); isFout(await weg('r1'))
  heel(); wissenStuk = true; isFout(await weg('r2'))
  assert.deepEqual(rijen('cms_items').map((r) => r.status), ['synced', 'new'])
  heel()
  assert.deepEqual([(await weg('r1')).j.ok, (await weg('r2')).j.ok], [true, true])
  assert.deepEqual(rijen('cms_items').map((r) => r.status), ['deleted'])
})

const INSTA = 'https://www.instagram.com/reel/DetXPGNkfwl/'
const video = () => ({ id: 'v1', titel: 'Voorbeeld', embed: { provider: 'instagram', url: INSTA, formaat: 'staand' }, youtube_id: null, media_status: 'ok', media_poster_pad: 'founders/v1/oud.jpg', media_video_pad: 'founders/v1/oud.mp4', media_fout: null })
test('Founders: een andere link wist de oude video pas als de nieuwe link bewaard is', async () => {
  rijen('founders_videos').push(video())
  const wijzig = () => vraag(founders.PATCH(verzoek('PATCH', { titel: 'Voorbeeld', youtube: 'https://youtu.be/dQw4w9WgXcQ' }), { params: Promise.resolve({ id: 'v1' }) }))
  schrijfStuk('founders_videos'); isFout(await wijzig())
  heel(); leesStuk('founders_videos'); isFout(await wijzig())
  assert.deepEqual([bestandenWeg, rijen('founders_videos')[0].media_video_pad], [[], 'founders/v1/oud.mp4'])
  heel(); assert.equal((await wijzig()).code, 200)
  assert.deepEqual([bestandenWeg, rijen('founders_videos')[0].media_video_pad], [['founders/v1/oud.jpg', 'founders/v1/oud.mp4'], null])
})

test('Founders: opnieuw ophalen wist de oude video niet als de nieuwe niet bewaard raakt', async () => {
  rijen('founders_videos').push(video())
  db.buiten = async (url) => (url.includes('instagram.com/reel') ? new Response('<img class="EmbeddedMediaImage" src="https://scontent.cdninstagram.com/a.jpg"><script>"video_url":"https://scontent.cdninstagram.com/v.mp4"</script>') : new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': url.endsWith('mp4') ? 'video/mp4' : 'image/jpeg' } }))
  schrijfStuk('founders_videos', (r) => r.media_status === 'ok')
  const r = await kopieerInstagramMedia(createAdminSupabaseClient() as any, 'v1', { forceer: true })
  assert.deepEqual([r.ok, bestandenWeg, rijen('founders_videos')[0].media_video_pad, rijen('founders_videos')[0].media_status], [false, [], 'founders/v1/oud.mp4', 'mislukt'])
  heel()
  assert.equal((await kopieerInstagramMedia(createAdminSupabaseClient() as any, 'v1', { forceer: true })).ok, true)
  assert.deepEqual(bestandenWeg, ['founders/v1/oud.jpg', 'founders/v1/oud.mp4'])
  assert.notEqual(rijen('founders_videos')[0].media_video_pad, 'founders/v1/oud.mp4')
})
