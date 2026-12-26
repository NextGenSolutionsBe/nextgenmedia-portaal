// Klanten, klantapp, content, planning, opleveringen, formulieren, blogs en aanvragen: antwoordt de databank even niet, dan
// zegt de pagina, route of functie dat. Nooit "nog geen inzendingen", "klant niet gevonden", 0 of een lege lijst die niet klopt.
// Uitvoeren: npx tsx --test tests/leesfouten-klanten.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [IK, KLANT, AANVRAAG, BESTAND, SLEUTEL, UPLOAD, MAP, WEES, OPL, VERSIE, CONCEPT, SHOOT, ITEM, DEADLINE, MEETING, RAPPORT, STOP, MAIL, LABEL, FORM, LINK, INZENDING, PARTNER, VIDEO, BLOG, PROJECT, COLLECTIE, TAAK, VRAAG] = Array.from({ length: 29 }, (_, i) => U(i + 1))
const adres = (wie: string) => [wie, 'voorbeeld.test'].join('@')
const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }), maand = vandaag.slice(0, 7)

/** Welke lezing mislukt: 'tabel', 'tabel#2' (enkel de tweede keer) of 'tel tabel' (het tellen). */
let mis = '', gezien = 0
const STORING = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
const echt = globalThis.fetch
const { open: openScherm } = require('./hulp-scherm') as typeof import('./hulp-scherm')
globalThis.fetch = (async (u: any, init: RequestInit = {}) => {
  if (String(u).startsWith('/')) return Response.json({ error: 'Er ging iets mis.' }, { status: 500 }) // een scherm vraagt iets aan de server
  const url = new URL(String(u)), tabel = url.pathname.split('/').pop()!
  if (url.pathname.includes('/object/sign/')) { const { paths } = JSON.parse(String(init.body)); return Response.json(paths ? paths.map((path: string) => ({ path, signedURL: '/x' })) : { signedURL: '/x' }) }
  if (url.pathname.includes('/upload/sign/')) return Response.json({ url: '/x?token=t' })
  if (url.pathname.startsWith('/auth/')) return Response.json({ user: { id: IK, email: adres('klant') } })
  if (init.method !== 'HEAD') return echt(u, init)
  if (mis === `tel ${tabel}`) return new Response(null, { status: 500 })
  const n = rijen(tabel).filter((r) => [...url.searchParams].every(([k, v]) => !v.startsWith('eq.') || `eq.${r[k]}` === v)).length
  return new Response(null, { status: 200, headers: { 'content-range': `*/${n}` } })
}) as typeof fetch

const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { leesWerking } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')
const werking = leesWerking(null); werking.uitvoering.sparren.rapport_dagen = 2
/** Vast aan één bedrijf (of niet), en wat er in deze test buiten de databank gemaakt werd. */
let vast: string | null = null
let gemaakt: string[] = []
let pad = '/portal'
/** Wat de kalender in de klantapp en bij het team aan het venster van een post meegeeft. */
let acties: any = null
const sessie = { userId: IK, active: true, clientId: KLANT, isOwner: true, permissions: {}, email: adres('klant'), name: 'An' }
const ik = { id: IK, userId: IK, naam: 'Team', email: adres('team'), isAdmin: true, user_metadata: {} }
const mag = { ok: true, session: sessie }
const nep: Record<string, any> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} }, '@vercel/functions': { waitUntil: () => {} },
  'next/navigation': { redirect: (u: string) => { throw new Error(`doorgestuurd naar ${u}`) }, notFound: () => { throw new Error('niet gevonden') }, useRouter: () => ({}), usePathname: () => '/', useSearchParams: () => new URLSearchParams() },
  '@/lib/supabase/server': { createAdminSupabaseClient, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: ik } }) }, from: (t: string) => admin.from(t) }), isActiveStaff: async () => true, requireStaff: async () => ik, requireAdmin: async () => ik, getSessionUser: async () => ik, signedUrlMap: async () => new Map(), trySignedUrl: async () => null },
  '@/lib/portal-auth': { requirePortalView: async () => sessie, resolvePortalSession: async () => sessie, requirePortalPermission: async () => mag, sessionCan: () => true },
  'next/headers': { cookies: () => ({ get: () => undefined }), headers: () => new Headers({ 'x-ngm-pad': pad }) },
  '@/lib/i18n-server': { getLang: async () => 'nl' },
  '@/lib/bedrijven/pagina-blok': { bedrijfBlok: async () => null, vastBlok: async () => null },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => vast, vanVast: () => true, klantenVoor: async () => null, magKlantZien: async () => true, magRijZien: async () => false },
  '@/lib/instellingen/laden': { magIk: async () => ik, leesPersoon: async () => ik, leesInstellingen: async () => ({ werking, organisatie: {} }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/twofa/server': { klantTweedeStapOk: async () => true },
  '@/lib/team/medewerkers-server': { controleVoor: async () => null },
  '@/lib/blog-ai': { generateBlog: async () => { gemaakt.push('tekst'); return { titel: 'Nieuw', slug: 'nieuw', content: '', keywords: [], topic: '', angle: '', cta: '' } } },
  '@/lib/website-analyze': { analysisToPromptText: () => '', diffSignatures: () => [] },
  '@/components/portal/goedkeuring-overzicht': { GoedkeuringOverzicht: () => null }, // telt elke minuut af: dan bleef de test openstaan
  '@/components/calendar/content-calendar': { ContentCalendar: (p: { actions: unknown }) => { acties = p.actions; return null } },
  '@/lib/blog-image': { findStockImage: async () => null },
  '@/lib/agenda/app-taken-server': { appPersonen: async () => [], kiesPersoon: () => null, appTaakUrl: () => '/taak', maakAppTaak: async (_: unknown, t: { titel: string }) => { gemaakt.push(t.titel); return U(99) } },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'react') return { ...(origineel.call(this, req, ...rest) as object), cache: (f: unknown) => f }
  if (!(req in nep)) return origineel.call(this, req, ...rest)
  return new Proxy(nep[req], { get: (doel, k) => (k in doel ? doel[k] : k === '__esModule' ? undefined : async () => null) })
}
;(globalThis as any).React = React
process.env.METRICOOL_USER_TOKEN = process.env.METRICOOL_USER_ID = 'test'
const { NextRequest } = require('next/server') as typeof import('next/server')
const admin = createAdminSupabaseClient() as any

