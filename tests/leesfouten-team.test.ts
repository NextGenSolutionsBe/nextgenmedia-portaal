// Agenda, meetings, team, shoots, werkopdrachten, laptops en inloggen: antwoordt de databank even niet, dan zegt de app dat.
// Nooit "bestaat niet", "nog niemand", 0 uren of "kan nog inloggen" terwijl we het gewoon niet weten, en nooit iets bewaren,
// versturen of een tweede keer maken op basis van dat lege antwoord.
// Per rij: een route of functie en wat ze leest. Alles werkt = ze werkt; één lezing die niet lukt = een fout, en niets geschreven.
// Uitvoeren: npx tsx --test tests/leesfouten-team.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, hapering, opnieuw, rijen, vervang, STORING, type Rij } from './hulp-hapering'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import * as React from 'react'

console.error = () => {}; console.warn = () => {}
;(globalThis as any).React = React
process.env.ANTHROPIC_API_KEY = 'test'
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { STANDAARD_WERKING } = require('../lib/werking/instellingen') as typeof import('../lib/werking/instellingen')

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const [AN, JAN, P_AN, P_JAN, STAFF, DOSSIER, KLANT, KAART, SPACE, MAP, LIJST, TAAK, SUB, REEKS, MEETING, AGENDA, SHOOT, WERK, FASE, INSTRUCTIE] = Array.from({ length: 20 }, (_, i) => U(i + 1))
const [LAPTOP, LAPTOP2, SESSIE, PARTNER, OPDRACHT, TEAMTAAK, DEAL, WORKFLOW, PROJECT, VERSIE, OPLEVERING, AANVRAAG, VERLOF, BESTAND, AFSPRAAK, HERINNERING] = Array.from({ length: 16 }, (_, i) => U(i + 40))
const straks = (dagen: number, uur = 10) => `${new Date(Date.now() + dagen * 864e5).toISOString().slice(0, 10)}T${String(uur).padStart(2, '0')}:00:00.000Z`
const dag = (dagen: number) => straks(dagen).slice(0, 10)
const MACHINE = 'a'.repeat(64), SCRIPT = U(70), ORG = U(71), LEAD = U(72), ICAL = 'k'.repeat(32)
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
const CODE = 'ABCD2345', CODE_HASH = sha(CODE)

/** An is zaakvoerder, Jan medewerker (student). */
const an = { id: AN, email: adres('an'), user_metadata: { full_name: 'An Voorbeeld' } }, jan = { id: JAN, email: adres('jan'), user_metadata: { full_name: 'Jan Peeters' } }
const persoon = (wie = ik) => ({ userId: wie.id, email: wie.email, naam: wie.user_metadata.full_name, isAdmin: wie === an, rol: wie === an ? 'hoofdbeheerder' : 'medewerker', modules: [], staffId: wie === an ? null : STAFF, isFounder: wie === an })
let ik = an
let vast: string | null = null
/** Wat er naar buiten ging (mails, Google). */
let buiten: string[] = []

