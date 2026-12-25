/**
 * Een venster dat al open stond terwijl een collega of de klant hetzelfde aanpaste. Bewaren stuurt enkel wat je zelf
 * veranderde, en een lijst (labels, vragen, taken, mensen) voegt de server samen: wat de ander deed, blijft staan.
 * Uitvoeren: npx tsx --test tests/oud-venster-inhoud.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import * as React from 'react'
import { NextRequest } from 'next/server'
import { samenIds, samenLijst, samenObject } from '../lib/samen-wijzigen'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const [IK, COLLEGA, DERDE, KLANT, FORM, LINK, MEETING] = [1, 2, 3, 20, 30, 31, 40].map(U), h = React.createElement as any
const ik = { id: IK, email: adres('ik'), naam: 'Ik', isAdmin: true, persoonId: IK }
const leeg = () => null, niets = () => {}
let db: ReturnType<typeof nepDatabank>
/** Wat er naar de website van de klant en naar Google ging. */
const website: string[] = [], google: string[] = [], datums: unknown[] = []
let siteStuk = false

;(React as any).cache = (f: unknown) => f // bestaat enkel in de serverversie van React
const luister = { addEventListener: niets, removeEventListener: niets }
Object.assign(globalThis, {
  localStorage: { getItem: leeg, setItem: niets }, document: { ...luister, body: { style: {} } },
  window: { ...luister, matchMedia: () => ({ matches: false, ...luister }), location: { origin: 'https://app.test', href: 'https://app.test/x' }, history: { replaceState: niets } },
})
const meeting = () => ({ ...db.tabellen.klant_meetings[0] })
Object.assign(nep, {
  'server-only': {}, 'next/dynamic': { __esModule: true, default: () => leeg }, '@vercel/functions': { waitUntil: niets },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => ik, requireAdmin: async () => ik, getSessionUser: async () => ik },
  '@/lib/instellingen/laden': { magIk: async () => ik, leesInstellingen: async () => ({}) }, '@/lib/actor-namen': { leesActorNamen: async () => new Map() },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) }, '@/lib/merk-mail-server': { laadMerkGegevens: async () => {} },
  '@/lib/portal-auth': { requirePortalPermission: async () => ({ ok: true, session: { userId: U(4), email: adres('klant'), clientId: KLANT } }), logPortalAction: async () => {} },
  '@/lib/framer': { publishBlogToFramer: async (_: unknown, b: Rij) => { if (siteStuk) return { ok: false, error: 'Framer antwoordt niet.' }; website.push(b.content); datums.push(b.gepubliceerd_op ?? null); return { ok: true } }, markFramerSync: async () => {}, validateFramerConfig: () => ({ ok: false }) },
  '@/lib/blog-generate': {}, '@/lib/blog-image': {}, '@/lib/blog-automation': { getCronState: async () => ({ ok: true }) }, '@/lib/website-analyze': {}, '@/lib/contentplanning/kwartaal-server': {}, '@/lib/agenda/server': { kijkerVan: async () => ik },
  '@/lib/formulieren/server': { formulierGuard: async () => ({ ok: true, actor: { userId: IK, email: null } }), migratieAntwoord: leeg, isUuid: (v: unknown) => /^[0-9a-f-]{36}$/.test(String(v)) },
  '@/lib/meetings/server': {
    leesMeeting: async () => meeting(), bewaarMeeting: async (_: unknown, _id: string, deel: Rij) => { Object.assign(db.tabellen.klant_meetings[0], deel); return meeting() },
    stapGoogle: async (_: unknown, m: Rij, o: { verplaatstVan?: unknown }) => { google.push(o.verplaatstVan ? 'verplaatst' : 'gewijzigd'); return m },
    meldWijzigingKlantboeking: async (_: unknown, m: Rij) => m, stapClickup: async (_: unknown, m: Rij) => m, planHerinnering: async () => {}, laatsteHerinnering: async () => null,
  },
  '@/lib/meetings/rechten': { plannerRechten: async () => ({ persoon: ik }), magMeeting: () => true }, '@/lib/meetings/kalender-server': {}, '@/lib/meetings/klantboeking-server': {},
  '@/lib/sales/google-calendar': {}, '@/lib/sales/service': { getOrCreateSalesOrg: async () => ({ id: U(9) }) }, '@/lib/sales/afscherming-server': { vasteVerkoop: async () => ({ vast: null }) },
  '@/lib/agenda/pipeline-server': {}, '@/lib/bellijsten/server': {}, '@/lib/bedrijven/afscherming-server': { magMeetingZien: async () => true, magKlantZien: async () => true },
  '@/components/admin/mail-composer': { MailComposer: leeg, MailDialog: leeg }, '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: (p: Rij) => h('button', { onClick: p.onClick }, p.label) }, '@/components/admin/sparrapport': { SparrapportVenster: leeg },
})
// De databank uit de hulp heeft eigen vervangers: die van hierboven gaan voor.
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : vorige.call(this, req, ...rest) }

