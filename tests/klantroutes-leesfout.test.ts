// Wat een klant, prospect of medewerker instuurt, verdwijnt nooit stil, en een rol die even niet te lezen is geeft nooit meer
// rechten. Uitvoeren: npx tsx --test tests/klantroutes-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { nepDatabank } from './hulp-nepdatabank'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

let bank: any, framer: string[] = [], rechten: any = null
const M = Module as any, vorige = M._load
const nep = (o: any) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : async () => undefined) })
const poort = { requirePortalPermission: async () => ({ ok: true, session: { clientId: 'k1', userId: 'u', isOwner: true, name: 'Klant', email: null } }), sessionCan: () => true, logPortalAction: async () => undefined }
const NEP: Record<string, any> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank, isActiveStaff: async () => true, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'team', email: ['team', 'agency.test'].join('@') } } }) }, from: (t: string) => bank.from(t) }) },
  '@/lib/portal-auth': poort,
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ werking: {} }) },
  '@/lib/clickup': nep({ clickupConfigured: () => false }),
  '@/lib/team/nakijken-server': nep({}),
  '@/lib/content/agenda-sync-server': nep({ naContentWijziging: () => undefined }),
  '@/lib/content/metricool-plannen-server': nep({}),
  '@/lib/framer-cms': { framerConfigured: () => true, framerApiKey: () => 'x', pushItems: async (_p: any, _a: any, _c: any, _f: any, items: any[]) => { framer.push(`push ${items.length}`); return { newIds: {}, nietLeeg: {} } }, removeItems: async () => { framer.push('remove') }, publishSite: async () => { framer.push('publish') } },
}
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'react') return { ...(vorige.call(this, req, parent, isMain) as object), cache: (f: any) => f }
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  // Deze nagebootste databank kent geen ilike: wie al klant is, zoekt een andere test na.
  if (/leads\/bestaand$/.test(req)) return { ...(vorige.call(this, req, parent, isMain) as object), klantVoorLead: async () => null }
  return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain)
}
process.env.WEBSITE_LEAD_TOKEN = 'proef'
const { NextRequest } = require('next/server') as typeof import('next/server')
const { POST: website } = require('../app/api/leads/website/route') as typeof import('../app/api/leads/website/route')
const { bericht } = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
const { POST: publiceer } = require('../app/api/portal/cms/publish/route') as typeof import('../app/api/portal/cms/publish/route')
const beheer = require('../lib/content/kalender-beheer-server') as typeof import('../lib/content/kalender-beheer-server')
const { kalenderRechten } = require('../lib/content/kalender-rol') as typeof import('../lib/content/kalender-rol')
NEP['@/lib/content/kalender-beheer-server'] = { ...beheer, kalenderPoort: async () => ({ session: { clientId: 'k1', userId: 'u' }, admin: bank, door: 'Klant', rechten }) }
const team = require('../app/api/admin/social-content/route') as typeof import('../app/api/admin/social-content/route')
const klant = require('../app/api/portal/social-content/item/route') as typeof import('../app/api/portal/social-content/item/route')
const { itemVerschil } = require('../lib/content/item-verschil') as typeof import('../lib/content/item-verschil')

const STORING = 'canceling statement due to statement timeout'
const zet = (tabellen: any, fout?: (t: string, s: string) => string | undefined) => { bank = nepDatabank(tabellen); if (fout) bank.fout = fout }
beforeEach(() => { framer = []; console.warn = () => {}; console.error = () => {} })

test('websiteaanvraag: niet bewaard is een fout voor de website, nooit "ok"', async () => {
  const LEAD = { site: 'media', bedrijf: 'Bakkerij Voorbeeld', naam: 'An', email: ['an', 'bakkerij.test'].join('@'), bericht: 'Wij willen 4 reels per maand.' }
  const stuur = () => website(new NextRequest('http://app.test/api/leads/website', { method: 'POST', headers: { 'x-lead-token': 'proef', 'content-type': 'application/json' }, body: JSON.stringify(LEAD) }))
  for (const kaarten of [[{ id: 'kaart-1', status: 'open', klant_vrij: 'Bakkerij Voorbeeld', omschrijving: null, client_id: null, created_at: '2026-12-20' }], []]) {
    let keer = 0
    zet({ opdrachten: structuredClone(kaarten), opdracht_notities: [], clients: [] }, (t, s) => (t === 'opdracht_notities' && s === 'insert' && keer++ === 0 ? STORING : undefined))
    const r = await stuur()
    assert.equal(r.status, 500); assert.match((await r.json()).error, /kon niet bewaard worden/)
    // Opnieuw versturen komt op dezelfde kaart, met het bericht erbij.
    const j = await (await stuur()).json()
    assert.deepEqual([j.ok, j.bestaand, bank.tabellen.opdrachten.length], [true, true, 1])
    assert.match(bank.tabellen.opdracht_notities[0].tekst, /4 reels/)
  }
})