/** Een kleine, gewone week: één medewerker, één klant, één meeting, één shoot, één werkopdracht en één laptop. */
const wereld = (): Record<string, Rij[]> => ({
  user_roles: [{ user_id: AN, role: 'admin' }],
  staff_members: [{ id: STAFF, auth_user_id: JAN, name: 'Jan Peeters', email: jan.email, active: true, permissions: ['agenda', 'remote'], bedrijven: [], rol_sjabloon: 'stagiair', verwijderd_at: null, created_at: straks(-90) }],
  login_settings: [], user_totp: [{ user_id: AN, actief: true, geactiveerd_op: straks(-30) }], user_herstelcodes: [{ id: U(80), user_id: AN, gebruikt_op: null }],
  app_settings: [
    { key: 'vesting_vennoten', value: { bram: { naam: 'An', user_ids: [AN] } } },
    { key: 'remote_agent', value: { nieuwste: '1.0.0', minimum: null, mac: { versie: '1.0.0', installer: 'agent.dmg', bestanden: ['latest-mac.yml'] } } },
  ], rol_sjablonen: [{ key: 'stagiair', naam: 'Stagiair', actief: true, volgorde: 1, onboarding: ['Agenda bekijken'], modules: [], bedrijf: null }],
  onboarding_stappen: [{ id: U(81), staff_id: STAFF, titel: 'Agenda bekijken', volgorde: 1, gedaan_op: null }],
  personeel: [{ id: DOSSIER, auth_user_id: JAN, voornaam: 'Jan', achternaam: 'Peeters', email: jan.email, telefoon: null, type: 'student', functie: 'Montage', actief: true, account_status: 'actief', profielfoto_pad: 'jan.png', startdatum: null, einddatum: null, created_at: straks(-90), meeting_zichtbaar: true, expert_zichtbaar: false, een_op_een_door: AN, een_op_een_reeks_id: REEKS, verlof_goedkeurder: AN, groeifase: null }],
  personeel_sessies: [{ id: U(82), personeel_id: DOSSIER, start_at: straks(0, 8), eind_at: straks(0, 12), pauzes: [], status: 'goedgekeurd', client_id: null, project: null, kost_bedrag: null }],
  personeel_tarieven: [{ id: U(98), personeel_id: DOSSIER, soort: 'uur', bedrag: 15, uurloon: 15, geldig_vanaf: dag(-60), btw_pct: 0, versie: 1 }],
  personeel_meldingen: [{ id: U(83), personeel_id: DOSSIER, event: 'bericht', titel: 'Nieuwe opdracht', created_at: straks(-1) }],
  personeel_afwezigheid: [{ id: VERLOF, personeel_id: DOSSIER, soort: 'verlof', status: 'aangevraagd', van: dag(20), tot: dag(21), created_at: straks(-1) }],
  een_op_een: [{ id: U(84), personeel_id: DOSSIER, datum: dag(-10), met_user_id: AN, verwijderd_op: null }],
  nakijk_aanvragen: [{ id: AANVRAAG, soort: 'media_content', ref: `content:${KLANT}:2027-01`, titel: 'Kalender', status: 'wacht', aanvrager_user_id: JAN, aanvrager_naam: 'Jan Peeters', created_at: straks(-1) }],
  ag_personen: [{ id: P_AN, user_id: AN, naam: 'An Voorbeeld', email: an.email, kleur: null, actief: true, clickup_id: null }, { id: P_JAN, user_id: JAN, naam: 'Jan Peeters', email: jan.email, kleur: null, actief: true, clickup_id: null }],
  ag_labels: [{ id: U(85), naam: 'Klantwerk', kleur: null, volgorde: 1 }],
  ag_spaces: [{ id: SPACE, naam: 'Klanten', kleur: null, prive: false, volgorde: 1, verwijderd_op: null }],
  ag_mappen: [{ id: MAP, space_id: SPACE, parent_id: null, naam: 'Atelier', client_id: KLANT, prive: false, volgorde: 1, verwijderd_op: null }],
  ag_lijsten: [{ id: LIJST, space_id: SPACE, map_id: MAP, naam: 'Taken', client_id: null, prive: false, volgorde: 1, verwijderd_op: null }],
  ag_items: [
    { id: TAAK, titel: 'Montage', soort: 'taak', status: 'open', lijst_id: LIJST, eigenaar_id: P_AN, parent_id: null, prive: false, labels: [], start_op: null, eind_op: null, deadline_op: straks(0, 15), heel_dag: false, verwijderd_op: null, afgerond_op: null, client_id: null, urgent: false, updated_at: straks(-1), created_at: straks(-1) },
    { id: SUB, titel: 'Muziek', soort: 'taak', status: 'klaar', lijst_id: LIJST, eigenaar_id: P_AN, parent_id: TAAK, prive: false, labels: [], start_op: null, eind_op: null, deadline_op: null, heel_dag: false, verwijderd_op: null, afgerond_op: straks(-1), client_id: null, urgent: false, updated_at: straks(-1), created_at: straks(-1) },
  ],
  ag_toegewezen: [{ item_id: TAAK, persoon_id: P_AN, ag_personen: { id: P_AN, naam: 'An Voorbeeld' }, 'ag_items.status': 'open', 'ag_items.soort': 'taak', ag_items: { id: TAAK, titel: 'Montage', deadline_op: null, start_op: null, eind_op: null, urgent: false, lijst_id: LIJST, bron_ref: null, velden: null, gemaakt_door: 'An' } }],
  ag_reeksen: [{ id: REEKS, soort: 'blok', blok_type: 'overleg', titel: 'Overleg', personen: [P_AN], dagen: [1, 2, 3, 4, 5], interval_weken: 1, van: '09:00', tot: '09:30', start_datum: dag(-30), eind_datum: null, uitzonderingen: [], prive: false, lijst_id: null, eigenaar_id: P_AN, verwijderd_op: null }],
  ag_bestanden: [{ id: BESTAND, naam: 'plan.pdf', pad: 'bestanden/x/plan.pdf', url: null, space_id: null, map_id: null, lijst_id: LIJST, verwijderd_op: null }],
  ag_ical_links: [{ id: U(86), persoon_id: P_JAN, team: false, token_hash: sha(ICAL), ingetrokken_op: null }],
  ritme_weekoverleg: [{ id: U(87), week: dag(0), updated_at: straks(-1), acties: [{ id: 'a1', tekst: 'Offerte sturen', tegen: dag(3) }] }],
  team_taken: [{ id: TEAMTAAK, ag_item_id: TAAK, omschrijving: 'Montage', created_by: JAN, persoon_id: P_JAN, merk: 'nextgenmedia' }],
  clients: [{ id: KLANT, company_name: 'Atelier', contact_name: 'Els', email: adres('els'), owner_user_id: U(90), archived_at: null }],
  client_users: [{ client_id: KLANT, auth_user_id: U(91), email: adres('piet'), name: 'Piet', active: true }],
  opdrachten: [{ id: KAART, titel: 'Website', client_id: KLANT, klant_vrij: null, status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: [], created_at: straks(-5), verantwoordelijke: 'An' }],
  sales_calendar_connections: [{ id: AGENDA, name: 'An', status: 'connected', active: true, provider: 'google', signature_email: an.email, account_email: an.email, calendar_id: 'an' }],
  sales_pipelines: [{ id: U(88), key: 'nextgenmedia', name: 'NextGenMedia', default_calendar_id: AGENDA, ag_lijst_id: LIJST }, { id: U(89), key: 'nextgensolutions', name: 'NextGenSolutions', default_calendar_id: null, ag_lijst_id: LIJST }],
  klant_meetings: [{ id: MEETING, titel: 'Kennismaking', klant_naam: 'Atelier', client_id: KLANT, project_id: KAART, ag_lijst_id: LIJST, status: 'ingepland', starts_at: straks(3), ends_at: straks(3, 11), agenda_id: AGENDA, google_event_id: 'g1', google_calendar_id: 'an', google_status: 'ok', uitnodiging_status: 'mislukt', organisator_naam: 'An', organisator_email: an.email, created_by_email: an.email, deelnemers: [], klant_ontvangers: [{ naam: 'Els', email: adres('els') }], bedrijf: 'nextgenmedia', vorm: 'online', meet_url: 'https://meet.google.com/x' }],
  klant_meeting_herinneringen: [{ id: HERINNERING, meeting_id: null, afspraak_id: AFSPRAAK, status: 'mislukt', moment: '24u', gepland_voor: straks(1), ontvangers: [{ naam: 'Els', email: adres('els') }], verzend_sleutel: 'ka-1', created_at: straks(-1) }],
  sales_leads: [{ id: LEAD, sales_client_id: ORG, pipeline_id: U(88) }], email_messages: [{ id: U(73), kind: 'meeting_mail', status: 'sent', related_id: MEETING }],
  offertes: [{ id: U(74), client_id: KLANT, titel: 'Website', status: 'verstuurd', verstuurd_op: straks(-5) }, { id: U(75), client_id: KLANT, titel: 'Logo', status: 'geaccepteerd', geaccepteerd_op: straks(-1) }],
  sales_appointments: [{ id: AFSPRAAK, titel: 'Intro', status: 'scheduled', starts_at: straks(2), attendee_email: adres('els'), meet_url: 'https://meet.google.com/y', adres: null, pipeline_id: null, calendar_id: AGENDA }],
  shoot_briefings: [{ id: SHOOT, client_id: KLANT, titel: 'Reels', status: 'gepland', shoot_date: dag(5), start_time: '09:00', end_time: '12:00', location: 'Atelier', locaties: [], programma: [], betrokkenen: [{ naam: 'Els', email: adres('els') }], scripts: [{ id: SCRIPT, titel: 'Reel 1', tekst: 'Hook: hallo' }], versie: 1, briefing_pad: null, created_by: AN, created_at: straks(-2), updated_at: straks(-2) }],
  shoot_links: [{ id: U(92), shoot_id: SHOOT, email: adres('els') }], shoot_script_opnames: [{ shoot_id: SHOOT, script_id: SCRIPT, opgenomen_op: straks(-1), opgenomen_door: 'An' }],
  werkopdrachten: [{ id: WERK, titel: 'Montage', status: 'bezig', client_id: KLANT, opdracht_id: KAART, contract_id: U(93), bedrijf: 'nextgenmedia', verwijderd_op: null, deadline_op: null }],
  werkopdracht_mensen: [{ id: U(94), werkopdracht_id: WERK, personeel_id: DOSSIER, status: 'geaccepteerd' }],
  werkopdracht_bestanden: [{ id: BESTAND, werkopdracht_id: WERK, pad: 'x/plan.pdf', naam: 'plan.pdf', intern: false, verwijderd_op: null }],
  werkopdracht_fases: [{ id: FASE, werkopdracht_id: WERK, naam: 'Ruwe versie', volgorde: 0, klaar_op: null }],
  contracts: [{ id: U(93), title: 'Contract', status: 'signed', signed_at: straks(-3), client_id: KLANT, bedrijf: 'nextgenmedia' }],
  werkinstructies: [{ id: INSTRUCTIE, titel: 'Zo werken we', inhoud: 'Tekst', bedrijf: null, dienst_slug: null, rol_sjabloon: null, versie: 1, gearchiveerd_op: null, concept: false, soort: 'instructie' }],
  remote_apparaten: [{ id: LAPTOP, eigenaar_id: AN, naam: 'Mac van An', platform: 'mac', machine_hash: MACHINE, apparaat_user_id: null, remote_aan: true, vergrendeld: false, rechten: { scherm: true, invoer: true }, agent_versie: '1.0.0', laatst_gezien: new Date().toISOString(), ingetrokken_op: null, created_at: straks(-9) },
    { id: LAPTOP2, eigenaar_id: JAN, naam: 'Laptop van Jan', platform: 'mac', machine_hash: 'b'.repeat(64), apparaat_user_id: null, remote_aan: true, vergrendeld: false, rechten: { scherm: true, invoer: true }, agent_versie: '1.0.0', laatst_gezien: new Date().toISOString(), ingetrokken_op: null, created_at: straks(-9) }],
  remote_toegang: [{ apparaat_id: LAPTOP2, gebruiker_id: AN }],
  remote_koppelcodes: [{ code_hash: CODE_HASH, eigenaar_id: AN, verloopt_op: straks(1), gebruikt_op: straks(0), pogingen: 0, apparaat_id: LAPTOP }],
  remote_sessies: [{ id: SESSIE, apparaat_id: LAPTOP, gebruiker_id: JAN, gebruiker_naam: 'Jan', status: 'verbonden', created_at: new Date().toISOString(), verbonden_op: new Date().toISOString() }],
  freelancers: [{ id: PARTNER, user_id: AN, name: 'Partner', active: true }], freelancer_assignments: [{ id: OPDRACHT, freelancer_id: PARTNER, title: 'Montage', status: 'open', origin: 'admin', deal_type: 'fixed', payout: 100 }],
  ngs_deals: [{ id: DEAL, bedrijf: 'Atelier', verwijderd_op: null }], ngs_workflows: [{ id: WORKFLOW, naam: 'Offertes', project_id: PROJECT, verwijderd_op: null }], ngs_projecten: [{ id: PROJECT, client_id: KLANT }],
  opleveringen: [{ id: OPLEVERING, titel: 'Aftermovie', bedrijf: 'nextgenmedia', client_id: KLANT, max_revisies: 2, gearchiveerd_op: null, updated_at: straks(-1) }],
  oplevering_versies: [{ id: VERSIE, oplevering_id: OPLEVERING, nummer: 1, is_finaal: false, gepubliceerd_op: straks(-1), verloopt_op: straks(3), verwijderd_op: null }], oplevering_feedback: [{ oplevering_id: OPLEVERING, versie_id: VERSIE, soort: 'revisie', created_at: straks(-1) }],
})