/** Een kleine klant met van alles iets. */
function vers() {
  leegDb(); mis = ''; gezien = 0; gemaakt = []
  db.leesfout = (t) => { const [naam, welke] = mis.split('#'); return t === naam && (!welke || ++gezien === Number(welke)) ? STORING : null }
  const zet = (o: Record<string, any[]>) => { for (const [t, r] of Object.entries(o)) rijen(t).push(...r) }
  zet({
    clients: [{ id: KLANT, company_name: 'Atelier', contact_name: 'An', email: adres('klant'), owner_user_id: IK, metricool_blog_id: '7', kalender_rol: 'beheren', maintenance_included: true, onderhoud_pakket: 'tot5', media_start: dag(-80).slice(0, 10), ngs_diensten: ['ai_software'] }],
    user_roles: [{ user_id: IK, role: 'admin' }],
    client_services: [{ client_id: KLANT, service_slug: 'social-media', active: true }],
    klant_aanvragen: [{ id: AANVRAAG, client_id: KLANT, soort: 'dienst', type: 'video', status: 'ontvangen', created_at: `${maand}-01T09:00:00Z`, aanvraag_sleutel: SLEUTEL }],
    klant_aanvraag_bestanden: [{ id: BESTAND, aanvraag_id: AANVRAAG, bestandsnaam: 'foto.jpg', pad: 'a/foto.jpg' }],
    client_uploads: [{ id: UPLOAD, client_id: KLANT, map_id: MAP, bestandspad: 'k/foto.jpg', bestandsnaam: 'foto.jpg', created_at: `${vandaag}T09:00:00Z` }, { id: U(90), client_id: WEES, bestandspad: 'w/foto.jpg', created_at: `${vandaag}T08:00:00Z` }],
    client_upload_folders: [{ id: MAP, client_id: KLANT, naam: 'Zomer' }],
    opleveringen: [{ id: OPL, client_id: KLANT, titel: 'Aftermovie', soort: 'video', created_at: `${vandaag}T09:00:00Z` }],
    oplevering_versies: [{ id: CONCEPT, oplevering_id: OPL, nummer: 2, gepubliceerd_op: null }, { id: VERSIE, oplevering_id: OPL, nummer: 1, gepubliceerd_op: `${vandaag}T09:00:00Z`, verloopt_op: '2999-01-01T00:00:00Z' }],
    oplevering_bestanden: [{ id: U(91), oplevering_id: OPL, versie_id: CONCEPT, pad: 'o/nieuw.mp4', naam: 'nieuw.mp4', mimetype: 'video/mp4', status: 'klaar' }, { id: BESTAND, oplevering_id: OPL, versie_id: VERSIE, pad: 'o/film.mp4', naam: 'film.mp4', mimetype: 'video/mp4', status: 'klaar' }],
    shoot_briefings: [{ id: SHOOT, client_id: KLANT, shoot_date: '2999-01-01', status: 'gepland' }],
    social_content_items: [{ id: ITEM, client_id: KLANT, title: 'Post', planned_date: `${maand}-10`, status: 'ready_for_review', platform: 'instagram', platforms: ['instagram'], content_type: 'post' }],
    content_goedkeuring_deadlines: [{ id: DEADLINE, client_id: KLANT, maanden: [maand], deadline: `${maand}-05`, status: 'open', created_at: `${maand}-01T09:00:00Z` }],
    klant_meetings: [{ id: MEETING, client_id: KLANT, klant_naam: 'Atelier', titel: 'Sparren', meeting_soort: 'sparren', status: 'gepland', starts_at: dag(-20), ends_at: dag(-20) }],
    sparrapporten: [{ id: RAPPORT, client_id: KLANT, meeting_id: MEETING, titel: 'Sparrapport', status: 'verstuurd', pdf_pad: 'a.pdf', stappen: [], bevindingen: [], created_at: dag(-19), verstuurd_op: dag(-18) }],
    email_messages: [{ id: MAIL, status: 'sent', kind: 'sparrapport', to_client_id: KLANT, verzend_sleutel: 'sleutel-1' }],
    klant_stops: [{ id: STOP, client_id: KLANT, bedrijf: 'nextgenmedia', soort: 'gestopt', reden: 'Klaar', op: vandaag, teruggezet_op: null }],
    content_labels: [{ id: LABEL, client_id: KLANT, naam: 'Zomer', kleur: '#111111' }],
    formulieren: [{ id: FORM, titel: 'Intake', status: 'actief', velden: [], instellingen: {}, created_at: dag(-9) }],
    formulier_links: [{ id: LINK, formulier_id: FORM, client_id: KLANT, token: 't', label: 'Voor Atelier', ingetrokken_op: null, created_at: dag(-8) }],
    formulier_inzendingen: [{ id: INZENDING, formulier_id: FORM, link_id: LINK, client_id: KLANT, status: 'nieuw', naam: 'An', antwoorden: {}, created_at: dag(-7) }],
    onze_partners: [{ id: PARTNER, naam: 'Partner', volgorde: 1, logo_pad: 'p/logo.png' }],
    founders_videos: [{ id: VIDEO, titel: 'Verhaal', youtube_id: 'dQw4w9WgXcQ', volgorde: 1, media_poster_pad: 'f/poster.jpg' }],
    blog_accounts: [{ id: PROJECT, name: 'Blog', client_id: KLANT, active: true, website_url: 'https://voorbeeld.test' }],
    blogs: [{ id: BLOG, account_id: PROJECT, titel: 'Eerste blog', slug: 'eerste-blog', status: 'concept', gegenereerd_op: dag(-3) }],
    client_tasks: [{ id: TAAK, client_id: KLANT, title: 'Foto kiezen', attachment_path: 't/foto.jpg' }],
    cp_taken: [{ id: U(92), client_id: KLANT, titel: 'Shootbriefing', status: 'nog_in_te_plannen', verwijderd_op: null }],
    webdesign_change_requests: [{ id: VRAAG, client_id: KLANT, title: 'Tekst', status: 'new' }],
    metricool_sync: [{ blog_id: '7', laatst_op: dag(0), netwerken: ['instagram'] }],
  })
}