const { ContentCalendar } = require('../components/calendar/content-calendar') as typeof import('../components/calendar/content-calendar')
const { leesKalenderStijl, stijlActie } = require('../lib/content/kalender-stijl-server') as typeof import('../lib/content/kalender-stijl-server')
const blogsTeam = require('../app/api/admin/blogs/route') as typeof import('../app/api/admin/blogs/route')
const blogsKlant = require('../app/api/portal/blogs/route') as typeof import('../app/api/portal/blogs/route')
const { BlogCalendar } = require('../app/admin/blog-calendar/blog-calendar') as typeof import('../app/admin/blog-calendar/blog-calendar')
const { PortalBlogs } = require('../app/portal/blogs/portal-blogs') as typeof import('../app/portal/blogs/portal-blogs')
const blogprojecten = require('../app/api/admin/blog-accounts/route') as typeof import('../app/api/admin/blog-accounts/route')
const { BlogAccountsManager } = require('../app/admin/blogaccounts/blog-accounts-manager') as typeof import('../app/admin/blogaccounts/blog-accounts-manager')
const { vandaagBE } = require('../app/admin/contentplanning/types') as typeof import('../app/admin/contentplanning/types')
const planning = require('../app/api/admin/contentplanning/route') as typeof import('../app/api/admin/contentplanning/route')
const { KlantFiche, InstellingenPaneel } = require('../app/admin/contentplanning/panelen') as typeof import('../app/admin/contentplanning/panelen')
const socialKlant = require('../app/api/admin/social-content/klant/route') as typeof import('../app/api/admin/social-content/klant/route')
const { MediaKlantKaart } = require('../components/admin/media-klant-kaart') as typeof import('../components/admin/media-klant-kaart')
const maandplanning = require('../app/api/admin/month-planning/route') as typeof import('../app/api/admin/month-planning/route')
const { MaandplanningCalendar } = require('../app/admin/maandplanning/maandplanning-calendar') as typeof import('../app/admin/maandplanning/maandplanning-calendar')
const { leesCp } = require('../lib/contentplanning/model') as typeof import('../lib/contentplanning/model')
const formulier = require('../app/api/admin/formulieren/[id]/route') as typeof import('../app/api/admin/formulieren/[id]/route')
const formulierLinks = require('../app/api/admin/formulieren/[id]/links/route') as typeof import('../app/api/admin/formulieren/[id]/links/route')
const { FormulierEditor } = require('../app/admin/formulieren/[id]/formulier-editor') as typeof import('../app/admin/formulieren/[id]/formulier-editor')
const { DelenTab } = require('../app/admin/formulieren/[id]/delen-tab') as typeof import('../app/admin/formulieren/[id]/delen-tab')
const { TemplatesManager } = require('../app/admin/email/templates-manager') as typeof import('../app/admin/email/templates-manager')
const meetingen = require('../app/api/admin/meetings/[id]/route') as typeof import('../app/api/admin/meetings/[id]/route')
const { PlanVenster } = require('../app/admin/meetings/meetings-client') as typeof import('../app/admin/meetings/meetings-client')
const werkuren = require('../app/api/admin/sales/availability/route') as typeof import('../app/api/admin/sales/availability/route')
const { AvailabilityPanel } = require('../app/admin/sales/appointments/availability-panel') as typeof import('../app/admin/sales/appointments/availability-panel')
const team = require('../app/api/admin/agenda/team/route') as typeof import('../app/api/admin/agenda/team/route')
const { BeschikbaarheidTab } = require('../app/admin/agenda/team-instellingen') as typeof import('../app/admin/agenda/team-instellingen')
const { ReeksFormulier } = require('../app/admin/agenda/reeks') as typeof import('../app/admin/agenda/reeks')
const { ShootVenster } = require('../app/admin/agenda/shoot-venster') as typeof import('../app/admin/agenda/shoot-venster')
const { zetShootTeam } = require('../lib/shoots/server') as typeof import('../lib/shoots/server')
const templates = require('../app/api/admin/email/templates/route') as typeof import('../app/api/admin/email/templates/route')