/** De lezing die niet lukt: een tabel, of "tabel?stuk van de vraag" voor net die ene vraag. `login`: Supabase Auth, `opslag`: de bestanden. */
let kapot: string | null = null
const mis = (naam: string) => kapot === naam
const loginFout = { message: STORING, status: 500 }, hapert = { data: null, error: { message: STORING, statusCode: '500' } }
hapering.bij = null
const bank: any = createAdminSupabaseClient()
const logins = () => [an, jan].map((u) => ({ ...u, user_metadata: { ...u.user_metadata, personeel_id: DOSSIER } }))
bank.auth.admin = {
  getUserById: async (id: string) => (mis('login') ? { data: { user: null }, error: loginFout } : { data: { user: logins().find((u) => u.id === id) ?? null }, error: null }),
  listUsers: async () => (mis('login') ? { data: { users: [] }, error: loginFout } : { data: { users: logins() }, error: null }),
  updateUserById: async () => { hapering.gedaan.push('login.wijzig'); return { data: {}, error: null } }, deleteUser: async () => { hapering.gedaan.push('login.weg'); return { data: {}, error: null } }, createUser: async () => { hapering.gedaan.push('login.nieuw'); return { data: { user: { id: U(99) } }, error: null } },
}
bank.storage = { from: () => ({
  createSignedUrl: async () => (mis('opslag') ? hapert : { data: { signedUrl: 'https://opslag.test/x' }, error: null }), createSignedUrls: async (p: string[]) => ({ data: p.map((path) => ({ path, signedUrl: `https://opslag.test/${path}` })), error: null }),
  list: async () => ({ data: [{ name: 'nieuw.pdf', metadata: { size: 10 } }], error: null }), remove: async () => { hapering.gedaan.push('opslag.weg'); return { data: [], error: null } }, download: async () => (mis('opslag') ? hapert : { data: new Blob(['yml']), error: null }),
}) }
bank.rpc = async (naam: string) => (mis(naam) ? { data: null, error: { message: STORING } } : { data: true, error: null })
const eigenClient = { auth: { getUser: async () => ({ data: { user: ik } }) }, from: (t: string) => bank.from(t) }

