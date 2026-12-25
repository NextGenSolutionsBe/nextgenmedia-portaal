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
/** Deze wijziging bewaart de databank wel, maar haar antwoord komt nooit aan. */
let antwoordWeg: ((wijziging: any) => boolean) | null = null
const echt = globalThis.fetch
globalThis.fetch = (async (u: any, init: RequestInit = {}) => {
  const pad = new URL(String(u)).pathname
  if (init.method === 'PATCH' && antwoordWeg?.(JSON.parse(String(init.body)))) { await echt(u, init); throw new TypeError('fetch failed') }
  if (init.method === 'DELETE' && pad.startsWith('/storage/')) bestandenWeg.push(...JSON.parse(String(init.body)).prefixes)
  else if (init.method === 'DELETE' && wissenStuk) return new Response(JSON.stringify(STORING), { status: 500 })
  return echt(u, init)
}) as typeof fetch

/** Een kleine Framer in het geheugen: één collectie. Een slug die al bestaat, krijgt zoals daar een andere naam. */
type Item = { id: string; slug: string; fieldData: any }
/** `hapert` krijgt elke stap (verbind, lees, erbij, erbij klaar, weg, live) en geeft de fout terug die Framer dan geeft. `achter`: zoveel van de laatste items zijn nog niet te zien. */
const framer = { items: [] as Item[], volg: 0, verbindingen: 0, netjes: false, achter: 0, hapert: null as ((stap: string, wat: any) => string | false | null) | null }
const DICHT = 'Connection closed'
const verbind = async () => {
  framer.verbindingen++
  let dicht = false // valt de verbinding weg, dan gaat er niets meer door tot er een nieuwe is
  const stap = (naam: string, wat?: any) => { const f = dicht ? DICHT : framer.hapert?.(naam, wat); if (f === DICHT) dicht = true; if (f) throw new Error(f) }
  const slugVoor = (s: string) => { let slug = framer.netjes ? s.toLowerCase().replace(/ /g, '-') : s; while (framer.items.some((i) => i.slug === slug)) slug += '-2'; return slug }
  const haalWeg = (ids: string[]) => { stap('weg', ids); framer.items = framer.items.filter((i) => !ids.includes(i.id)) }
  const collectie = {
    id: 'fc', name: 'Nieuws', managedBy: 'user', slugFieldName: null,
    getFields: async () => [{ id: 'titel', name: 'Titel', type: 'string' }],
    getItems: async () => { stap('lees'); return framer.items.slice(0, framer.items.length - framer.achter).map((i) => ({ ...i, remove: async () => haalWeg([i.id]) })) },
    addItems: async (lijst: any[]) => {
      stap('erbij', lijst)
      for (const x of lijst) {
        if (x.id) Object.assign(framer.items.find((i) => i.id === x.id)!, x)
        else framer.items.push({ id: `f${++framer.volg}`, slug: slugVoor(x.slug), fieldData: x.fieldData })
      }
      stap('erbij klaar', lijst)
    },
    removeItems: async (ids: string[]) => haalWeg(ids),
  }
  stap('verbind')
  return { getCollections: async () => [collectie], publish: async () => ({ deployment: { id: 'd1' } }), deploy: async () => stap('live'), disconnect: async () => undefined }
}
;(globalThis as any).nepFramer = verbind
// lib/framer-cms.ts haalt framer-api pas op als het nodig is (import()): dat gaat langs deze haak, niet langs require.
const kanHaken = typeof (Module as any).registerHooks === 'function'
if (kanHaken) (Module as any).registerHooks({ resolve: (n: string, c: unknown, verder: any) => (n === 'framer-api' ? { url: 'data:text/javascript,export const connect = async () => globalThis.nepFramer()', format: 'module', shortCircuit: true } : verder(n, c)) })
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
const heel = () => { db.weiger = null; db.leesfout = null; wissenStuk = false; antwoordWeg = null; framer.hapert = null; framer.achter = 0 }
/** De unieke index op het Framer-nummer. */
const uniek = () => { db.weiger = (t, r) => (t === 'cms_items' && r.framer_item_id && rijen(t).some((x) => x.framer_item_id === r.framer_item_id) ? { code: '23505', message: 'duplicate key value violates unique constraint' } : null) }
const vraag = async (r: Promise<Response>) => { const a = await r; return { code: a.status, j: await a.json() as any } }
const isFout = (r: { code: number; j: any }) => { assert.ok(r.code >= 400 && r.j.error && !r.j.ok, JSON.stringify(r)); assert.doesNotMatch(r.j.error, /statement/) }
const verzoek = (methode = 'POST', body?: unknown) => new NextRequest('http://app.test/x', { method: methode, body: body === undefined ? undefined : JSON.stringify(body) })
const publiceer = () => vraag(publiceren.POST(verzoek()))
const ververs = () => vraag(verversen.POST())
const pasAan = (id: string, titel: string) => vraag(item.POST(verzoek('POST', { id, collectionId: 'c1', slug: rijen('cms_items').find((r) => r.id === id)!.slug, values: { titel } })))
const haalWeg = (id: string) => vraag(item.DELETE(new NextRequest(`http://app.test/x?id=${id}`, { method: 'DELETE' })))
/** Wat er op de website staat: slug en titel. */
const online = () => framer.items.map((i) => `${i.slug}: ${i.fieldData.titel?.value}`)
const standen = () => rijen('cms_items').map((r) => [r.id, r.status, r.framer_item_id])
const rij = (o: any = {}) => ({ id: 'r1', collection_id: 'c1', framer_item_id: null, slug: 'nieuw', status: 'new', updated_at: 't1', field_data: { titel: 'Nieuw' }, ...o })