/** De echte route achter een adres: zonder gegevens lezen, anders bewaren. */
const ROUTES: Record<string, { lees?: any; bewaar: any; id?: string }> = {
  '/api/admin/blogs': { bewaar: blogsTeam.PATCH }, '/api/portal/blogs': { bewaar: blogsKlant.PATCH }, '/api/admin/blog-accounts': { lees: blogprojecten.GET, bewaar: blogprojecten.PATCH }, '/api/admin/contentplanning': { bewaar: planning.POST },
  [`/api/admin/formulieren/${FORM}`]: { lees: formulier.GET, bewaar: formulier.PATCH, id: FORM }, [`/api/admin/formulieren/${FORM}/links`]: { bewaar: formulierLinks.PATCH, id: FORM },
  [`/api/admin/meetings/${MEETING}`]: { bewaar: meetingen.PATCH, id: MEETING }, '/api/admin/agenda/team': { lees: team.GET, bewaar: team.POST },
  '/api/admin/sales/availability': { lees: werkuren.GET, bewaar: werkuren.POST }, '/api/admin/social-content/klant': { lees: socialKlant.GET, bewaar: socialKlant.POST }, '/api/admin/month-planning': { lees: maandplanning.GET, bewaar: maandplanning.PUT },
  '/api/admin/email/templates': { lees: templates.GET, bewaar: async (r: NextRequest) => ((await r.clone().json()).id ? templates.PATCH(r) : templates.POST(r)) },
  '/api/admin/agenda': { bewaar: async (r: NextRequest) => { const b = await r.json(); return Response.json(await zetShootTeam(db as never, b.id, b.toegewezen, 'Ik', b.gezien)) } },
}
async function stuur(url: string, body?: unknown) {
  const route = ROUTES[url.split('?')[0]], doe = body ? route?.bewaar : route?.lees, id = { id: route?.id }
  if (!doe) return {}
  const r: Response = await doe(new NextRequest(`https://app.test${url}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}), { params: Object.assign(Promise.resolve(id), id) })
  const j = await r.json()
  return r.ok ? j : new Error(j.error)
}
beforeEach(() => { meldingen.length = vragen.length = website.length = google.length = datums.length = 0; siteStuk = false; server.antwoord = ({ url, body }) => stuur(url, body) })

test('samenvoegen: enkel wat jij toevoegde, aanpaste of weghaalde komt bovenop wat er nu staat', () => {
  assert.deepEqual(samenIds(['a', 'c'], ['a', 'b'], ['b', 'd']), ['c', 'd'])
  assert.deepEqual(samenObject<unknown>({ a: 1, b: 9, c: 3 }, { a: 1, b: 2, d: 4 }, { a: 5, b: 2 }), { a: 5, b: 9, c: 3 })
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id, t: id })), sleutel = (r: { id: string }) => r.id
  // Jij past b aan en haalt a weg, een collega voegde intussen c toe.
  assert.deepEqual(samenLijst([a, b, c], [a, b], [{ ...b, t: 'nieuw' }], sleutel), [{ id: 'b', t: 'nieuw' }, c])
  // Een collega paste a aan en haalde b en c weg; jij werkte net aan c, dus die blijft.
  assert.deepEqual(samenLijst([{ ...a, t: 'collega' }], [a, b, c], [a, b, { ...c, t: 'ik' }], sleutel), [{ id: 'a', t: 'collega' }, { id: 'c', t: 'ik' }])
})

test('contentkalender: team en klant zetten tegelijk een label, een eigen naam en een kleur', async () => {
  const label = (id: string, naam: string, kleur: string) => ({ id, client_id: KLANT, naam, kleur })
  db = nepDatabank({ content_labels: [label(U(7), 'Actie', '#ff0000'), label(U(8), 'Verlof', '#0000ff')], content_kalender_stijl: [], social_content_items: [{ id: U(5), client_id: KLANT, title: 'Post A', planned_date: '2027-01-11', content_type: 'post', status: 'draft', platforms: ['instagram'], labels: [] }] })
  const stijl = await leesKalenderStijl(db as never, KLANT), post = db.tabellen.social_content_items[0]
  const kalender = () => open(h(ContentCalendar, { items: [{ ...post }], mode: 'admin', actions: {}, focus: { id: U(5), n: 1 }, stijlBeheer: { stijl, magBeheren: true, actie: (b: Rij) => stijlActie(db as never, KLANT, b, 'Ik') } }))
  const [wij, klant] = [await kalender(), await kalender()]
  await wij.klik('Actie'); await klant.klik('Verlof')
  assert.deepEqual(post.labels, [U(7), U(8)])
  await wij.klik('Actie')
  assert.deepEqual(post.labels, [U(8)])
  for (const [wie, veld, naam] of [[wij, 'Naam voor Post', 'Bericht'], [klant, 'Naam voor Reel', 'Filmpje']] as const) {
    await wie.klik('Labels en kleuren'); await wie.klik('Types'); await wie.typ(veld, naam)
  }
  for (const kleuren of [{ draft: '#111111' }, { approved: '#222222' }]) await stijlActie(db as never, KLANT, { actie: 'kleuren', kleuren, gezien: stijl.faseKleuren }, 'Ik')
  const nu = await leesKalenderStijl(db as never, KLANT)
  assert.deepEqual([nu.typeNamen, nu.faseKleuren], [{ post: 'Bericht', reel: 'Filmpje' }, { draft: '#111111', approved: '#222222' }])
})

test('blog: het team en de klant passen tegelijk iets anders aan', async () => {
  db = nepDatabank({
    blogs: [{ id: U(5), client_id: KLANT, account_id: U(6), titel: 'Blog A', slug: 'blog-a', content: 'Eerste tekst', meta_title: 'Meta', meta_description: null, thumbnail_url: null, tags: ['SEO'], status: 'gepubliceerd', sync_status: 'synced' }],
    blog_accounts: [{ id: U(6), client_id: KLANT }], blog_versions: [],
  })
  const blog = db.tabellen.blogs[0]
  const wij = await open(h(BlogCalendar, { events: [{ date: vandaagBE(), kind: 'published', blogId: U(5), titel: 'Blog A' }], blogs: [{ ...blog }], accounts: [], initialAccount: '' }))
  await wij.klik('Blog A')
  const klant = await open(h(PortalBlogs, { initialBlogs: [{ ...blog }] }))
  await klant.klik('Bewerken')
  await wij.typ('Meta titel', 'Betere titel'); await wij.klik('Opslaan')
  await klant.typ('Inhoud', 'Tekst van de klant'); await klant.klik('Opslaan')
  assert.deepEqual([blog.meta_title, blog.content, website, meldingen], ['Betere titel', 'Tekst van de klant', ['Eerste tekst', 'Tekst van de klant'], ['Gepubliceerd op de website.', 'Opgeslagen en op je website bijgewerkt.']])
  // Opslaan zonder iets te veranderen: geen fout, geen nieuwe versie, en de website krijgt de blog gewoon nog eens.
  await wij.klik('Blog A'); await wij.klik('Opslaan')
  await klant.klik('Bewerken'); await klant.klik('Opslaan')
  assert.deepEqual([blog.meta_title, blog.content, db.tabellen.blog_versions.length, website.length], ['Betere titel', 'Tekst van de klant', 2, 3])
  assert.ok(!meldingen.some((m) => m.startsWith('fout')), meldingen.join())
})

test('blog: publiceren neemt mee wat je net typte, en een blog die live staat gaat bij Opslaan naar de website', async () => {
  const rij = { id: U(5), client_id: KLANT, account_id: U(6), titel: 'Blog A', slug: 'blog-a', content: 'Eerste tekst', meta_title: null, meta_description: null, thumbnail_url: null, tags: ['SEO'], status: 'klaar_voor_review', sync_status: null, gepubliceerd_op: null }
  db = nepDatabank({ blogs: [rij], blog_accounts: [{ id: U(6), client_id: KLANT }], blog_versions: [] })
  const blog = db.tabellen.blogs[0]
  const venster = async () => { const s = await open(h(BlogCalendar, { events: [{ date: vandaagBE(), kind: 'published', blogId: U(5), titel: 'Blog A' }], blogs: [{ ...blog }], accounts: [], initialAccount: '' })); await s.klik('Blog A'); return s }

  const nieuw = await venster()
  await nieuw.typ('Inhoud', 'Net getypt'); await nieuw.klik('Direct publiceren')
  assert.deepEqual([blog.content, blog.status, website, datums], ['Net getypt', 'gepubliceerd', ['Net getypt'], [null]])

  // Live: een verbetering staat meteen op de website, met de datum van toen. Enkel een andere tag niet.
  blog.gepubliceerd_op = '2026-10-05T08:00:00+00:00'
  const live = await venster()
  await live.typ('Inhoud', 'Tikfout weg'); await live.klik('Opslaan')
  assert.deepEqual([website.at(-1), datums.at(-1), blog.gepubliceerd_op, blog.sync_status], ['Tikfout weg', '2026-10-05T08:00:00+00:00', '2026-10-05T08:00:00+00:00', 'synced'])
  const tag = await venster()
  await tag.typ('Tags', 'SEO, Branding'); await tag.klik('Opslaan')
  assert.deepEqual([blog.tags, website.length], [['SEO', 'Branding'], 2])

  // Lukt de website niet, dan staat de blog nog altijd live, en stuurt Opslaan ze de volgende keer weer.
  siteStuk = true
  const stuk = await venster()
  await stuk.typ('Inhoud', 'Derde versie'); await stuk.klik('Opslaan')
  assert.deepEqual([blog.content, blog.status, blog.sync_status, blog.foutmelding], ['Derde versie', 'gepubliceerd', 'failed', 'Framer antwoordt niet.'])
  siteStuk = false
  const weer = await venster()
  await weer.klik('Opslaan')
  assert.deepEqual([website.at(-1), blog.sync_status, blog.foutmelding], ['Derde versie', 'synced', null])
})

test('blogproject: de briefing van een collega blijft, en enkel een andere briefing of website laat de site opnieuw lezen', async () => {
  db = nepDatabank({ blogs: [], clients: [], blog_accounts: [{ id: U(6), name: 'Project A', website_url: 'https://oud.test', briefing: 'Briefing', knowledge: { doelgroep: 'Kmo' }, website_analyzed_at: '2026-12-01', active: true }] })
  const rij = db.tabellen.blog_accounts[0], scherm = await open(h(BlogAccountsManager))
  const pasAan = async (veld: string, waarde: string) => { await scherm.typ(veld, waarde); await scherm.klik('Opslaan') }
  const potlood = async () => { scherm.velden().filter((v) => v.type === 'button')[2].props.onClick(); await scherm.rust() }
  await potlood()
  rij.briefing = 'Briefing van een collega'; rij.knowledge = { ...rij.knowledge, tone_of_voice: 'Warm' }
  await pasAan('Doelgroep', 'Scholen')
  assert.deepEqual([rij.briefing, rij.knowledge.doelgroep, rij.knowledge.tone_of_voice, rij.website_analyzed_at], ['Briefing van een collega', 'Scholen', 'Warm', '2026-12-01'])
  await potlood(); await pasAan('Website', 'https://nieuw.test')
  assert.deepEqual([rij.website_url, rij.website_analyzed_at], ['https://nieuw.test', null])
})

test('Planning Media: fiche, extra taken en instellingen van een klant door twee mensen tegelijk', async () => {
  db = nepDatabank({
    app_settings: [{ key: 'contentplanning', value: leesCp({}) }],
    cp_klanten: [{ client_id: KLANT, actief: true, ritme: 'maandelijks', activiteiten: {}, extra_taken: [{ key: 'kt1', titel: 'Meeting vastleggen', reeks: 1 }], goedkeuring_werkdagen: 5, materiaal: null }],
  })
  const rij = db.tabellen.cp_klanten[0], inst = () => leesCp(db.tabellen.app_settings[0].value)
  const data = () => structuredClone({ instellingen: inst(), batches: [], klanten: [{ id: KLANT, company_name: 'Klant A', batch_id: null }], cpKlanten: [rij], cycli: [], taken: [], notities: [], mensen: [], kan: { aanpassen: true, beheren: true }, ik: 'Ik' })
  const doe = async (actie: string, body: object = {}) => { const r = await stuur('/api/admin/contentplanning', { actie, ...body }); assert.ok(!(r instanceof Error), String(r)); return r }
  const fiche = () => open(h(KlantFiche, { clientId: KLANT, maand: '2027-01', data: data(), doe, vandaag: '2027-01-04', onSluit: niets, onTaak: niets }))
  const [wij, collega] = [await fiche(), await fiche()]
  await collega.typ('Materiaal', 'Drive, map januari'); await collega.klik('Bewaren')
  await wij.typ('Goedkeuringstermijn', '4'); await wij.klik('Bewaren')
  assert.deepEqual([rij.materiaal, rij.goedkeuring_werkdagen], ['Drive, map januari', 4])
  // De fiche blijft open na het bewaren: terug naar wat er eerst stond, gaat ook mee.
  await wij.typ('Goedkeuringstermijn', '5'); await wij.klik('Bewaren')
  assert.equal(rij.goedkeuring_werkdagen, 5)
  // De extra taken en de instellingen zijn elk één lijst of geheel: wat een collega erbij zette, blijft.
  rij.extra_taken = [...rij.extra_taken, { key: 'kt2', titel: 'Van een collega', reeks: 2 }]
  await wij.typ('Taak', 'Meeting eind januari'); await wij.klik('Bewaren')
  assert.deepEqual(rij.extra_taken.map((t: Rij) => t.titel), ['Meeting eind januari', 'Van een collega'])
  const paneel = await open(h(InstellingenPaneel, { data: data(), doe, onSluit: niets })), nu = inst()
  db.tabellen.app_settings[0].value = { ...nu, vaste_naam: 'Nieuwe naam', onderdelen: [...nu.onderdelen, { key: 'eigen_1', label: 'Podcast', reeks: null, standaard: 'elke_cyclus', actief: true }] }
  await paneel.klik('Termijnen')
  await paneel.typ('Termijn voor aanpassingen', '4'); await paneel.klik('Bewaren')
  assert.deepEqual([inst().aanpassing_werkdagen, inst().vaste_naam, inst().onderdelen.at(-1)?.label, inst().onderdelen.length], [4, 'Nieuwe naam', 'Podcast', nu.onderdelen.length + 1])
})

test('Maandplanning: een fase die een collega op dezelfde dag zette of weghaalde, blijft zo', async () => {
  const dag = vandaagBE(), cel = () => scherm.velden().find((v) => v.props.draggable && v.tekst.startsWith(String(Number(dag.slice(8)))) && v.props.onClick)!
  db = nepDatabank({ month_planning_overrides: [{ plan_date: dag, categories: ['intakes', 'edit'] }] })
  const scherm = await open(h(MaandplanningCalendar)), rij = db.tabellen.month_planning_overrides[0]
  const pasAan = async (...fases: string[]) => { cel().props.onClick(); await scherm.rust(); for (const f of fases) await scherm.klik(f); await scherm.klik('Opslaan') }
  rij.categories = ['edit', 'shoots']
  await pasAan('Statistieken')
  assert.deepEqual([rij.categories, cel().tekst.replace(/^\d+/, '')], [['edit', 'shoots', 'stats'], 'EditShootStats'])
  await pasAan('Contentshoots')
  assert.deepEqual(rij.categories, ['edit', 'stats'])
})

test('Social media op de klantfiche: een ander pakket laat de start uit het contract en Community management staan', async () => {
  db = nepDatabank({ app_settings: [], content_goedkeuring_deadlines: [], client_services: [{ client_id: KLANT, service_slug: 'social-media', active: true }], clients: [{ id: KLANT, media_pakket: 'klein', media_opties: [], media_start: null, media_start_bron: null }] })
  const klant = db.tabellen.clients[0], kaart = await open(h(MediaKlantKaart, { clientId: KLANT })), nu = () => [klant.media_pakket, klant.media_opties, klant.media_start, klant.media_start_bron]
  Object.assign(klant, { media_opties: ['community_management'], media_start: '2027-01-01', media_start_bron: 'contract' })
  await kaart.typ('Pakket', 'middel'); await kaart.klik('Bewaren')
  assert.deepEqual(nu(), ['middel', ['community_management'], '2027-01-01', 'contract'])
  // De kaart toont nu wat er staat: de start leegmaken gaat dan wel mee.
  await kaart.typ('Start van het contract', ''); await kaart.klik('Bewaren')
  assert.deepEqual(nu(), ['middel', ['community_management'], null, null])
})

const kort = (id: string, label: string) => ({ id, type: 'kort', label, verplicht: false })

test('formulier: twee mensen passen elk een andere vraag en een andere tekst aan', async () => {
  db = nepDatabank({
    formulieren: [{ id: FORM, titel: 'Intake', beschrijving: null, dienst: null, doel: null, velden: [kort('v1', 'Naam'), kort('v2', 'Doel')], instellingen: { knop_tekst: 'Versturen', bedankt_tekst: 'Bedankt' }, status: 'actief', gearchiveerd_op: null }],
    formulier_links: [], formulier_inzendingen: [],
  })
  const rij = db.tabellen.formulieren[0], editor = () => open(h(FormulierEditor, { id: FORM, startTab: 'velden', klantId: null }))
  const pasAan = async (s: Awaited<ReturnType<typeof open>>, vraag: string, nieuw: string, veld: string, tekst: string) => {
    await s.klik(vraag); await s.typ('Vraag / label', nieuw)
    await s.klik('Instellingen'); await s.typ(veld, tekst)
    await s.klik('Opslaan')
  }
  const [wij, collega] = [await editor(), await editor()]
  await collega.klik('Veld toevoegen'); await collega.klik('Datum')
  await pasAan(collega, 'Doel', 'Wat wil je bereiken?', 'Bedanktekst', 'Tot snel!')
  await pasAan(wij, 'Naam', 'Naam en voornaam', 'Tekst van de verstuurknop', 'Verzenden')
  assert.deepEqual([rij.velden.map((v: Rij) => v.label), rij.instellingen], [['Naam en voornaam', 'Wat wil je bereiken?', 'Datum'], { bedankt_tekst: 'Tot snel!', knop_tekst: 'Verzenden', meerdere_inzendingen: true }])
})

test('formulierlink: de einddatum van een collega blijft, en opslaan zonder wijziging trekt de link niet in', async () => {
  db = nepDatabank({ formulier_links: [{ id: LINK, formulier_id: FORM, token: 'x', label: null, client_id: null, verloopt_op: null, eenmalig: false, ingetrokken_op: null, created_at: '2026-12-01T10:00:00Z' }] })
  const link = db.tabellen.formulier_links[0]
  const tab = await open(h(DelenTab, { formulier: { id: FORM, titel: 'Intake', status: 'actief' }, links: [{ ...link, inzendingen: 0 }], klantId: null, vuil: false, onLinksGewijzigd: niets, activeer: leeg }))
  await tab.klik('Bewerken'); await tab.klik('Opslaan')
  assert.deepEqual([link.ingetrokken_op, meldingen], [null, ['Link bijgewerkt']])
  link.verloopt_op = '2099-01-15T22:59:00.000Z'
  await tab.klik('Bewerken'); await tab.typ('Label (enkel intern)', 'Nieuwsbrief'); await tab.klik('Opslaan')
  assert.deepEqual([link.label, link.verloopt_op, link.ingetrokken_op], ['Nieuwsbrief', '2099-01-15T22:59:00.000Z', null])
})

test('mailtemplate: nieuw stuurt alles, aanpassen enkel wat veranderde, niets veranderd geeft geen fout', async () => {
  db = nepDatabank({ email_templates: [] })
  const scherm = await open(h(TemplatesManager)), bewerk = async () => { scherm.velden().find((v) => v.props.title === 'Bewerken')!.props.onClick(); await scherm.rust() }
  await scherm.klik('Nieuwe template'); await scherm.typ('Naam template', 'Herinnering'); await scherm.typ('Onderwerp', 'Even polsen'); await scherm.klik('Aanmaken')
  const [t] = db.tabellen.email_templates
  assert.deepEqual([t.name, t.subject, t.body, t.kind], ['Herinnering', 'Even polsen', '', 'generic'])
  await bewerk()
  t.body = 'Tekst van een collega'
  await scherm.typ('Onderwerp', 'Nog even polsen'); await scherm.klik('Opslaan')
  assert.deepEqual([t.subject, t.body], ['Nog even polsen', 'Tekst van een collega'])
  await bewerk(); await scherm.klik('Opslaan')
  assert.deepEqual([meldingen, /Geen wijzigingen/.test(scherm.tekst())], [['Template aangemaakt', 'Template opgeslagen', 'Template opgeslagen'], false])
})

test('meeting: een nieuwe titel zet het uur van een collega niet terug en haalt geen genodigde weg', async () => {
  const gast = (naam: string) => ({ naam, email: adres(naam.toLowerCase()) })
  db = nepDatabank({ klant_meetings: [{ id: MEETING, titel: 'Kennismaking', beschrijving: null, status: 'ingepland', tijdzone: 'Europe/Brussels', starts_at: '2099-01-05T09:00:00.000Z', ends_at: '2099-01-05T09:30:00.000Z', klant_ontvangers: [gast('An')], deelnemers: [], herinnering_aan: true, vorm: 'online', locatie: null, met_meet: true, client_id: null, project_id: null, agenda_id: U(41), klant_naam: 'An', google_status: 'ok' }], klant_meeting_herinneringen: [] })
  const m = db.tabellen.klant_meetings[0], opties = { klanten: [], contacten: [], projecten: [], agendas: [{ id: U(41), naam: 'Agenda', gekoppeld: true }], standaardAgenda: U(41), mijnAgenda: U(41) }
  const venster = await open(h(PlanVenster, { opties, bestaand: meeting(), onSluit: niets, onKlaar: (_: unknown, t: string) => meldingen.push(t) }))
  Object.assign(m, { starts_at: '2099-01-05T13:00:00.000Z', ends_at: '2099-01-05T13:45:00.000Z', klant_ontvangers: [gast('An'), gast('Piet')] })
  await venster.typ('Titel', 'Kwartaaloverleg'); await venster.klik('Nakijken'); await venster.klik('Bevestigen en bijwerken')
  assert.deepEqual([m.titel, m.starts_at, m.ends_at, m.klant_ontvangers.map((p: Rij) => p.naam), google], ['Kwartaaloverleg', '2099-01-05T13:00:00.000Z', '2099-01-05T13:45:00.000Z', ['An', 'Piet'], ['gewijzigd']])
  // Zelf een ander uur kiezen verplaatst wel: dag, uur en duur gaan samen mee.
  const opnieuw = await open(h(PlanVenster, { opties, bestaand: meeting(), onSluit: niets, onKlaar: niets }))
  await opnieuw.typ('Starttijd', '16:00'); await opnieuw.klik('Nakijken'); await opnieuw.klik('Bevestigen en bijwerken')
  assert.deepEqual([m.starts_at, m.ends_at, google], ['2099-01-05T15:00:00.000Z', '2099-01-05T15:45:00.000Z', ['gewijzigd', 'verplaatst']])
})

test('beschikbaarheid in Calendar: een vrije dag en de uren van een collega blijven als je enkel een regel aanpast', async () => {
  const van = { sales_client_id: U(9), calendar_id: null }
  db = nepDatabank({ sales_clients: [{ id: U(9), buffer_after_min: 0, max_per_day: 8 }], sales_availability_rules: [{ id: 'r1', ...van, weekday: 0, start_time: '09:00:00', end_time: '17:00:00' }], sales_availability_exceptions: [], sales_calendar_connections: [] })
  const paneel = await open(h(AvailabilityPanel, { onClose: niets, onSaved: niets })), t = db.tabellen
  t.sales_availability_rules[0].end_time = '12:00:00'; t.sales_clients[0].max_per_day = 4
  t.sales_availability_exceptions.push({ id: 'e1', ...van, date: '2027-01-04', closed: true })
  await paneel.typ('Buffer ná (min)', '15'); await paneel.klik('Opslaan')
  assert.deepEqual([t.sales_clients[0].buffer_after_min, t.sales_clients[0].max_per_day, t.sales_availability_rules.map((r) => r.end_time), t.sales_availability_exceptions.length], [15, 4, ['12:00:00'], 1])
})

const boom = { ik: IK, isAdmin: true, shootAanpassen: true, personen: [[IK, 'Ik'], [COLLEGA, 'Collega'], [DERDE, 'Derde']].map(([id, naam]) => ({ id, naam, email: adres(naam.toLowerCase()), actief: true })), zaakvoerders: [IK, COLLEGA, DERDE], klanten: [], lijsten: [], mappen: [], spaces: [] }

test('agenda: werkuren per dag, en een reeks houdt haar kleur en wat een collega aanpaste', async () => {
  const uren = (weekdag: number) => ({ persoon_id: IK, weekdag, van: '09:00', tot: '17:00' }), werkuren = () => db.tabellen.ag_beschikbaarheid.map((d) => `${d.weekdag} ${d.van}-${d.tot}`)
  db = nepDatabank({
    ag_beschikbaarheid: [uren(1), uren(2)],
    ag_reeksen: [{ id: U(60), soort: 'blok', blok_type: 'focus', titel: 'Focus', kleur: '#123456', personen: [IK], lijst_id: null, prive: false, dagen: [1], interval_weken: 1, van: '09:00', tot: '11:00', start_datum: '2027-01-04', eind_datum: null, uitzonderingen: ['2027-01-11'], eigenaar_id: IK, verwijderd_op: null }],
  })
  const tab = await open(h(BeschikbaarheidTab, { boom }))
  db.tabellen.ag_beschikbaarheid[1].tot = '12:00'
  await tab.typ('ma tot', '15:00'); await tab.klik('Bewaren')
  assert.deepEqual(werkuren(), ['1 09:00-15:00', '2 09:00-12:00'])
  // Een dag leegmaken haalt enkel die dag weg.
  await tab.klik('Wissen'); await tab.klik('Bewaren')
  assert.deepEqual(werkuren(), ['2 09:00-12:00'])
  const reeks = db.tabellen.ag_reeksen[0]
  const venster = await open(h(ReeksFormulier, { boom, bestaand: { ...reeks }, onSluit: niets, onBewaard: niets }))
  reeks.titel = 'Focus in stilte'
  await venster.typ('Tot', '12:00'); await venster.klik('Bewaren')
  assert.deepEqual([reeks.titel, reeks.van, reeks.tot, reeks.kleur, reeks.uitzonderingen], ['Focus in stilte', '09:00', '12:00', '#123456', ['2027-01-11']])
})

test('shoot: wie een collega er intussen bij zette, blijft erop', async () => {
  const op = (naam: string) => ({ id: naam, naam, rol: '', email: adres(naam.toLowerCase()), telefoon: '' })
  db = nepDatabank({ shoot_briefings: [{ id: U(50), status: 'gepland', versie: 1, betrokkenen: [op('Klant'), op('Ik')], wie_gekozen_op: '2026-12-01T10:00:00Z' }], ag_personen: boom.personen, personeel: [] })
  const shoot = db.tabellen.shoot_briefings[0]
  const venster = await open(h(ShootVenster, { boom, item: { id: U(50), titel: 'Shoot', toegewezen: [IK], lijst_id: null, status: 'open', heel_dag: true, eind_op: null }, onSluit: niets, onKlaar: niets, onVeranderd: niets }))
  shoot.betrokkenen = [...shoot.betrokkenen, op('Collega')]
  await venster.klik('Derde')
  assert.deepEqual([shoot.betrokkenen.map((b: Rij) => b.naam), shoot.versie], [['Klant', 'Ik', 'Collega', 'Derde'], 2])
})