const NEP: Record<string, any> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => bank, createClient: async () => eigenClient, getSessionUser: async () => ik, requireStaff: async () => ik, requireAdmin: async () => ik,
    getUserRole: async () => (ik === an ? 'admin' : undefined), getStaffRow: async () => (ik === an ? null : { id: STAFF, active: true, permissions: ['remote'], bedrijven: vast ? [vast] : [] }), isActiveStaff: async () => true,
    insertResilient: async (a: any, t: string, rij: Rij) => a.from(t).insert(rij).select('id').single(),
  },
  '@/lib/instellingen/laden': { magIk: async () => persoon(), leesPersoon: async () => persoon(), leesInstellingen: async () => ({ werking: STANDAARD_WERKING }), bewaarInstelling: async () => ({ oud: null }) },
  '@/lib/instellingen/api': { eisBeheer: async () => ({ ok: true, persoon: persoon() }), eisHoofdbeheerder: async () => ({ ok: true, persoon: persoon() }) },
  '@/lib/instellingen/edge': { vergeetInstellingenCache: () => undefined },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => vast, klantenVoor: async () => null, klantenVanBedrijf: async () => new Set(), magKaartZien: async () => true, magKlantZien: async () => true, magKlantKoppelen: async () => false, magMeetingZien: async () => true },
  '@/lib/bedrijven/weergave': { leesBedrijfFilter: async () => 'alles' },
  '@/lib/meetings/rechten': { plannerRechten: async () => { const r = { bekijken: true, toevoegen: true, aanpassen: true }; return { persoon: persoon(), meetings: r, verkoop: r } } },
  '@/lib/meetings/kalender-server': { kalenderData: async (_a: unknown, o: Rij) => ({ agendaId: o.agendaId }), controleerConflicten: async () => ({ lijst: [], betrouwbaar: true }) },
  '@/lib/meetings/klantboeking-server': { leesKbInstellingen: async () => ({}), BoekingFout: class extends Error {} },
  '@/lib/meetings/afzender': { controleerAfzender: async () => ({ ok: true, van: 'NextGenMedia' }) },
  '@/lib/sales/google-calendar': { werkMeetingEventBij: async () => { buiten.push('google'); return {} }, googleConfigured: () => true, maakMeetingEvent: async () => { buiten.push('google'); return { eventId: 'g2', calendarId: 'an', meetUrl: 'https://meet.google.com/z', meetStatus: 'ok', geannuleerd: false, genodigden: [], gsmMelding: 15 } } },
  '@/lib/sales/service': { getOrCreateSalesOrg: async () => ({ id: ORG, name: 'NextGen', timezone: 'Europe/Brussels' }) }, '@/lib/sales/pipelines': { listPipelines: async () => [] },
  '@/lib/sales/afscherming-server': { vasteVerkoop: async () => ({}), magAfspraak: () => true },
  '@/lib/bellijsten/server': { leadVoorMeeting: async () => null },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
  '@/lib/email': { EMAIL_FROM: 'NextGenMedia', baseUrl: () => 'https://app.test', resendKeyFor: () => 'x', defaultFromFor: () => null, sendEmail: async (m: Rij) => { buiten.push(`mail:${m.subject}`); return { ok: true, id: 'm' } }, sendEmailMetAfzenderTerugval: async (m: Rij) => { buiten.push(`mail:${m.subject}`); return { ok: true, id: 'm' } } },
  '@/lib/twofa/server': { tweedeStapVoltooid: async () => true, huidigeSessie: async () => ({ user: ik, sessionId: 's' }), accountRol: async () => 'admin', maakKern: () => ({}), markeerSessie: async () => undefined, wachtwoordKlopt: async () => true },
  '@/lib/twofa/route': { eigenAccount: async () => ({ ok: true, kern: {}, rol: 'admin', sessie: { user: ik } }), csrfFout: () => null, logSecurity: async () => undefined },
  '@/lib/twofa/kern': { controleerFactor: async () => ({ ok: true, methode: 'app' }) },
  '@/lib/rate-limit': { clientIp: () => '1', rateLimitKijk: async () => true, reserveerPoging: async () => 'plek', geefPogingVrij: async () => undefined, rateLimit: async () => true },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/clickup': { listClickupMembers: async () => [], CLICKUP_UIT: true },
  '@/lib/sales/lead-taken-server': { taakAfvinken: async () => ({ omschrijving: 'Montage' }), LeadTaakFout: class extends Error {} },
  '@/lib/agenda/personen-server': { persoonVanGebruiker: async (_a: unknown, id: string) => ({ id: id === AN ? P_AN : P_JAN, naam: 'An Voorbeeld', email: null }) },
  '@/lib/agenda/reistijd-server': { metReistijd: async (_a: unknown, items: unknown[]) => ({ items, teBerekenen: [] }) },
  'next/cache': { revalidatePath: () => undefined }, '@vercel/functions': { waitUntil: () => undefined }, 'next/navigation': { redirect: (u: string) => { throw new Error(`doorgestuurd naar ${u}`) }, usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }, 'next/headers': { cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() },
}
vervang(Object.fromEntries(Object.entries(NEP).map(([naam, doel]) => [naam, new Proxy(doel, { get: (d, k) => (k in d ? d[k as string] : k === '__esModule' || typeof k === 'symbol' ? undefined : async () => null) })])))

const lib = (pad: string) => require(`../lib/${pad}`)
/** Een echte route aanspreken; een antwoord met een fout wordt een fout. */
async function route(pad: string, methode: string, o: { zoek?: string; body?: unknown; id?: string } = {}): Promise<any> {
  const body = o.body === undefined ? undefined : o.body instanceof FormData ? o.body : JSON.stringify(o.body)
  const r: Response = await require(`../app/api/${pad}/route`)[methode](new NextRequest(`https://app.test/api${o.zoek ?? ''}`, { method: methode, body }), { params: Object.assign(Promise.resolve({ id: o.id, token: o.id }), { id: o.id, token: o.id }) })
  const j = await r.json().catch(() => ({}))
  if (r.status >= 400) throw new Error(j.error ?? `antwoord ${r.status}`)
  return j
}
const pagina = async (pad: string, zoek: Rij = {}) => require(`../app/${pad}/page`).default({ searchParams: zoek })
const zet = (tabellen: Record<string, Rij[]>) => { for (const [t, r] of Object.entries(tabellen)) db.tabellen[t] = r }
const ikke = () => ({ userId: AN, isAdmin: true, naam: 'An Voorbeeld', email: an.email })
const janDaar = () => ({ userId: JAN, isAdmin: false, naam: 'Jan Peeters', email: jan.email })
const kijker = (o: Rij = {}) => ({ persoonId: P_AN, userId: AN, naam: 'An', isAdmin: true, vast: null, emails: [an.email], ...o })
const remoteIk = { id: AN, email: an.email, admin: true, naam: 'An Voorbeeld' }
const alsJan = <T>(f: () => Promise<T>) => () => { ik = jan; return f() }
const door = { userId: AN, email: an.email }
const mailInvoer = { aan: adres('els'), to_email: adres('els'), onderwerp: 'Dag', subject: 'Dag', tekst: 'Hallo', body: 'Hallo', verzend_sleutel: 'sleutel-123' }
const meetingInvoer = { aanvraag_sleutel: U(95), titel: 'Overleg', dag: dag(4), uur: '10:00', duur_minuten: 30, klant_ontvangers: [{ email: adres('els') }], deelnemers: [], vorm: 'online', agenda_id: AGENDA }
const verschuiving = { reden: 'De klant is op reis', oplossing: 'We doen het samen', nieuwe_deadline: straks(6) }
const werkAchter = async (soort: string, ref: string) => { const c = await lib('team/nakijken-server').controleUitRef(bank, soort, ref); assert.ok(c, ref); return c }