const pagina = (pad: string, props: object = {}, naam = 'default') => async () => (require(`../app/${pad}`)[naam] as (p: object) => unknown)(props)
const route = (pad: string, methode: string, o: { q?: string; body?: unknown; params?: object } = {}) => async () =>
  require(`../app/api/${pad}/route`)[methode](new NextRequest(`http://app.test/x${o.q ?? ''}`, { method: methode, ...(o.body ? { body: JSON.stringify(o.body) } : {}) }), { params: o.params ?? {} })
const lib = (pad: string, naam: string, ...a: unknown[]) => async () => require(`../lib/${pad}`)[naam](...a.map((x) => (x === 'admin' ? admin : x)))

/** Wat er te lezen staat als het niet lukt, anders 'gelukt'. Een route antwoordt met een tekst, een pagina of functie gooit. */
async function uitkomst(doe: () => Promise<unknown>): Promise<string> {
  let r: unknown
  try { r = await doe() } catch (e) { return `gegooid: ${(e as Error).message}` }
  return r instanceof Response && r.status >= 400 ? `route: ${((await r.json()) as { error: string }).error}` : 'gelukt'
}
/** "Het lukte even niet": nooit "niet gevonden", en in een antwoord van een route nooit de techniek. */
const EVEN_NIET = /^gegooid: (canceling statement|.*even niet|$)|^route: (Er ging iets mis|De databank reageert even niet|Laden mislukt)/