beforeEach(() => {
  leegDb(); heel(); bestandenWeg = []; Object.assign(framer, { items: [], volg: 0, verbindingen: 0, netjes: false }); console.error = () => {}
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
  // Klikt iemand op Ververs terwijl het publiceren loopt, dan staat het nummer al bij een andere rij: het item blijft, en de klant weet het.
  heel(); framer.items = []; framer.volg = 0; db.tabellen.cms_items = [rij()]; uniek()
  framer.hapert = (stap) => { if (stap === 'erbij klaar') rijen('cms_items').push(rij({ id: 'r2', framer_item_id: 'f1', status: 'synced' })); return null }
  const r = await publiceer()
  isFout(r); assert.match(r.j.error, /"nieuw" staat misschien al op je website\. Klik eerst op Ververs/)
  assert.deepEqual([online(), standen()], [['nieuw: Nieuw'], [['r1', 'new', null], ['r2', 'synced', 'f1']]])
})

cms('publiceren: ging enkel het antwoord van de databank verloren, dan blijft het item op de website en komt het er niet dubbel bij', async () => {
  // Beide wijzigingen bewaard; enkel de tweede bewaard (de eerste weigert ze).
  for (const tweede of [false, true]) {
    db.tabellen.cms_items = [rij()]; framer.items = []; framer.volg = 0
    antwoordWeg = (w) => 'framer_item_id' in w
    if (tweede) schrijfStuk('cms_items', (r) => r.status === 'synced')
    const r = await publiceer()
    assert.deepEqual([r.j.ok, r.j.error, r.j.summary.pushed, online(), standen()], [true, undefined, 1, ['nieuw: Nieuw'], [['r1', tweede ? 'dirty' : 'synced', 'f1']]])
    heel()
    await publiceer(); await ververs()
    assert.deepEqual([online(), standen()], [['nieuw: Nieuw'], [['r1', 'synced', 'f1']]])
  }
  // Is het nakijken ook niet gelukt, dan gaat er niets van de website en zegt de app wat de klant eerst doet.
  db.tabellen.cms_items = [rij()]; framer.items = []; framer.volg = 0
  antwoordWeg = (w) => 'framer_item_id' in w; leesStuk('cms_items', 2)
  const r = await publiceer()
  isFout(r); assert.match(r.j.error, /"nieuw" staat misschien al op je website\. Klik eerst op Ververs/); assert.doesNotMatch(r.j.error, /kon niet bewaard/)
  heel(); await ververs()
  assert.deepEqual([online(), standen()], [['nieuw: Nieuw'], [['r1', 'synced', 'f1']]])
})