const RIJEN: [naam: string, lezingen: string[], roep: () => Promise<unknown>][] = [
  // Medewerkers, rollen en inloggen
  ['vertrek van een medewerker', ['staff_members', 'login', 'ag_personen', 'onboarding_stappen', 'personeel', 'ag_ical_links', 'personeel_sessies'], () => lib('team/rollen-server').offboardingVan(bank, STAFF)],
  ['uren van studenten', ['personeel', 'personeel_sessies'], () => lib('team/rollen-server').studentenStand(bank)],
  ['mijn onboarding', ['staff_members', 'onboarding_stappen'], alsJan(() => route('admin/account/onboarding', 'GET'))],
  ['onboarding van een medewerker', ['onboarding_stappen'], () => route('admin/instellingen/medewerkers/[id]/onboarding', 'GET', { id: STAFF })],
  ['lijst van medewerkers', ['login_settings', 'user_totp', 'login'], () => lib('instellingen/medewerkers-server').lijstMedewerkers()],
  ['werknemers', ['staff_members'], () => route('admin/staff', 'GET')],
  ['team in de klantapp', ['personeel', 'sales_calendar_connections', 'app_settings'], () => route('admin/instellingen/team', 'GET')],
  ['inlogbeveiliging', ['user_roles', 'staff_members', 'login_settings', 'user_totp', 'login'], () => route('admin/login-settings', 'GET')],
  ['tweestapsverificatie van een collega', ['user_roles', 'staff_members'], () => route('admin/login-settings/2fa', 'POST', { body: { actie: 'aanzetten', authUserId: JAN } })],
  ['mijn tweestapsverificatie', ['user_totp', 'user_herstelcodes'], () => route('auth/2fa/status', 'GET')],
  ['tweede stap bij het inloggen', ['user_totp'], () => route('auth/2fa/verify', 'POST', { body: { code: '123456' } })],
  ['klantaccount bij het inloggen', ['clients', 'client_users'], () => lib('twofa/server').klantAccount(U(91))],
  // Agenda
  ['personen in de agenda', ['ag_personen'], () => lib('agenda/server').laadPersonen(bank)],
  ['labels in de agenda', ['ag_labels'], () => lib('agenda/server').laadLabels(bank)],
  ['wat iemand ziet die aan één bedrijf vastzit', ['sales_pipelines'], () => lib('agenda/server').laadZicht(bank, kijker({ isAdmin: false, vast: 'nextgenmedia' }))],
  ['meetings in de agenda', ['klant_meetings'], () => lib('agenda/server').meetingsInBereik(bank, straks(-1), straks(9), new Map())],
  ['documenten en bestanden in de mappen', ['ag_docs', 'ag_bestanden'], async () => lib('agenda/server').boomVoor(bank, await lib('agenda/server').laadZicht(bank, kijker()))],
  ['keren van een reeks', ['ag_items'], async () => lib('agenda/team-server').reeksenInBereik(bank, await lib('agenda/server').laadZicht(bank, kijker()), straks(-1), straks(9))],
  ['eigen deadlines', ['ag_items', 'ag_toegewezen'], () => lib('agenda/deadlines-server').mijnDeadlines(bank, AN)],
  ['eigen taken', ['ag_toegewezen'], () => lib('agenda/mijn-taken-server').mijnTaken(bank, AN)],
  ['waar een eigen taak bij hoort', ['ag_lijsten', 'uitvoering_kaarten'], () => { (rijen('ag_toegewezen')[0].ag_items as Rij).bron_ref = `project:${KAART}:1`; return lib('agenda/mijn-taken-server').mijnTaken(bank, AN) }],
  ['een taak in de Pipeline zetten', ['ag_toegewezen'], () => lib('agenda/pipeline-server').koppelItemAanKaart(bank, { itemId: TAAK, opdrachtId: KAART, door: { id: AN, email: an.email, naam: 'An' } })],
  ['pad van een lijst', ['ag_lijsten'], () => lib('agenda/lijst-koppeling').lijstPad(bank, LIJST)],
  ['agenda: mappen en keuzelijsten', ['clients'], () => route('admin/agenda', 'GET', { zoek: '?boom=1' })],
  ['agenda: een week', ['ag_personen?email=not.is.null'], () => route('admin/agenda', 'GET', { zoek: `?van=${straks(-1)}&tot=${straks(2)}` })],
  ['agenda: een taak openen', ['ag_items?&id=eq.', 'ag_items?&parent_id=eq.', 'ag_bijlagen', 'ag_docs'], () => route('admin/agenda', 'GET', { zoek: `?item=${TAAK}` })],
  ['agenda: afgevinkt', ['ag_items'], () => route('admin/agenda', 'GET', { zoek: '?klaar=1' })],
  ['agenda: prullenbak', ['ag_items', 'ag_docs', 'ag_bestanden'], () => route('admin/agenda', 'GET', { zoek: '?prullenbak=1' })],
  ['agenda: uitnodigingen uit de mail', ['ag_mail_voorstellen'], () => route('admin/agenda', 'GET', { zoek: '?mail=1' })],
  ['agenda: zoeken', ['ag_items'], () => route('admin/agenda', 'GET', { zoek: '?zoek=mont' })],
  ['agenda: een bestand openen', ['ag_bestanden'], () => route('admin/agenda', 'GET', { zoek: `?bestand=${BESTAND}` })],
  ['agenda: een taak aanpassen waar je op staat', ['ag_toegewezen'], alsJan(() => { Object.assign(rijen('ag_items')[0], { prive: true }); rijen('ag_toegewezen')[0].persoon_id = P_JAN; return route('admin/agenda', 'POST', { body: { actie: 'item.wijzig', id: TAAK, titel: 'Montage 2' } }) })],
  ['agenda: taken verplaatsen', ['ag_items', 'ag_toegewezen'], () => route('admin/agenda', 'POST', { body: { actie: 'item.verplaats', wijzigingen: [{ id: TAAK, deadline_op: straks(1) }] } })],
  ['agenda: een bestand bewaren', ['ag_bestanden'], () => route('admin/agenda', 'POST', { body: { actie: 'bestand.bewaar', soort: 'lijst', id: LIJST, pad: `bestanden/${U(97)}/nieuw.pdf` } })],
  ['agenda: een shoot afvinken waar je bij bent', ['shoot_briefings?select=created_by'], alsJan(() => { vast = 'nextgensolutions'; rijen('shoot_briefings')[0].created_by = JAN; return route('admin/agenda', 'POST', { body: { actie: 'shoot.klaar', id: SHOOT, klaar: true } }) })],
  ['takenlijst als pdf', ['ag_personen', 'ag_labels', 'klant_meetings', 'shoot_briefings', 'ag_reeksen'], () => route('admin/agenda/print', 'GET', { zoek: `?dag=${dag(0)}` })],
  ['verschillen met ClickUp', ['ag_items', 'ag_toegewezen'], () => { rijen('ag_items')[0].clickup_verschil_op = straks(-1); return route('admin/agenda/team', 'GET', { zoek: '?verschillen=1' }) }],
  ['een verschil met ClickUp overnemen', ['ag_items', 'ag_toegewezen'], () => { rijen('ag_items')[0].clickup_verschil = { bijgewerkt: straks(-1), titel: 'Montage 3', status: 'open' }; return route('admin/agenda/team', 'POST', { body: { actie: 'verschil.overnemen', id: TAAK } }) }],
  ['agenda-abonnement', ['ag_reeksen', 'ag_items?reeks_id=in.'], () => route('agenda/ical/[token]', 'GET', { id: ICAL })],
  // Meetings
  ['Meeting Inplanner vanuit een lead of een afspraak', ['sales_leads', 'sales_appointments'], () => pagina('admin/meetings', { lead: LEAD, afspraak: AFSPRAAK })],
  ['meeting inplannen: de keuzes', ['clients', 'client_users', 'opdrachten', 'sales_calendar_connections', 'sales_pipelines'], () => route('admin/meetings', 'GET', { zoek: '?opties=1' })],
  ['lijst van meetings', ['sales_appointments'], () => route('admin/meetings', 'GET')],
  ['meeting inplannen', ['klant_meetings?aanvraag_sleutel=eq.', 'ngs_workflows?select=project_id', 'ngs_projecten'], () => route('admin/meetings', 'POST', { body: { ...meetingInvoer, client_id: KLANT, ngs_workflow_id: WORKFLOW } })],
  ['een meeting openen', ['klant_meeting_herinneringen', 'clients', 'opdrachten', 'email_messages'], () => route('admin/meetings/[id]', 'GET', { id: MEETING })],
  ['Calendar opent op je eigen agenda', ['sales_calendar_connections'], () => route('admin/meetings/kalender', 'GET', { zoek: `?van=${Date.now()}&tot=${Date.now() + 864e5}` })],
  ['klantboekingen instellen', ['sales_calendar_connections'], () => route('admin/meetings/klantboeking', 'GET')],
  ['mail aan de deelnemers', ['email_messages'], () => lib('meetings/meeting-mail-server').verstuurMeetingMail(bank, rijen('klant_meetings')[0], mailInvoer, door)],
  ['contactregel op komende meetings', ['klant_meetings'], () => lib('meetings/server').contactregelOpKomendeMeetings(bank, { toepassen: true })],
  ['een mislukte herinnering opnieuw sturen', ['klant_meeting_herinneringen'], () => lib('meetings/server').afspraakHerinneringOpnieuw(bank, AFSPRAAK)],
  // Personeel
  ['personeel: overzicht', ['personeel_sessies', 'personeel_planning', 'personeel_beschikbaarheid'], () => route('admin/personeel', 'GET')],
  ['personeel: een dossier', ['personeel_documenten', 'personeel_sessies', 'personeel_planning', 'personeel_beschikbaarheid', 'personeel_audit', 'personeel_kostenposten'], () => route('admin/personeel/[id]', 'GET', { id: DOSSIER })],
  ['personeel: een dossier verwijderen', ['login'], () => { zet({ staff_members: [], personeel_sessies: [], een_op_een: [], personeel_afwezigheid: [], werkopdracht_mensen: [] }); return route('admin/personeel/[id]', 'DELETE', { id: DOSSIER, body: { bevestig_naam: 'jan peeters' } }) }],
  ['personeel: een foto weghalen', ['personeel'], () => route('admin/personeel/[id]/foto', 'DELETE', { id: DOSSIER })],
  ['personeel: een login koppelen', ['personeel?auth_user_id=eq.'], () => { rijen('personeel')[0].auth_user_id = null; return route('admin/personeel/[id]/account', 'POST', { id: DOSSIER, body: { actie: 'koppelen', email: jan.email } }) }],
  ['personeel: 1-op-1\'s', ['een_op_een'], () => route('admin/personeel/[id]/een-op-een', 'GET', { id: DOSSIER })],
  ['personeel: een bestand bij een werkverslag', ['opslag'], () => route('admin/personeel/bestand', 'GET', { zoek: `?pad=${DOSSIER}/sessies/verslag.pdf` })],
  ['mijn werk: een eigen bestand openen', ['opslag'], alsJan(() => route('team/bestand', 'GET', { zoek: `?pad=${DOSSIER}/sessies/verslag.pdf` }))],
  ['personeel: planning', ['personeel_planning', 'personeel_beschikbaarheid', 'personeel', 'clients', 'opdrachten'], () => route('admin/personeel/planning', 'GET')],
  ['personeel: meldingen', ['personeel_meldingen'], () => route('admin/personeel/meldingen', 'GET')],
  ['mijn werk: het begin', ['personeel_sessies?status=eq.actief', 'personeel_sessies?status=neq.actief', 'personeel_planning', 'personeel_meldingen', 'clients'], alsJan(() => route('team/me', 'GET'))],
  ['mijn werk: meldingen', ['personeel_meldingen'], alsJan(() => route('team/meldingen', 'GET'))],
  ['mijn werk: planning en beschikbaarheid', ['personeel_planning', 'personeel_beschikbaarheid', 'clients', 'opdrachten'], alsJan(() => route('team/planning', 'GET'))],
  ['personeelskost van een maand', ['personeel', 'personeel_kostenposten', 'cost_entries'], () => lib('personeel/server').herboekMaand(bank, DOSSIER, dag(0).slice(0, 7), null, 'test')],
  ['werkinstructies', ['diensten_catalogus', 'werkinstructie_gelezen?naam'], () => route('admin/werkinstructies', 'GET')],
  ['werkinstructies van een medewerker', ['staff_members'], alsJan(() => route('admin/werkinstructies', 'GET'))],
  ['eerdere versies van een werkinstructie', ['werkinstructie_versies'], () => route('admin/werkinstructies', 'GET', { zoek: `?versies=${INSTRUCTIE}` })],
  // Partners en taken
  ['partner: een opdracht voorstellen', ['freelancers'], () => route('partner/assignments', 'POST', { body: { title: 'Lead', deal_type: 'commission' } })],
  ['partner: een opdracht aanvaarden', ['freelancers', 'freelancer_assignments'], () => route('partner/assignments', 'PATCH', { body: { id: OPDRACHT, status: 'in_progress' } })],
  ['partner: een betaling melden', ['freelancers'], () => { const f = new FormData(); f.set('direction', 'we_pay_partner'); f.set('amount', '100'); return route('partner/payments', 'POST', { body: f }) }],
  ['een taak afvinken als je aan één bedrijf vastzit', ['team_taken'], alsJan(() => { vast = 'nextgenmedia'; return route('admin/taken', 'PATCH', { body: { taak_id: TEAMTAAK, soort: 'team', actie: 'af' } }) })],
  // Laptops
  ['laptop koppelen: de installer', ['app_settings'], () => pagina('admin/remote/koppelen')],
  ['laptops: wie toegang kan krijgen', ['user_roles', 'staff_members'], () => lib('remote/server').teamLeden(bank)],
  ['laptops: overzicht', ['remote_toegang?gebruiker_id=eq.', 'remote_apparaten', 'remote_sessies', 'remote_toegang?apparaat_id=in.'], () => lib('remote/server').laadOverzicht(bank, remoteIk)],
  ['laptops: sessies', ['remote_sessies'], () => lib('remote/server').sessieGeschiedenis(bank, remoteIk, LAPTOP)],
  ['laptops: is de code gebruikt?', ['remote_koppelcodes', 'remote_apparaten'], () => lib('remote/server').koppelcodeStand(bank, remoteIk, CODE_HASH.slice(0, 24))],
  ['laptops: koppelen', ['remote_koppelcodes', 'remote_is_team', 'remote_apparaten'], () => { rijen('remote_koppelcodes')[0].gebruikt_op = null; return lib('remote/server').koppel(bank, { code: CODE, naam: 'Nieuwe Mac', platform: 'mac', os_versie: '15', agent_versie: '1.0.0', schermen: [], machine_id: 'c'.repeat(64) }, null) }],
  ['laptops: overnemen', ['remote_toegang', 'remote_sessies'], () => lib('remote/server').startSessie(bank, remoteIk, LAPTOP2, null)],
  ['laptops: een sessie op je laptop stoppen', ['remote_apparaten'], () => lib('remote/server').stopSessie(bank, remoteIk, SESSIE, 'gestopt_eigenaar', null)],
  ['laptops: installer', ['app_settings'], () => lib('remote/server').downloadLink(bank, remoteIk, 'mac', null)],
  ['laptops: update', ['app_settings'], () => lib('remote/server').updateBestand(bank, 'latest-mac.yml')],
  // Verlof, nakijken en afspraken
  ['wie beslist er', ['ag_personen'], () => lib('team/medewerkers-server').wieBenIk(bank, { userId: AN, isAdmin: true, naam: null, email: an.email })],
  ['te beslissen', ['user_roles', 'ag_personen', 'personeel_afwezigheid', 'nakijk_aanvragen?status=eq.wacht', 'nakijk_aanvragen?status=eq.goedgekeurd', 'nakijk_terugzettingen', 'gebroken_afspraken?status=eq.geregistreerd', 'gebroken_afspraken?select=ref', 'personeel', 'ag_items', 'ag_gemiste_deadlines', 'ritme_weekoverleg', 'team_taken'], () => lib('team/medewerkers-server').teBeslissen(bank, ikke())],
  ['werking in het dossier', ['user_roles', 'ag_personen', 'personeel_afwezigheid', 'een_op_een', 'een_op_een_punten', 'staff_members', 'nakijk_aanvragen', 'nakijk_terugzettingen', 'gebroken_afspraken', 'ag_reeksen'], () => lib('team/medewerkers-server').dossierWerking(bank, ikke(), DOSSIER)],
  ['mijn werking', ['nakijk_aanvragen?status=eq.goedgekeurd', 'nakijk_aanvragen?limit=30', 'nakijk_terugzettingen', 'gebroken_afspraken', 'personeel'], () => lib('team/medewerkers-server').mijnWerking(bank, janDaar())],
  ['mijn verlof', ['personeel_afwezigheid'], () => lib('team/medewerkers-server').mijnVerlof(bank, { id: DOSSIER })],
  ['vast gesprek instellen', ['ag_personen'], () => lib('team/medewerkers-server').zetVastGesprek(bank, ikke(), { personeel: DOSSIER, dag: 2, van: '10:00', duur_min: 30, interval_weken: 2 })],
  ['wie verlof goedkeurt', ['user_roles', 'ag_personen'], () => lib('team/medewerkers-server').zetDossier(bank, ikke(), { personeel: DOSSIER, verlof_goedkeurder: AN })],
  ['iets ter controle zetten', ['nakijk_aanvragen'], () => lib('team/medewerkers-server').vraagControle(bank, janDaar(), { soort: 'media_content', ref: 'content:nieuw', titel: 'Kalender', href: null })],
  ['een belofte verschuiven', ['ritme_weekoverleg'], () => lib('team/medewerkers-server').verschuifDeadline(bank, ikke(), { soort: 'overleg', week: dag(0), id: 'a1', ...verschuiving })],
  ['een deadline verschuiven', ['team_taken', 'ag_personen', 'ag_toegewezen'], () => { rijen('ag_items')[0].deadline_op = straks(2); rijen('ag_toegewezen')[0].persoon_id = P_JAN; return lib('team/medewerkers-server').verschuifDeadline(bank, janDaar(), { soort: 'team_taak', id: TEAMTAAK, ...verschuiving }) }],
  ['gebroken afspraken in het weekoverleg', ['user_roles', 'ag_personen', 'gebroken_afspraken'], () => lib('team/medewerkers-server').gebrokenVennoten(bank)],
  ['content ter controle', ['clients'], () => werkAchter('media_content', `content:${KLANT}:2027-01`)],
  ['auditrapport ter controle', ['ngs_deals'], () => werkAchter('solutions_audit', `audit:${DEAL}`)],
  ['workflow ter controle', ['ngs_workflows'], () => werkAchter('solutions_oplevering', `workflow:${WORKFLOW}`)],
  ['oplevering ter controle', ['oplevering_versies', 'opleveringen'], () => werkAchter('media_oplevering', `oplevering:${VERSIE}`)],
  ['vast moment van het weekoverleg', ['app_settings', 'ag_personen'], () => lib('ritme/server').zetVastMoment(bank, ikke())],
  // Shoots
  ['shoots in de planner', ['shoot_links'], () => lib('shoots/server').laadShoots(bank, { van: dag(0) })],
  ['een shoot openen', ['clients', 'shoot_script_opnames'], () => lib('shoots/server').laadShoot(bank, SHOOT)],
  ['een shoot bewaren', ['shoot_briefings'], () => lib('shoots/server').bewaarShoot(bank, SHOOT, { client_id: KLANT, versie: 1, plan: { titel: 'Reels', datum: dag(5), status: 'gepland' } }, door)],
  ['een shoot verwijderen', ['shoot_briefings'], () => lib('shoots/server').verwijderShoot(bank, SHOOT)],
  ['team bij een shoot', ['personeel', 'ag_personen'], () => lib('shoots/server').teamLijst(bank)],
  ['voorgestelde ploeg bij een shoot', ['personeel', 'ag_personen'], () => lib('shoots/server').ploegInfo(bank)],
  ['het document bij een briefing openen', ['opslag'], () => lib('shoots/server').bekijkLink(bank, `briefing/${U(97)}/plan.pdf`)],
  ['het document bij een briefing laten lezen', ['opslag'], () => lib('shoots/server').leesBriefing(bank, `briefing/${U(97)}/plan.pdf`)],
  ['een shootplan mailen', ['email_messages'], () => lib('shoots/server').verstuurMail(bank, SHOOT, mailInvoer, door)],
  // Werkopdrachten
  ['werkopdrachten: het bord', ['werkopdracht_mensen', 'werkopdracht_taken', 'werkopdracht_uren', 'personeel', 'werkopdracht_updates', 'clients', 'opdrachten'], () => lib('werkopdrachten/server').overzicht(bank)],
  ['een werkopdracht openen', ['werkopdracht_fases', 'werkopdracht_taken', 'werkopdracht_bestanden', 'werkopdracht_uren', 'werkopdracht_events', 'clients', 'opdrachten', 'contracts', 'personeel', 'werkopdracht_updates'], () => lib('werkopdrachten/server').detail(bank, WERK)],
  ['een bestand van een werkopdracht openen', ['opslag'], () => lib('werkopdrachten/server').bestandUrl(bank, WERK, BESTAND, { soort: 'team', naam: 'An', userId: AN }, false)],
  ['een fase erbij', ['werkopdracht_fases'], () => lib('werkopdrachten/server').fase(bank, WERK, { fase_actie: 'nieuw', naam: 'Afwerking' }, { soort: 'team', naam: 'An', userId: AN })],
  ['een werkopdracht inspreken', ['personeel', 'clients'], () => { db.buiten = async () => { buiten.push('ai'); return new Response(JSON.stringify({ content: [{ text: '{"titel":"Montage van de aftermovie"}' }] })) }; return lib('werkopdrachten/inspreken-server').leesInspraak(bank, 'Jan maakt de montage van de aftermovie', 'An') }],
]