const id = { id: KLANT }
const q = (o: Record<string, string>) => ({ q: `?${new URLSearchParams(o)}` })
/** Wat er gelezen wordt, en welke lezingen daarvoor nodig zijn. */
const RIJEN: [wat: string, doe: () => Promise<unknown>, lezingen: string[], normaal?: string][] = [
  // Klanten en klantfiche
  ['klantfiche: levenscyclus', pagina('admin/clients/[id]/client-lifecycle', { clientId: KLANT, companyName: 'Atelier' }, 'ClientLifecycleBlock'), ['service_contracts', 'shoot_briefings', 'client_services']],
  ['klantfiche: contractbibliotheek', pagina('admin/clients/[id]/page', { params: id }), ['algemene_contracten']],
  ['klantfiche: projecten per uur', route('admin/clients/[id]/solutions', 'GET', { params: id }), ['uitvoering_kaarten']],
  ['klantfiche: sparsessies', lib('sparrapport/server', 'sparsessiesVanKlant', 'admin', KLANT), ['klant_meetings', 'sparrapporten']],
  ['klantfiche: gestopt of geweigerd', lib('klanten/v3-server', 'stops', 'admin', KLANT), ['klant_stops']],
  ['klantfiche: website koppelen', route('admin/clients/[id]/framer', 'GET', { params: id }), ['cms_collections']],
  ['klantfiche: website nakijken', route('admin/clients/[id]/framer/diag', 'GET', { params: id }), ['clients'], 'route: Framer nog niet geconfigureerd'],
  ['klantfiche: rol in de contentkalender', route('admin/clients/[id]/kalender-rol', 'GET', { params: id }), ['client_users']],
  ['klantfiche: tweestapsverificatie', route('admin/clients/[id]/tweestap', 'GET', { params: id }), ['clients', 'client_users', 'user_totp', 'user_herstelcodes']],
  ['klantfiche: login aanpassen', route('admin/clients/[id]/credentials', 'PATCH', { params: id, body: { password: 'x'.repeat(12) } }), ['clients']],
  ['klantfiche: login doorsturen', route('admin/clients/[id]/welkomstmail', 'POST', { params: id, body: { to_email: adres('klant'), subject: 'Welkom', body: 'Dag An', verzend_sleutel: 'sleutel-1' } }), ['email_messages']],
  ['klant verwijderen', route('admin/clients/[id]', 'DELETE', { params: id, body: { confirmed_name: 'Iemand anders' } }), ['clients'], 'route: Bedrijfsnaam komt niet overeen'],
  ['maandplanning: klanten', pagina('admin/maandplanning/maand-klanten', {}, 'MaandKlanten'), ['clients']],
  ['onderhoudscontracten', pagina('admin/services/website/maintenance-overview', {}, 'MaintenanceOverview'), ['clients#2']],
  ['uren onderhoud', lib('website-onderhoud-server', 'standenVanKlanten', 'admin'), ['webdesign_change_requests']],
  // Klantuploads
  ['klantmap: mappen', pagina('admin/uploads/[clientId]/page', { params: { clientId: KLANT } }), ['client_upload_folders#1', 'client_upload_folders#2']],
  ['klantmap: niet toegewezen', pagina('admin/uploads/[clientId]/page', { params: { clientId: 'niet-toegewezen' } }), ['client_uploads#1']],
  ['klantuploads: lijst', route('admin/uploads', 'GET'), ['client_upload_folders', 'clients']],
  ['klantuploads: als zip', route('admin/uploads/download', 'POST', { body: { ids: [UPLOAD] } }), ['client_upload_folders', 'clients']],
  ['klantuploads: in een map', route('admin/uploads', 'PATCH', { body: { id: UPLOAD, map_id: MAP } }), ['client_upload_folders']],
  ['klantuploads: verwijderen', route('admin/uploads', 'DELETE', q({ id: UPLOAD })), ['client_uploads#1']],
  // Aanvragen
  ['aanvragen: overzicht', lib('aanvragen/server', 'teamOverzicht', 'admin', null), ['clients', 'klant_aanvraag_bestanden']],
  ['aanvragen: detail', lib('aanvragen/server', 'teamDetail', 'admin', AANVRAAG), ['klant_aanvragen', 'clients', 'klant_aanvraag_bestanden', 'client_services', 'contracts', 'personeel', 'tel klant_aanvragen']],
  ['aanvragen: lijst van de klant', lib('aanvragen/server', 'aanvragenVanKlant', 'admin', KLANT, 'dienst'), ['klant_aanvraag_bestanden']],
  ['aanvragen: één van de klant', lib('aanvragen/server', 'aanvraagVanKlant', 'admin', KLANT, AANVRAAG), ['klant_aanvragen']],
  ['aanvragen: bestand', lib('aanvragen/server', 'bestandVanAanvraag', 'admin', AANVRAAG, BESTAND), ['klant_aanvraag_bestanden']],
  ['aanvragen: toegang van wie bij één bedrijf hoort', async () => { vast = 'nextgenmedia'; try { return await lib('../app/api/admin/aanvragen/_toegang', 'magAanvraag', IK, AANVRAAG)() } finally { vast = null } }, ['klant_aanvragen']],
  ['aanvragen: hoeveel er open staan', lib('aanvragen/server', 'maakAanvraag', 'admin', KLANT, { soort: 'consultancy', type: 'overige', antwoorden: { vorm: 'Online', onderwerp: 'Groei' }, wat: 'Een gesprek over groei', periode_van: '2999-01-01', aanvraag_sleutel: U(93) }, { userId: IK, email: null, naam: 'An' }), ['tel klant_aanvragen']],
  ['aanvragen: experts', lib('aanvragen/server', 'expertsVoor', 'admin', 'dienst', 'social_media'), ['app_settings']],
  // Opleveringen
  ['opleveringen: klantapp', pagina('portal/opleveringen/page'), ['opleveringen', 'oplevering_versies', 'oplevering_bestanden', 'oplevering_feedback']],
  ['opleveringen: team', lib('opleveringen-server', 'laadOpleveringen', 'admin', {}), ['clients']],
  ['opleveringen: ontvangers', lib('opleveringen-ontvangers-server', 'laadOntvangers', 'admin', KLANT), ['clients']],
  ['opleveringen: toegang', lib('opleveringen-toegang', 'magOpleveringZien', IK, OPL), ['opleveringen']],
  ['opleveringen: nieuwe versie', route('admin/opleveringen/[id]/versies', 'POST', { body: {}, params: { id: OPL } }), ['oplevering_versies']],
  ['opleveringen: delen', route('admin/opleveringen/[id]/versies/[vid]', 'PATCH', { body: { publiceer: true }, params: { id: OPL, vid: CONCEPT } }), ['oplevering_bestanden']],
  ['opleveringen: bestand opladen', route('admin/opleveringen/[id]/versies/[vid]/bestanden', 'POST', { body: { naam: 'film.mp4', grootte: 10 }, params: { id: OPL, vid: CONCEPT } }), ['tel oplevering_bestanden']],
  ['opleveringen: bestand openen in de klantapp', route('portal/opleveringen/[id]/bestanden/[bid]', 'GET', { params: { id: OPL, bid: BESTAND } }), ['oplevering_versies']],
  // Sparrapporten
  ['sparrapporten: klantapp', pagina('portal/consultancy/page', { searchParams: { tab: 'sparrapporten' } }), ['sparrapporten', 'klant_meetings']],
  ['sparrapporten: pdf in de klantapp', route('portal/sparrapporten', 'GET', q({ pdf: RAPPORT })), ['sparrapporten']],
  ['sparrapporten: mail opstellen', lib('sparrapport/server', 'mailVoorstel', 'admin', RAPPORT, 'Team'), ['clients', 'klant_meetings']],
  ['sparrapporten: verstuurd aanduiden', lib('sparrapport/server', 'markeerVerstuurd', 'admin', RAPPORT, MAIL, 'Team'), ['email_messages']],
  ['sparrapporten: op te volgen', lib('sparrapport/server', 'sparOpvolging', 'admin'), ['sparrapporten']],
  // Content
  ['contentkalender: klantapp', pagina('portal/social-media/page', { searchParams: {} }), ['clients#1', 'client_services', 'app_settings', 'social_content_items#1', 'social_content_items#2', 'content_goedkeuring_deadlines', 'shoot_briefings', 'shoot_briefing_feedback', 'shoot_ideas']],
  ['contentkalender: termijnen', lib('content/goedkeuring-deadlines', 'leesDeadlines', 'admin'), ['clients', 'email_messages']],
  ['contentkalender: extra rondes', lib('content/stil-akkoord-server', 'extraRondesOpen', 'admin'), ['app_settings', 'social_content_items']],
  ['contentkalender: labels en kleuren', lib('content/kalender-stijl-server', 'leesKalenderStijl', 'admin', KLANT), ['content_labels', 'content_kalender_stijl']],
  ['contentkalender: label maken', lib('content/kalender-stijl-server', 'maakLabel', 'admin', KLANT, { naam: 'Winter', kleur: '#222222' }, 'Team'), ['tel content_labels']],
  ['contentkalender: label weghalen', lib('content/kalender-stijl-server', 'verwijderLabel', 'admin', KLANT, LABEL), ['social_content_items']],
  ['contentkalender: opmerkingen', lib('content/kalender-beheer-server', 'leesContentActiviteit', 'admin', ITEM), ['social_content_activiteit']],
  ['contentkalender: klantkaart', route('admin/social-content/klant', 'GET', q({ client_id: KLANT })), ['app_settings']],
  ['contentkalender: genereren', route('admin/social-content/generate', 'GET', q({ clientId: KLANT })), ['clients', 'service_contracts', 'cp_notities', 'client_services']],
  ['contentkalender: terugvinden', route('admin/social-content/recover', 'GET'), ['social_content_items']],
  ['contentkalender: stand in Metricool', route('admin/social-content/metricool', 'GET', q({ item: ITEM })), ['social_content_items']],
  ['planning: openen', route('admin/contentplanning', 'GET', q({ van: vandaag, tot: vandaag })), ['cp_cycli', 'cp_taken', 'cp_notities', 'cp_routine_checks', 'cp_meeting_planning_extra', 'batches']],
  ['planning: taak op een dag zetten', route('admin/contentplanning', 'POST', { body: { actie: 'taak.wijzig', id: U(92), werkdatum: vandaag } }), ['cp_taken']],
  ['kwartaalcyclus: klanten', lib('contentplanning/kwartaal-server', 'mediaKlanten', 'admin'), ['clients']],
  ['kwartaalcyclus: shoots', lib('contentplanning/kwartaal-server', 'kwartaalShootsTeLaat', 'admin'), ['shoot_briefings', 'media_kwartaal_shoots']],
  ['statistieken: één klant', lib('metricool-stats-server', 'laadStatistieken', 'admin', '7'), ['metricool_statistieken', 'metricool_posts', 'metricool_sync']],
  ['statistieken: alle klanten', pagina('admin/metricool/page', { searchParams: {} }), ['metricool_statistieken', 'metricool_sync']],
  ['statistieken: één merk bijwerken', lib('metricool-stats-server', 'syncMerk', 'admin', '7', { deadline: 1 }), ['metricool_sync']],
  ['statistieken: ronde van de planner', lib('metricool-stats-server', 'syncVolgende', 'admin'), ['clients', 'metricool_sync']],
  ['statistieken: stand', route('admin/metricool/statistieken', 'GET', q({ blog: '7' })), ['metricool_sync']],
  // Formulieren
  ['formulieren: lijst', route('admin/formulieren', 'GET'), ['formulier_inzendingen', 'formulier_links']],
  ['formulieren: detail', route('admin/formulieren/[id]', 'GET', { params: { id: FORM } }), ['formulier_links', 'formulier_inzendingen', 'clients']],
  ['formulieren: inzendingen', route('admin/formulieren/[id]/inzendingen', 'GET', { params: { id: FORM } }), ['clients', 'formulier_links']],
  ['formulieren: van een klant', route('admin/formulieren/inzendingen', 'GET', q({ klant: KLANT })), ['formulieren', 'tel formulier_links']],
  // Blogs, websites, partners en founders
  ['blogs: kalender', pagina('admin/blog-calendar/page', { searchParams: {} }), ['blog_accounts#2']],
  ['blogs: projecten', route('admin/blog-accounts', 'GET'), ['blog_accounts', 'blogs', 'clients']],
  ['blogs: project verwijderen', route('admin/blog-accounts', 'DELETE', q({ id: PROJECT, force: '1' })), ['tel blogs']],
  ['blogs: instellingen', route('admin/blog-settings', 'GET', q({ client_id: KLANT })), ['clients']],
  ['blogs: nieuwe schrijven', lib('blog-generate', 'generateBlogsForAccount', { id: PROJECT, name: 'Blog' }, 1), ['blogs']],
  ['blogs: opnieuw schrijven', route('admin/blogs', 'PATCH', { body: { id: BLOG, action: 'regenerate' } }), ['blog_accounts']],
  ['blogs: goedkeuren', route('admin/blogs', 'PATCH', { body: { id: BLOG, action: 'approve', publish_mode: 'concept' } }), ['blog_accounts']],
  ['blogs: websites nakijken', lib('blog-automation', 'runWebsiteMonitor'), ['blog_accounts']],
  ['blogs: ideeën', route('admin/blog-seo', 'GET', q({ id: PROJECT })), ['blog_accounts', 'blogs']],
  ['websites: overzicht', route('admin/framer', 'GET'), ['blog_accounts', 'blogs', 'framer_logs']],
  ['websites: logboek', route('admin/framer', 'GET', q({ logs: PROJECT })), ['framer_logs']],
  ['websites: abonnementen', route('admin/framer-sites', 'GET'), ['clients']],
  ['partners: toevoegen', route('admin/onze-partners', 'POST', { body: { naam: 'Tweede partner', omschrijving: 'Drukwerk' } }), ['onze_partners']],
  ['partners: verwijderen', route('admin/onze-partners/[id]', 'DELETE', { params: { id: PARTNER } }), ['onze_partners']],
  ['founders: overzicht', route('admin/founders-of-flanders', 'GET'), ['tel klant_aanvragen', 'app_settings']],
  ['founders: toevoegen', route('admin/founders-of-flanders', 'POST', { body: { titel: 'Nog een verhaal', youtube_id: 'dQw4w9WgXcQ' } }), ['founders_videos']],
  ['founders: verwijderen', route('admin/founders-of-flanders/[id]', 'DELETE', { params: { id: VIDEO } }), ['founders_videos']],
  // Klantapp
  ['klanttaak verwijderen', route('admin/tasks', 'DELETE', q({ id: TAAK })), ['client_tasks']],
  ['website: vraag intrekken', route('portal/website-requests', 'DELETE', q({ id: VRAAG })), ['webdesign_change_requests']],
  ['website: zelf aanpassen', route('portal/cms/sync', 'POST'), ['clients'], 'route: CMS niet ingeschakeld'],
  ['website: publiceren', route('portal/cms/publish', 'POST'), ['clients'], 'route: CMS niet ingeschakeld'],
  ['website: ophalen', lib('cms-import', 'importFramerCms', KLANT), ['clients'], 'gegooid: Projectlink + API-sleutel eerst instellen'],
  ['website: item bewaren', route('portal/cms/item', 'POST', { body: { collectionId: COLLECTIE, slug: 'a', values: {} } }), ['cms_collections'], 'route: Geen toegang tot deze collectie'],
  ['website: veld toevoegen', route('portal/cms/field', 'POST', { body: { collectionId: COLLECTIE, name: 'Titel', type: 'string' } }), ['cms_collections'], 'route: Geen toegang tot deze collectie'],
  ['feedback op een shoot', route('portal/shoot-feedback', 'POST', { body: { shoot_id: SHOOT, message: 'Mooi' } }), ['shoot_briefings']],
  ['software en automatisatie: uren', pagina('portal/solutions/page'), ['clients', 'uitvoering_kaarten']],
  ['eigen account', route('admin/account/profiel', 'GET'), ['staff_members']],
]