test('werkopdracht: een bericht dat niet bewaard werd, geeft een fout en geen melding', async () => {
  const start = { werkopdrachten: [{ id: 'w1', titel: 'Montage', status: 'bezig', versie: 1 }], werkopdracht_mensen: [], werkopdracht_events: [], team_meldingen: [] }
  zet(start, (t, s) => (t === 'werkopdracht_events' && s === 'insert' ? STORING : undefined))
  await assert.rejects(bericht(bank, 'w1', 'Enkel het blauwe logo.', { soort: 'team', naam: 'Team', userId: 'u' } as never), /kon niet bewaard worden/)
  assert.equal(bank.tabellen.team_meldingen.length, 0)
  bank.fout = undefined
  await bericht(bank, 'w1', 'Enkel het blauwe logo.', { soort: 'team', naam: 'Team', userId: 'u' } as never)
  assert.equal(bank.tabellen.werkopdracht_events.length, 1)
})

test('website publiceren: niet te lezen is niet "niets veranderd"', async () => {
  const start = () => ({
    clients: [{ id: 'k1', cms_enabled: true, framer_project_url: 'https://framer.test/x', framer_api_key: 'x' }],
    cms_collections: [{ id: 'c1', client_id: 'k1', client_editable: true, framer_collection_id: 'fc', fields: [] }],
    cms_items: [{ id: 'i1', collection_id: 'c1', framer_item_id: 'f1', slug: 'a', field_data: { titel: 'Nieuw' }, status: 'dirty', updated_at: 't1' }],
  })
  const stuur = () => publiceer(new NextRequest('http://app.test/api/portal/cms/publish', { method: 'POST' }))
  for (const tabel of ['cms_items', 'cms_collections']) {
    zet(start(), (t, s) => (t === tabel && s === 'select' ? STORING : undefined))
    const r = await stuur(), j = await r.json()
    assert.ok(r.status >= 400 && j.error && !j.ok, `${tabel}: ${r.status} ${JSON.stringify(j)}`)
    assert.equal(bank.tabellen.cms_items[0].status, 'dirty')
  }
  zet(start())
  assert.equal((await stuur()).status, 200); assert.deepEqual(framer.slice(-2), ['push 1', 'publish'])
})

test('contentkalender: een rol of dienst die even niet te lezen is, geeft een fout en nooit de standaardrechten', async () => {
  const start = (rol: string) => ({ clients: [{ id: 'k1', kalender_rol: rol }], client_services: [{ client_id: 'k1', service_slug: 'social-media', active: true }] })
  zet(start('geen')); assert.equal((await beheer.kalenderPoort()).fout?.status, 403)
  for (const tabel of ['clients', 'client_services']) {
    zet(start('geen'), (t, s) => (t === tabel && s === 'select' ? STORING : undefined))
    await assert.rejects(beheer.kalenderPoort(), /timeout/, tabel)
  }
  // Vóór de migratie bestaat de kolom niet: Standaard, zoals altijd.
  zet(start('geen'), (t, s) => (t === 'clients' && s === 'select' ? 'column clients.kalender_rol does not exist' : undefined))
  assert.equal(((await beheer.kalenderPoort()) as { rechten?: { rol?: string } }).rechten?.rol, 'standaard')
})