cms('publiceren: een slug die op de website al bestaat, raakt het andere item nooit aan', async () => {
  for (const kentApp of [true, false]) {
    framer.items = [{ id: 'eigen', slug: 'nieuws', fieldData: { titel: { type: 'string', value: 'Van iemand anders' } } }]; framer.volg = 0
    db.tabellen.cms_items = [...(kentApp ? [rij({ id: 'r0', slug: 'nieuws', framer_item_id: 'eigen', status: 'synced' })] : []), rij({ slug: 'nieuws' })]; uniek()
    for (let i = 0; i < 3; i++) assert.equal((await publiceer()).j.ok, true)
    assert.equal(rijen('cms_items').find((r) => r.id === 'r1')!.framer_item_id, 'f1')
    db.weiger = null; await pasAan('r1', 'Aangepast'); await publiceer()
    assert.deepEqual(online().map((x) => x.split(': ')[1]), ['Van iemand anders', 'Aangepast'])
  }
  // Twee nieuwe items met dezelfde slug: elk hun eigen nummer.
  framer.items = []; framer.volg = 0; db.tabellen.cms_items = [rij({ slug: 'zelfde' }), rij({ id: 'r2', slug: 'zelfde' })]; uniek()
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual([framer.items.length, standen()], [2, [['r1', 'synced', 'f1'], ['r2', 'synced', 'f2']]])
  // Zet iemand op hetzelfde moment iets in Framer zelf, dan is dat nooit het item van de klant, ook niet als het zijne geweigerd wordt.
  const collega = () => framer.items.push({ id: `c${++framer.volg}`, slug: `collega-${framer.volg}`, fieldData: { titel: { value: 'Collega' } } })
  framer.items = []; framer.volg = 0; db.tabellen.cms_items = [rij()]
  framer.hapert = (stap) => { if (stap === 'erbij') collega(); return null }
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual(standen(), [['r1', 'synced', 'f2']])
  db.tabellen.cms_items = [rij()]
  framer.hapert = (stap) => { if (stap !== 'erbij') return null; collega(); return 'Expected a valid value' }
  isFout(await publiceer())
  assert.deepEqual(standen(), [['r1', 'new', null]])
  // Is een nieuw item nog niet te zien, dan krijgt het volgende nooit zijn nummer.
  heel(); framer.items = []; framer.volg = 0; db.tabellen.cms_items = [rij({ slug: 'een' }), rij({ id: 'r2', slug: 'twee' })]; framer.achter = 1
  isFout(await publiceer())
  assert.deepEqual(standen(), [['r1', 'new', null], ['r2', 'new', null]])
})

cms('publiceren: zette een andere publicatie het item net al op de website, dan gaat het tweede er weer af', async () => {
  // Die andere is nog bezig: haar item staat er al, haar nummer komt op de rij terwijl deze het hare toevoegt.
  framer.items = [{ id: 'f1', slug: 'nieuw', fieldData: { titel: { value: 'Nieuw' } } }]; framer.volg = 1
  rijen('cms_items').push(rij()); uniek()
  framer.hapert = (stap) => { if (stap === 'erbij klaar') Object.assign(rijen('cms_items')[0], { framer_item_id: 'f1', status: 'synced', updated_at: 't2' }); return null }
  isFout(await publiceer())
  assert.deepEqual([online(), standen()], [['nieuw: Nieuw'], [['r1', 'synced', 'f1']]])
})

cms('publiceren: twee keer tegelijk geeft één item en één publicatie, en daarna kan het gewoon weer', async () => {
  rijen('cms_items').push(rij())
  // De tweede klik komt terwijl het item van de eerste onderweg is.
  let tweede: Promise<{ code: number; j: any }> | null = null
  framer.hapert = (stap) => { if (stap === 'erbij' && !tweede) tweede = publiceer(); return null }
  const eerste = await publiceer(), ander = await tweede!
  assert.deepEqual([eerste.j.ok, ander.code, ander.j.error], [true, 409, 'Er loopt al een publicatie van je website. Wacht even en probeer het dan opnieuw.'])
  assert.deepEqual([online(), standen(), rijen('clients')[0].cms_publiceert_op], [['nieuw: Nieuw'], [['r1', 'synced', 'f1']], null])
  // Een publicatie die afgebroken werd, houdt het slot hoogstens zes minuten bezet; een fout geeft het meteen vrij.
  const geleden = (min: number) => { rijen('clients')[0].cms_publiceert_op = new Date(Date.now() - min * 60_000).toISOString() }
  geleden(5); assert.equal((await publiceer()).code, 409)
  geleden(7); assert.equal((await publiceer()).j.ok, true)
  leesStuk('cms_collections'); isFout(await publiceer())
  assert.equal(rijen('clients')[0].cms_publiceert_op, null)
  // Vóór de migratie (de kolom bestaat nog niet) publiceert de app zoals vroeger.
  heel(); db.weiger = (tabel, r) => (tabel === 'clients' && 'cms_publiceert_op' in r ? { code: 'PGRST204', message: "Could not find the 'cms_publiceert_op' column of 'clients' in the schema cache" } : null)
  assert.equal((await publiceer()).j.ok, true)
})