for (const [wat, doe, lezingen, normaal = 'gelukt'] of RIJEN) {
  test(`${wat}: lukt gewoon, en is er iets niet te lezen, dan staat dat er`, async (t) => {
    const echteFout = console.error; console.error = () => {}
    try {
      vers()
      assert.equal(await uitkomst(doe), normaal)
      for (const l of lezingen) await t.test(`${wat} · ${l}`, async () => { vers(); mis = l; assert.match(await uitkomst(doe), EVEN_NIET) })
    } finally { console.error = echteFout }
  })
}

// ── Wat er wel nog kan, of wat er dan staat ─────────────────────────────────────────────────────────────────────────────
const stil = (doe: () => Promise<void>) => async () => { const echteFout = console.error; console.error = () => {}; try { vers(); await doe() } finally { console.error = echteFout } }
const html = async (doe: () => Promise<unknown>) => (require('react-dom/server') as typeof import('react-dom/server')).renderToStaticMarkup(await doe() as React.ReactElement)
/** De tegels bovenaan de klantfiche: label → getal. */
const tegels = async () => Object.fromEntries([...(await html(pagina('admin/clients/[id]/client-hub', { clientId: KLANT }, 'ClientHub'))).matchAll(/>([^<>]+)<\/[a-z]+><[a-z]+[^>]*>(contracten[^<]*|gebruikers|website|social media|open taken|open aanvragen)</g)].map((m) => [m[2], m[1]]))