/** Elke keer opnieuw dezelfde week, en alles werkt. */
const begin = () => { opnieuw(); db.tabellen = wereld(); ik = an; vast = null; kapot = null; buiten = [] }
/** Vanaf nu lukt één lezing niet meer. */
function breek(lezing: string) {
  kapot = lezing
  const [tabel, deel = ''] = lezing.split('?')
  hapering.bij = (v) => (v.soort === 'lees' || v.soort === 'tel') && v.tabel === tabel && v.zoek.includes(deel)
}

for (const [naam, lezingen, roep] of RIJEN) {
  test(naam, async (t) => {
    begin()
    await roep()
    for (const lezing of lezingen) {
      await t.test(`${lezing} niet te lezen`, async () => {
        begin(); breek(lezing)
        await assert.rejects(async () => roep(), (e: Error) => {
          assert.match(e.message, /^$|timeout|Er ging iets mis|niet bereikbaar|kon(den)? (even )?niet|antwoord 503/)
          assert.doesNotMatch(e.message, /niet gevonden|bestaat niet/)
          return true
        })
        // Verlopen sessies van een laptop afsluiten en noteren dat een abonnement gelezen werd, gebeurt altijd eerst.
        assert.deepEqual([hapering.gedaan.filter((x) => !['remote_sessies.wijzig', 'ag_ical_links.wijzig'].includes(x)), buiten], [[], []], 'er is iets geschreven of vertrokken')
      })
    }
  })
}