cms('publiceren: het nummer van elk nieuw item is bewaard vóór het volgende vertrekt', async () => {
  rijen('cms_items').push(rij({ slug: 'een' }), rij({ id: 'r2', slug: 'twee' }), rij({ id: 'r3', slug: 'drie' }))
  const bijElk: unknown[] = []
  framer.hapert = (stap, wat) => { if (stap === 'erbij') bijElk.push([wat[0].slug, standen().map((s) => s[2])]); return null }
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual(bijElk, [['een', [null, null, null]], ['twee', ['f1', null, null]], ['drie', ['f1', 'f2', null]]])
})

cms('publiceren: is op het einde niet na te kijken of het nummer bewaard is, dan zegt de app nooit gewoon "gepubliceerd"', async () => {
  // De klant verwijdert het item terwijl het toegevoegd wordt, en net dan leest de databank niet.
  rijen('cms_items').push(rij())
  framer.hapert = (stap) => { if (stap === 'erbij klaar') { db.tabellen.cms_items = []; let n = 0; db.leesfout = (t) => (t === 'cms_items' && ++n === 1 ? STORING : null) } return null }
  const r = await publiceer()
  isFout(r); assert.match(r.j.error, /"nieuw" kon niet bewaard worden/)
  assert.deepEqual(online(), [])
})

cms('publiceren: verwijdert de klant een nieuw item terwijl het publiceren loopt, dan komt het niet live', async () => {
  rijen('cms_items').push(rij())
  framer.hapert = (stap) => { if (stap === 'erbij klaar') db.tabellen.cms_items = []; return null }
  assert.deepEqual([(await publiceer()).j.ok, online()], [true, []])
})

cms('publiceren: maakt Framer een andere slug, dan kent de app het item toch: later aanpassen en verwijderen gaat goed', async () => {
  framer.netjes = true
  rijen('cms_items').push(rij({ slug: 'Mijn eerste item' }), rij({ id: 'r2', slug: 'Mijn tweede item' }))
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual(standen(), [['r1', 'synced', 'f1'], ['r2', 'synced', 'f2']])
  await pasAan('r1', 'Beter'); await haalWeg('r2'); rijen('cms_items').push(rij({ id: 'r3', slug: 'Mijn derde item' }))
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual([framer.items.map((i) => [i.id, i.fieldData.titel.value]), standen()], [[['f1', 'Beter'], ['f3', 'Nieuw']], [['r1', 'synced', 'f1'], ['r3', 'synced', 'f3']]])
})

cms('publiceren: valt de verbinding weg net na het toevoegen, dan leest de app na met een nieuwe en komt niets er dubbel bij', async () => {
  const breek = (ook?: string) => { let erbij = false; framer.hapert = (stap) => { if (stap === 'erbij klaar') erbij = true; return erbij && (stap === 'lees' || stap === ook) ? (ook ? DICHT : ((framer.hapert = null), DICHT)) : null } }
  rijen('cms_items').push(rij({ slug: 'een' }), rij({ id: 'r2', slug: 'twee' }))
  breek()
  let r = await publiceer()
  // Het eerste is gekend; het tweede ging niet meer door en blijft klaarstaan. Eén keer opnieuw verbinden, daarna de website zelf.
  assert.deepEqual([online(), standen(), framer.verbindingen], [['een: Nieuw'], [['r1', 'synced', 'f1'], ['r2', 'new', null]], 3])
  isFout(r); assert.match(r.j.error, /"twee" staat misschien al op je website\. Klik eerst op Ververs/); assert.doesNotMatch(r.j.error, /"een"/)
  // Lukt het nalezen helemaal niet, dan zegt de app dat het er misschien al staat en blijft het nieuw.
  breek('verbind')
  r = await publiceer()
  isFout(r); assert.match(r.j.error, /"twee" staat misschien al op je website\. Klik eerst op Ververs/)
  assert.deepEqual([online().length, standen()[1]], [2, ['r2', 'new', null]])
  heel(); await ververs()
  assert.equal(rijen('cms_items').filter((x) => x.slug === 'twee' && x.status === 'synced').length, 1) // nu ziet de klant het staan
})