test('klantfiche: een tegel die niet te lezen is, toont een streepje en geen 0', stil(async () => {
  const gewoon = await tegels()
  assert.deepEqual([gewoon.contracten, gewoon['social media'], gewoon['open taken'], gewoon['open aanvragen']], ['0', '1', '1', '1'])
  for (const [lezing, label] of [['contracts', 'contracten'], ['client_services', 'social media'], ['tel client_users', 'gebruikers'], ['tel client_tasks', 'open taken'], ['tel klant_aanvragen', 'open aanvragen']]) {
    vers(); mis = lezing
    assert.equal((await tegels())[label], '–', lezing)
  }
}))

test('klantapp: is even niet te lezen wie er kijkt, dan is dat geen "niet ingelogd"', stil(async () => {
  const { requirePortalPermission, resolvePortalSession } = require('../lib/portal-auth') as typeof import('../lib/portal-auth')
  const klant = async () => (await resolvePortalSession())?.clientId ?? null
  const antwoord = async () => { const g = await requirePortalPermission('contracts'); return g.ok ? 'mag' : `${g.response.status} ${(await g.response.json()).error}` }
  for (const wie of ['eigenaar', 'subaccount']) {
    const klaar = () => { vers(); if (wie === 'subaccount') { rijen('clients')[0].owner_user_id = null; rijen('client_users').push({ id: U(94), client_id: KLANT, auth_user_id: IK, active: true, permissions: { contracts: { view: true } } }) } }
    klaar(); assert.deepEqual([await klant(), await antwoord()], [KLANT, 'mag'], wie)
    for (const l of wie === 'eigenaar' ? ['clients'] : ['clients', 'client_users']) {
      klaar(); mis = l
      await assert.rejects(klant, /timeout/)
      assert.equal(await antwoord(), '503 De databank reageert even niet. Probeer het zo opnieuw.')
    }
  }
}))