test('een script afvinken: bewaard is bewaard, ook als de lijst daarna niet te lezen is', async () => {
  begin(); breek('shoot_script_opnames')
  assert.equal(await lib('shoots/server').vinkScript(bank, SHOOT, SCRIPT, true, 'An'), undefined)
  assert.deepEqual(hapering.gedaan, ['shoot_script_opnames.nieuw'])
})

test('mijn onboarding afvinken: idem, het scherm houdt zijn lijst', async () => {
  begin(); ik = jan; breek('onboarding_stappen')
  assert.deepEqual(await route('admin/account/onboarding', 'POST', { body: { stap: U(81), gedaan: true } }), { ok: true, stappen: null })
  assert.deepEqual(hapering.gedaan, ['onboarding_stappen.wijzig'])
})

test('Op te volgen en het belletje: niet te lezen is geen verkeerde regel, dat blok blijft die keer weg', async () => {
  const blokken = async (): Promise<string[]> => (await lib('notifications').buildOpvolging(['meetings', 'opleveringen', 'offertes'])).map((g: Rij) => g.key)
  const verkeerd: string[] = []
  for (const [blok, lezing] of [['meetings', 'sales_appointments'], ['meetings', 'email_messages'], ['opleveringen', 'oplevering_feedback'], ['offertes', 'offertes?status=eq.geaccepteerd']]) {
    begin(); assert.ok((await blokken()).includes(blok), blok)
    breek(lezing); if ((await blokken()).includes(blok)) verkeerd.push(lezing)
  }
  const geenMail = async () => (await lib('notifications').buildNotifications()).filter((m: Rij) => m.id === `meeting-geen-mail:${MEETING}`).length
  begin(); assert.equal(await geenMail(), 0)
  breek('email_messages'); if (await geenMail()) verkeerd.push('belletje: email_messages')
  begin(); db.tabellen.email_messages = []; assert.equal(await geenMail(), 1)
  assert.deepEqual(verkeerd, [])
})