const ID = '11111111-1111-4111-8111-111111111111'
const POST = { id: ID, client_id: 'k1', planned_date: '2027-01-12', planned_time: '18:00:00', platform: 'instagram', platforms: ['instagram', 'facebook'], content_type: 'post', title: 'Open bedrijfsdag', caption: 'Oude tekst', script: null, media_notes: null, status: 'draft' }
/** Zoals het paneel: enkel wat veranderde tegenover het item zoals het geopend werd. */
const bewaar = async (route: { PATCH: (r: never) => Promise<Response> }, wijziging: Record<string, unknown>) => {
  const form = { title: POST.title, platforms: ['meta'], content_type: 'post', planned_date: POST.planned_date, planned_time: '18:00', caption: POST.caption, script: null, media_notes: null, ...wijziging }
  const { patch, gezien } = itemVerschil(POST, form)
  const r = await route.PATCH(new NextRequest('http://app.test/api', { method: 'PATCH', body: JSON.stringify({ id: ID, ...patch, gezien }), headers: { 'content-type': 'application/json' } }) as never)
  return [r.status, (await r.json()).error ?? 'ok']
}
test('contentkalender: klant en team passen tegelijk iets aan, niemand zet de ander terug', async () => {
  rechten = kalenderRechten('beheren', null, { isOwner: true, perms: {} } as never)
  const post = () => bank.tabellen.social_content_items[0]
  for (const [een, twee] of [[klant, team], [team, klant]] as const) {
    zet({ social_content_items: [{ ...POST }], content_activiteit: [], social_content_interne_notities: [] })
    assert.deepEqual(await bewaar(een, { caption: 'Nieuwe tekst', planned_date: '2027-01-14' }), [200, 'ok'])
    assert.deepEqual(await bewaar(twee, { planned_time: '19:30' }), [200, 'ok'])
    assert.deepEqual([post().caption, post().planned_date, post().planned_time, post().platforms], ['Nieuwe tekst', '2027-01-14', '19:30', POST.platforms])
    // Hetzelfde veld: weigeren in plaats van overschrijven. Dezelfde tekst als wat er nu staat mag wel.
    const [st, fout] = await bewaar(twee, { caption: 'Nog een andere tekst' })
    assert.equal(st, 409); assert.match(String(fout), /intussen ook aan/)
    assert.equal(post().caption, 'Nieuwe tekst')
    assert.deepEqual(await bewaar(twee, { caption: 'Nieuwe tekst' }), [200, 'ok'])
  }
})

test('contentkalender: keurt het team net goed terwijl de klant bewaart, dan verandert de post niet meer', async () => {
  rechten = { ...kalenderRechten('beheren', null, { isOwner: true, perms: {} } as never), bewerkbaar: ['draft'] }
  zet({ social_content_items: [{ ...POST }], content_activiteit: [] })
  const van = bank.from.bind(bank)
  bank.from = (t: string) => { const q = van(t); if (t === 'social_content_items') { const u = q.update.bind(q); q.update = (v: unknown) => { bank.tabellen.social_content_items[0].status = 'approved'; return u(v) } } return q }
  assert.equal((await bewaar(klant, { caption: 'Te laat' }))[0], 409)
  assert.equal(bank.tabellen.social_content_items[0].caption, 'Oude tekst')
})

test('websiteaanvraag: dezelfde aanvraag twee keer tegelijk geeft één kaart met één bericht', async () => {
  zet({ opdrachten: [], opdracht_notities: [], clients: [] })
  const from = bank.from.bind(bank)
  bank.from = (t: string) => {
    const q = from(t), { insert } = q
    if (t === 'opdrachten') q.insert = (r: any) => (bank.tabellen.opdrachten.some((x: any) => x.id === r.id) ? { select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }) }) } : insert(r))
    return q
  }
  const stuur = (bericht: string) => website(new NextRequest('http://app.test/api/leads/website', { method: 'POST', headers: { 'x-lead-token': 'proef', 'content-type': 'application/json' }, body: JSON.stringify({ site: 'media', bedrijf: 'Slagerij Voorbeeld', naam: 'Jo', email: ['jo', 'slagerij.test'].join('@'), bericht }) }))
  const uit = await Promise.all([stuur('Nieuwe website'), stuur('Nieuwe website')])
  assert.deepEqual(uit.map((r) => r.status), [200, 200])
  assert.deepEqual([bank.tabellen.opdrachten.length, bank.tabellen.opdracht_notities.length], [1, 1])
})