test('klantapp: het menu stuurt je niet weg van je pagina omdat het iets niet kon lezen', stil(async () => {
  const open = pagina('portal/layout', { children: null })
  pad = '/portal/cms'
  await assert.rejects(open, /doorgestuurd naar \/portal/) // geen website om zelf aan te passen
  for (const l of ['clients', 'tel cms_collections']) { vers(); mis = l; await open() }
  pad = '/portal/social-media'
  vers(); await open()
  mis = 'client_services'; await open()
}))

test('planning: is niet te lezen welke meetings al beslist zijn, dan weet het scherm dat', stil(async () => {
  const open = async () => (await (await route('admin/contentplanning', 'GET', q({ van: vandaag, tot: vandaag }))()).json()).meetings
  assert.deepEqual(await open(), [])
  mis = 'cp_meeting_planning'; assert.equal(await open(), null)
}))

test('aanvraag in de agenda: geen taak "Klant" zonder bestanden, maar "fout" met de knop om het opnieuw te proberen', stil(async () => {
  const { stapClickup } = require('../lib/aanvragen/server') as typeof import('../lib/aanvragen/server')
  const doe = async () => (await stapClickup(admin, rijen('klant_aanvragen')[0] as any)).clickup_status
  assert.equal(await doe(), 'ok'); assert.match(gemaakt[0], /Atelier/)
  for (const l of ['clients', 'klant_aanvraag_bestanden']) { vers(); mis = l; assert.deepEqual([await doe(), gemaakt], ['fout', []], l) }
}))

test('blogs, meerdere tegelijk: wat niet te lezen was, telt als mislukt, en er komt geen nieuwe tekst zonder het project', stil(async () => {
  const bulk = async (op: string) => (await route('admin/blogs', 'POST', { body: { action: 'bulk', op, ids: [BLOG] } })()).json()
  for (const l of ['blogs', 'blog_accounts']) { vers(); mis = l; assert.equal((await bulk('approve')).failed, 1, l) }
  vers(); mis = 'blog_accounts'
  assert.deepEqual([(await bulk('regenerate')).count, gemaakt, rijen('blogs')[0].titel], [0, [], 'Eerste blog'])
  vers(); assert.equal((await bulk('regenerate')).count, 1)
}))

test('blogs: niet te lezen wanneer de planner liep, is geen "loopt niet meer"', stil(async () => {
  const { getCronState } = require('../lib/blog-automation') as typeof import('../lib/blog-automation')
  assert.equal((await getCronState()).ok, false) // echt nog nooit gelopen
  mis = 'app_state'; assert.equal((await getCronState()).ok, true)
}))

test('wat al bewaard is, blijft gelukt als het herlezen even niet lukt, en het scherm krijgt geen lege lijst', stil(async () => {
  for (const [pad, body] of [['admin/social-content/activiteit', { item: ITEM, tekst: 'Mooi' }], ['portal/social-content/opmerking', { id: ITEM, tekst: 'Mooi' }]] as const) {
    const opmerking = async () => (await route(pad, 'POST', { body })()).json()
    vers(); assert.equal((await opmerking()).activiteit.length, 1, pad)
    mis = 'social_content_activiteit'
    assert.deepEqual(await opmerking(), { ok: true, activiteit: null }, pad)
    assert.equal(rijen('social_content_activiteit').length, 2, pad)
  }
  vers(); mis = 'content_labels'
  assert.equal(await lib('content/kalender-stijl-server', 'maakLabel', 'admin', KLANT, { naam: 'Winter', kleur: '#222222' }, 'Team')(), undefined)
  assert.equal(rijen('content_labels').length, 2)
  vers(); mis = 'client_users#2'
  assert.equal((await (await route('admin/clients/[id]/kalender-rol', 'POST', { params: id, body: { rol: 'bekijken' } })()).json()).ok, true)
}))