test('een herinnering vertrekt niet zonder de gegevens van de agenda: de volgende ronde probeert opnieuw', async () => {
  begin(); const h = rijen('klant_meeting_herinneringen')[0]; h.status = 'gepland'; breek('sales_calendar_connections')
  assert.equal(await lib('meetings/server').verstuurHerinnering(bank, h), 'onzeker')
  assert.deepEqual([buiten, rijen('klant_meeting_herinneringen')[0].status], [[], 'gepland'])
  hapering.bij = null
  assert.equal(await lib('meetings/server').verstuurHerinnering(bank, h), 'verzonden')
  assert.equal(buiten.length, 1)
})

test('agenda: een klant lijkt nooit bij één bedrijf te horen omdat een lezing niet lukte', async () => {
  const bedrijf = async () => (await route('admin/agenda', 'GET', { zoek: '?boom=1' })).klantBedrijf
  begin(); assert.deepEqual(await bedrijf(), { [KLANT]: 'nextgenmedia' })
  begin(); rijen('contracts')[0].bedrijf = 'nextgensolutions'; breek('contracts')
  assert.deepEqual(await bedrijf(), {})
})

test('inloggen met een herstelcode: niet te tellen is nooit "je hebt er nog 0 over"', async () => {
  const over = () => lib('twofa/server').supabaseOpslag().aantalHerstelcodes(AN)
  begin(); assert.equal(await over(), 1)
  breek('user_herstelcodes'); assert.equal(await over(), null)
})

test('instellingen: een aantal dat niet te lezen is staat er niet, nooit "0 gekoppelde agenda\'s"', async () => {
  const google = async () => (await route('admin/instellingen/integraties', 'GET')).integraties.find((x: Rij) => x.key === 'google').details
  begin(); assert.deepEqual(await google(), ['1 gekoppelde agenda'])
  breek('sales_calendar_connections'); assert.deepEqual(await google(), [])
})