cms('publiceren: geeft Framer een fout bij een nieuw item, dan hoort de klant dat, gaat de rest door en komt het er later niet dubbel bij', async () => {
  rijen('cms_items').push(rij({ slug: 'een' }), rij({ id: 'r2', slug: 'twee' }))
  // Geweigerd: "een" komt er niet bij en blijft nieuw.
  framer.hapert = (stap, wat) => stap === 'erbij' && wat[0].slug === 'een' && 'Expected a valid value'
  let r = await publiceer()
  isFout(r); assert.match(r.j.error, /Expected a valid value — verstuurd: Titel\(string\)=Nieuw/); assert.doesNotMatch(r.j.error, /Ververs/)
  assert.deepEqual([online(), standen(), r.j.summary.pushed], [['twee: Nieuw'], [['r1', 'new', null], ['r2', 'synced', 'f1']], 1])
  // Een fout terwijl het er toch staat: de app onthoudt het nummer en werkt het de volgende keer bij.
  framer.hapert = (stap) => stap === 'erbij klaar' && 'Timeout'
  r = await publiceer()
  isFout(r); assert.deepEqual([online(), standen()[0]], [['twee: Nieuw', 'een: Nieuw'], ['r1', 'dirty', 'f2']])
  heel()
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual([online(), standen()[0]], [['twee: Nieuw', 'een: Nieuw'], ['r1', 'synced', 'f2']])
})

cms('publiceren: blijft een verwijderd item op de website staan, dan zegt de app dat en probeert ze het de volgende keer weer', async () => {
  framer.items = [{ id: 'f8', slug: 'weg', fieldData: { titel: { value: 'Weg' } } }, { id: 'f9', slug: 'blijft', fieldData: { titel: { value: 'Oud' } } }]
  rijen('cms_items').push(rij({ slug: 'weg', framer_item_id: 'f8', status: 'deleted' }), rij({ id: 'r2', slug: 'blijft', framer_item_id: 'f9', status: 'dirty' }))
  framer.hapert = (stap) => stap === 'weg' && 'Not allowed'
  const r = await publiceer()
  isFout(r); assert.match(r.j.error, /Een verwijderd item staat nog op je website/)
  assert.deepEqual([online(), standen(), r.j.summary.deleted], [['weg: Weg', 'blijft: Nieuw'], [['r1', 'deleted', 'f8'], ['r2', 'synced', 'f9']], 0])
  heel()
  assert.equal((await publiceer()).j.ok, true)
  assert.deepEqual([online(), standen()], [['blijft: Nieuw'], [['r2', 'synced', 'f9']]])
  // Ook het opruimen van een item dat de app niet kon onthouden: staat het er nog, dan niet "Publiceer opnieuw".
  rijen('cms_items').push(rij()); schrijfStuk('cms_items', (x) => 'framer_item_id' in x); framer.hapert = (stap) => stap === 'weg' && 'Not allowed'
  assert.match((await publiceer()).j.error, /"nieuw" staat misschien al op je website\. Klik eerst op Ververs/)
})

cms('publiceren: komt de nieuwe versie van de website niet live, dan leest de klant een waarschuwing', async () => {
  rijen('cms_items').push(rij())
  framer.hapert = (stap) => stap === 'live' && 'Deploy failed'
  const r = await publiceer()
  assert.deepEqual([r.code, r.j.ok, r.j.published], [200, true, false])
  assert.match(r.j.publishWarning, /mogelijk niet voltooid: Deploy failed/)
  heel(); assert.deepEqual([(await publiceer()).j.publishWarning, rijen('cms_items')[0].status], [null, 'synced'])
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