/** De schermen erachter: antwoordt de route met een fout, dan staat er een knop om opnieuw te proberen, geen lege lijst. */
const SCHERMEN: [pad: string, naam: string, props?: object][] = [
  ['components/admin/klant-tak-kaart', 'KlantTakKaart', { clientId: KLANT }], ['components/admin/sparrapport', 'SparrapportenKaart', { clientId: KLANT }],
  ['app/admin/clients/[id]/client-formulieren', 'ClientFormulieren', { clientId: KLANT }], ['app/admin/clients/[id]/klant-tweestap', 'KlantTweestap', { clientId: KLANT }],
  ['app/admin/clients/[id]/client-blogs', 'ClientBlogs', { clientId: KLANT }], ['components/admin/media-klant-kaart', 'MediaKlantKaart', { clientId: KLANT }],
  ['components/admin/klantcall-kaart', 'KlantcallKaart', { clientId: KLANT }], ['components/admin/klant-solutions-kaart', 'KlantSolutionsKaart', { clientId: KLANT }],
  ['components/admin/klant-waarde', 'KlantWaarde', { clientId: KLANT }],
  ['app/admin/formulieren/[id]/inzendingen-tab', 'InzendingenTab', { formulier: { id: FORM, velden: [] }, onTellingGewijzigd: () => {} }],
  ['app/admin/founders-of-flanders/founders-admin', 'FoundersAdmin', { magAanpassen: true }], ['app/admin/onze-partners/partners-admin', 'PartnersAdmin', { magAanpassen: true }],
  ['app/admin/framer/framer-manager', 'FramerManager'], ['app/admin/revenue/framer/page', 'default'], ['app/admin/blogaccounts/blog-accounts-manager', 'BlogAccountsManager'],
  ['components/portal/aanvragen/aanvraag-module', 'MijnAanvragen', { soort: 'dienst', leeg: 'Nog geen aanvragen.' }], ['app/admin/services/social-media/recover/recover-client', 'RecoverClient'],
]
for (const [bestand, naam, props = {}] of SCHERMEN) {
  test(`scherm ${bestand}: laden mislukt is te zien, met een knop`, async () => {
    const s = await openScherm(React.createElement(require(`../${bestand}`)[naam], props))
    assert.ok(s.knoppen().includes('Opnieuw proberen'), s.tekst()); assert.doesNotMatch(s.tekst(), /Nog geen|Geen /)
  })
}

test('schermen: niet te lezen is niet "nog geen opmerkingen", "nog niet in Metricool" of "nog niet beslist"', async () => {
  const scherm = (bestand: string, naam: string, props: object) => openScherm(React.createElement(require(`../${bestand}`)[naam], props))
  assert.match((await scherm('components/calendar/metricool-blok', 'MetricoolBlok', { itemId: ITEM, itemStatus: 'approved' })).tekst(), /^Even niet te lezen of deze post in Metricool staat\./)
  assert.match((await scherm('app/admin/services/social-media/generate-dialog', 'GenerateDialog', { clientId: KLANT, onClose() {}, onGenerated() {} })).tekst(), /Kan configuratie niet laden/)

  // De twee kalenders (klantapp en team) geven een mislukte lezing door, en het venster van de post zegt het.
  const post = { id: ITEM, client_id: KLANT, planned_date: `${maand}-10`, platform: 'instagram', platforms: ['instagram'], content_type: 'post', title: 'Lentepost', caption: null, status: 'draft', client_feedback: null, labels: [] }
  const { leegStijl } = require('../lib/content/kalender-stijl') as typeof import('../lib/content/kalender-stijl')
  const { kalenderRechten } = require('../lib/content/kalender-rol') as typeof import('../lib/content/kalender-rol')
  for (const [bestand, naam, props] of [
    ['app/portal/social-media/portal-calendar', 'PortalCalendar', { initialItems: [post], clientId: KLANT, rechten: kalenderRechten('beheren', null, { isOwner: true, perms: {} }), stijl: leegStijl }],
    ['app/admin/services/social-media/social-media-admin', 'SocialMediaAdmin', { clients: [{ id: KLANT, company_name: 'Atelier' }], initialItems: [post], initialClientId: KLANT }],
  ] as const) {
    acties = null; await scherm(bestand, naam, props); await assert.rejects(acties.onLaadActiviteit(ITEM), /Er ging iets mis/)
    const venster = (await scherm('components/calendar/content-calendar', 'ContentCalendar', { items: [post], mode: 'admin', actions: { onLaadActiviteit: acties.onLaadActiviteit }, focus: { id: ITEM, n: 1 } })).tekst()
    assert.match(venster, /Dit kon even niet geladen worden\./); assert.doesNotMatch(venster, /Nog geen opmerkingen|Nog geen activiteit/)
  }

  const { DagelijkseWerking } = require('../app/admin/contentplanning/werking') as typeof import('../app/admin/contentplanning/werking')
  const { leesCp } = require('../lib/contentplanning/model') as typeof import('../lib/contentplanning/model')
  const planning = (meetings: unknown[] | null) => openScherm(React.createElement(DagelijkseWerking as any, {
    data: { instellingen: leesCp(null), batches: [], cpKlanten: [], cycli: [], taken: [], notities: [], checks: [], faseAanpassingen: {}, mensen: [], ik: null, bord: [], meetings, klanten: [{ id: KLANT, company_name: 'Atelier', batch_id: null }], socialKlanten: [KLANT], kan: { aanpassen: true, beheren: true }, contentMaanden: null },
    anker: '2027-01-05', vandaag: '2027-01-05', doe: async () => ({}), modus: 'maand', onDag() {}, onKlant() {}, onWeergave() {}, reeksenOp: () => [3], onFeedback() {},
  }))
  const beslist = 'Even niet te lezen wat er al beslist is. Vernieuw de pagina.'
  assert.ok((await planning(null)).tekst().includes(beslist)); assert.ok(!(await planning([])).tekst().includes(beslist))
})
