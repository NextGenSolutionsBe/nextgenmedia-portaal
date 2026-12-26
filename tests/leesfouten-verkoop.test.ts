// Pipeline, Projecten, bellijsten, verkoop, NextGenSolutions, leads en mail-opvolging: antwoordt de databank even niet,
// dan is dat een fout. Nooit "nog niets", 0 of "niet gevonden", en er wordt niets bewaard of verstuurd op een leeg antwoord.
// Uitvoeren: npx tsx --test tests/leesfouten-verkoop.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [IK, KLANT, DEAL, PROJECT, WF, CARE, MAIL, ORG, MEDIA, LEAD, BEDRIJF, AGENDA, AFSPRAAK, SETTER, UUR, SCRIPT, ACTIVITEIT, KAART, BORDKAART, CONTRACT, FACTUUR, PERSOON, BIJLAGE, BELLEAD, BLAD, OFFERTE, MAILPROJECT] = Array.from({ length: 27 }, (_, i) => U(i + 1))
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

const begin = (): Record<string, any[]> => ({
  clients: [{ id: KLANT, company_name: 'Atelier', contact_name: 'Jan Peeters', email: adres('jan'), ngs_diensten: ['ai_software'] }],
  ngs_deals: [{ id: DEAL, bedrijf: 'Atelier', fase: 'won', client_id: KLANT, auditdag_op: dag(-9), rapport_afgerond_op: dag(-5), audit_notities: 'Veel overtypen' }],
  ngs_audit_processen: [{ id: U(31), deal_id: DEAL, naam: 'Offertes', betrokkenen: [{ naam: 'Jan', uren: 6 }], uren_per_week: 6, workflow_id: WF, volgorde: 1 }],
  ngs_projecten: [{ id: PROJECT, deal_id: DEAL, client_id: KLANT, titel: 'Atelier', fase: 'bouw', created_at: dag(-3), briefing_bevestigd_op: dag(-2) }],
  ngs_workflows: [{ id: WF, deal_id: DEAL, project_id: PROJECT, naam: 'Offertes', soort: 'tijd', fase: 'nazorg', volgorde: 1, prijs: 3000, nazorg_start_op: dag(-20), nazorg_calls: [], video_link: 'https://x.test/v' }],
  ngs_user_stories: [{ id: U(32), project_id: PROJECT, nummer: 1, titel: 'Story', status: 'klaar' }],
  ngs_care: [{ id: CARE, client_id: KLANT, project_id: PROJECT, naam: 'Offertebot', pakket: 'pro', status: 'actief' }],
  ngs_care_uren: [{ id: U(33), care_id: CARE, datum: dag(0).slice(0, 10), uren: 2 }],
  ag_personen: [{ id: U(34), user_id: IK, naam: 'Marco', actief: true }],
  klant_meetings: [{ id: U(35), ngs_workflow_id: WF, ngs_deal_id: DEAL, starts_at: dag(-1), titel: 'Call', status: 'gepland', bedrijf: 'nextgensolutions' }],
  email_messages: [{ id: MAIL, status: 'sent', kind: 'ngs_workflow', to_client_id: KLANT, to_email: adres('jan'), created_at: dag(-1) }],
  sales_clients: [{ id: ORG, name: 'Wij', status: 'active', timezone: 'Europe/Brussels', created_at: dag(-90) }],
  sales_pipelines: [{ id: MEDIA, sales_client_id: ORG, key: 'nextgenmedia', name: 'NextGenMedia', position: 0, reminder_enabled: true, reminder_from: adres('media') }, { id: U(41), sales_client_id: ORG, key: 'nextgensolutions', name: 'NextGenSolutions', position: 1, reminder_from: adres('solutions') }],
  sales_calendar_connections: [{ id: AGENDA, sales_client_id: ORG, name: 'Marco', provider: 'google', calendar_id: 'primary', active: true, pipeline_id: null }],
  sales_companies: [{ id: BEDRIJF, sales_client_id: ORG, name: 'Prospect', website: 'prospect.test', dedupe_key: 'web:prospect.test' }],
  sales_leads: [{ id: LEAD, sales_client_id: ORG, company_id: BEDRIJF, pipeline_id: MEDIA, stage_key: 'nieuw', sales_companies: { name: 'Prospect' }, sales_contacts: null }],
  sales_setters: [{ id: SETTER, sales_client_id: ORG, auth_user_id: IK, name: 'Marco', hourly_rate_cents: 2000, commission_pct: 10, active: true }],
  sales_appointments: [{ id: AFSPRAAK, sales_client_id: ORG, lead_id: LEAD, calendar_id: AGENDA, pipeline_id: MEDIA, setter_id: IK, setter_profile_id: SETTER, status: 'scheduled', starts_at: dag(2), ends_at: dag(2.02), created_at: dag(-1), attendee_email: adres('klant'), outcome: 'won', mail_hidden_at: null }],
  sales_time_entries: [{ id: UUR, setter_id: SETTER, started_at: dag(-1), ended_at: dag(-0.9), source: 'manual', note: null }],
  sales_scripts: [{ id: SCRIPT, sales_client_id: ORG, naam: 'Script', ruwe_tekst: 'Hallo', eigenaar_auth_id: IK }],
  sales_activiteiten: [{ id: ACTIVITEIT, lead_id: LEAD, medewerker_id: IK, type: 'telefoongesprek', notitie: 'Gebeld', afspraak_id: AFSPRAAK, created_at: dag(-1), verwijderd_op: null }],
  doorverwijzingen: [{ id: U(42), ngs_deal_id: DEAL, door_client_id: KLANT }],
  opdrachten: [{ id: KAART, titel: 'Website', status: 'bezig', client_id: KLANT, contract_id: CONTRACT, ngs_deal_id: DEAL, ngs_fase: 'won', merk: 'nextgensolutions', diensten: [], verantwoordelijke: 'Marco' }],
  uitvoering_kaarten: [{ id: BORDKAART, opdracht_id: KAART, client_id: KLANT, contract_id: CONTRACT, klant_naam: 'Atelier', titel: 'Website', bedrijf: 'nextgensolutions', soort: 'implementatie', fase: 'bouw', wie: ['Marco'], facturatie_soort: 'uren', uurtarief: 80, projectwaarde: null }],
  contracts: [{ id: CONTRACT, title: 'Overeenkomst', client_id: KLANT, bedrijf: 'nextgensolutions', status: 'signed', signed_at: dag(-1), contract_waarde_excl: 1000 }],
  invoices: [{ id: FACTUUR, description: 'Website: uren december', client_id: KLANT, contract_id: CONTRACT, voorstel_sleutel: `uren:${BORDKAART}:2026-12`, status: 'te_factureren', amount_excl: 80, invoice_date: '2026-12-31' }],
  project_uren: [{ id: U(43), kaart_id: BORDKAART, user_id: IK, personeel_id: PERSOON, wie_naam: 'Marco', datum: dag(0).slice(0, 10), minuten: 60, bron: 'hand', factureerbaar: true, factuur_id: FACTUUR }],
  personeel: [{ id: PERSOON, voornaam: 'Marco', actief: true, auth_user_id: IK }],
  werk_bijlagen: [{ id: BIJLAGE, kaart_id: BORDKAART, naam: 'Link', url: 'https://voorbeeld.test/x' }],
  ag_items: [{ id: U(44), titel: 'Taak', status: 'open', bron_ref: `project:${BORDKAART}:1` }],
  abm_lijsten: [{ id: U(45), naam: 'Lijst', bedrijf: 'nextgenmedia' }],
  abm_bedrijven: [{ id: BELLEAD, lijst_id: U(45), naam: 'Prospect', opdracht_id: KAART, client_id: KLANT }],
  bel_afspraak_links: [{ id: U(46), lead_id: BELLEAD, afzender_id: IK, verstuurd_op: dag(-1), onderwerp: 'Dag', ontvanger_email: adres('jan'), email_id: MAIL }],
  lead_bronnen: [{ id: BLAD, naam: 'Leads', bedrijf: 'nextgenmedia', actief: true }],
  offertes: [{ id: OFFERTE, titel: 'Voorstel website', client_id: KLANT, status: 'verstuurd', merk: 'nextgensolutions', bedrag_excl: 900, opdracht_id: null }],
  mail_projecten: [{ id: MAILPROJECT, status: 'voorstel', mailbox: 'x', ontvangen_op: dag(-1), client_id: KLANT, lopende_opdracht_id: KAART, titel: 'Nieuwe site', diensten: [] }],
  te_classificeren: [{ id: U(47), tabel: 'opdrachten', rij_id: KAART, veld: 'bedrijf', voorstel: 'nextgensolutions', aangemaakt_op: dag(-1) }],
})
const db = Object.assign(nepDatabank(begin()), { storage: { from: () => ({ list: async () => { const f = db.fout?.('opslag', 'select', ''); return f ? { data: null, error: { message: f } } : { data: [{ name: 'x.pdf' }], error: null } } }) }, rpc: () => db.from('rpc') }) as any
// Filters die deze databank niet kent en hier niets uitmaken.
const maak = db.from.bind(db)
db.from = (t: string) => { const q = maak(t); return Object.assign(q, { gt: q.gte, lt: q.lte, ilike: () => q, or: () => q }) }
const ik = { id: IK, email: adres('ik') }
const baas = { userId: IK, naam: 'Marco', email: ik.email, zaakvoerder: true }
const lead = { id: BELLEAD, naam: 'Prospect', email: adres('jan'), lijst: null }
let mails = 0, rol = 'admin'
const mail = async () => { mails++; return { ok: true, id: 'r1' } }
const nep: Record<string, any> = {
  'server-only': {}, react: { ...require('react'), cache: (f: unknown) => f }, '@vercel/functions': { waitUntil: () => {} }, 'next/cache': { revalidatePath: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, getSessionUser: async () => ik, requireAdmin: async () => ik, requireStaff: async () => ik, getUserRole: async () => rol, insertResilient: async (a: any, t: string, rij: any, o: any = {}) => a.from(t).insert(rij).select(o.select ?? 'id').single() },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }), leesPersoon: async () => ({ userId: IK, isAdmin: true, ...ik }), magIk: async () => ({ userId: IK, isAdmin: true, ...ik }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/sales/afscherming-server': { vasteVerkoop: async () => ({ vast: null, pipelineId: null }), magAfspraak: () => true, magLeadRij: async () => true, magLeadZien: async () => true, oudeVerkoopFout: async () => null },
  '@/lib/sales/google-calendar': { listCalendars: async () => [{ id: 'nieuw', summary: 'Nieuw', accessRole: 'owner' }], defaultBusyIds: () => [] },
  '@/lib/email': { baseUrl: () => 'https://app.test', EMAIL_FROM: adres('info'), SCHEDULE_HORIZON_MS: 72 * 3_600_000, RESTRICTED_KEY_HINT: 'x', resendKeyFor: () => 'k', getEmailStatus: async () => ({ event: null }), sendEmail: mail, sendEmailMetAfzenderTerugval: mail, cancelScheduledEmail: async () => ({ ok: true }) },
}
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (!(req in nep)) return origineel.call(this, req, ...rest)
  return new Proxy(nep[req], { get: (doel, k) => (k in doel ? doel[k] : k === '__esModule' ? undefined : async () => null) })
}
console.error = () => {}
process.env.BELMAIL_GEHEIM = 'test'

/** Wat er hapert: een tabel, "tabel|kolom" (vragen met die kolom), "tabel=kolommen" (enkel die vraag, met #3 enkel de derde) of "tabel:update". */
const haper = (wat: string) => {
  const [, tabel, soort = 'select', deel = '', kolom = '', keer] = wat.match(/^(\w+)(?::(\w+))?(?:([|=])([^#]*))?(?:#(\d))?$/)!
  let n = 0
  db.fout = (t: string, s: string, k: string) => (t === tabel && s === soort && (deel === '=' ? k === kolom : k.includes(kolom)) && (!keer || ++n === Number(keer)) ? 'canceling statement due to statement timeout' : undefined)
}
/** Een functie gooit de fout, een route antwoordt ermee. */
const doe = async (f: () => Promise<unknown>) => {
  for (const t of Object.keys(db.tabellen)) delete db.tabellen[t]
  Object.assign(db.tabellen, begin()); db.schrijf.length = 0; mails = 0; rol = 'admin'
  const r = await f()
  if (r instanceof Response && !r.ok) throw new Error((await r.json()).error)
  if ((r as any)?.ok === false && !(r instanceof Response)) throw new Error((r as any).error ?? (r as any).fout)
  return r
}
const lib = (pad: string) => require(`../lib/${pad}`)
/** Wie de vraag stelt, zit vast aan één bedrijf. */
const vast = (bedrijf: string) => { rol = 'staff'; db.tabellen.staff_members = [{ auth_user_id: IK, bedrijven: [bedrijf], active: true }] }
/** Een route: "GET pad?vraag" of "POST pad" met een inhoud; het id in het pad staat in [id]. */
const route = (wat: string, inhoud?: unknown, id = LEAD): Promise<Response> => {
  const [methode, adresje] = wat.split(' '), [pad, vraag = ''] = adresje.split('?')
  const req = new NextRequest(`https://app.test/x?${vraag}`, inhoud ? { method: methode, body: JSON.stringify(inhoud) } : { method: methode })
  return require(`../app/api/admin/${pad}/route`)[methode](req, { params: Promise.resolve({ id }) })
}

const RIJEN: [naam: string, tabellen: string[], doe: () => Promise<unknown>][] = [
  // NextGenSolutions
  ['het bord van de deals', ['ngs_deal_taken', 'klant_meetings'], () => lib('ngs/server').laadNgs(db, null)],
  ['de audits', ['ngs_deals', 'ngs_workflows'], () => lib('ngs/audit-server').auditLijst(db)],
  ['bespaard per workflow', ['ngs_deals', 'ngs_workflows', 'ngs_audit_processen'], () => lib('ngs/audit-server').gemiddeldPerWorkflow(db)],
  ['een Care', ['ngs_care_uren', 'ngs_care_support', 'ngs_care_checks'], () => lib('ngs/care-server').careDetail(db, CARE)],
  ['Care bij de klant', ['ngs_care', 'ngs_care_uren'], () => lib('ngs/care-server').klantCareStand(db, [CARE])],
  ['Levering', ['ngs_projecten', 'ngs_care', 'ngs_user_stories', 'clients'], () => lib('ngs/levering-server').laadLevering(db)],
  ['een leveringsproject', ['ngs_user_stories', 'ngs_deals', 'ngs_care', 'clients'], () => lib('ngs/levering-server').projectDetail(db, PROJECT)],
  ['briefing uit het rapport', ['ngs_audit_processen', 'ngs_workflows'], () => lib('ngs/levering-server').briefingUitRapportOvernemen(db, PROJECT, null)],
  ['rapport voor het voorstel', ['ngs_deals', 'ngs_audit_processen', 'ngs_workflows'], () => lib('ngs/levering-server').rapportTekstVoorAi(db, DEAL)],
  ['project van een deal', ['ngs_projecten'], () => lib('ngs/levering-server').projectVanDeal(db, DEAL)],
  ['user stories toevoegen', ['ngs_user_stories'], () => lib('ngs/levering-server').voegStoriesToe(db, PROJECT, [{ titel: 'Nieuw' }])],
  ['weekreview plannen', ['ag_personen'], () => lib('ngs/levering-server').planReview(db, PROJECT, { dag: 1, uur: '10:00' }, IK)],
  ['Solutions op de klantfiche', ['ngs_deals', 'ngs_projecten', 'ngs_care'], () => lib('ngs/levering-server').klantSolutions(db, KLANT)],
  ['Software in de klantapp', ['ngs_projecten', 'ngs_care', 'ngs_workflows'], () => lib('ngs/levering-server').portaalSolutions(db, KLANT)],
  ['workflows van een project', ['ngs_projecten', 'ngs_workflows', 'klant_meetings', 'ngs_deals'], () => lib('ngs/workflow-levering-server').workflowsVanProject(db, PROJECT)],
  ['workflow toevoegen', ['ngs_workflows'], () => lib('ngs/workflow-levering-server').nieuweWorkflow(db, PROJECT, 'Planning', null)],
  ['video gestuurd', ['email_messages', 'ngs_projecten'], () => lib('ngs/workflow-levering-server').workflowActie(db, { actie: 'wf.video_gestuurd', workflow: WF, email_id: MAIL }, null)],
  ['mail met de video', ['ngs_projecten', 'clients'], () => lib('ngs/workflow-levering-server').videoMailVoorstel(db, WF, null)],
  ['Levering in Op te volgen', ['klant_meetings', 'ngs_projecten'], () => lib('ngs/workflow-levering-server').leveringOpvolgen(db)],
  ['rapport bij de klant', ['ngs_rapport_links', 'ngs_workflows|klant_gekozen', 'ngs_deals|rapport_bestelbon'], () => lib('ngs/rapport-link-server').rapportAkkoord(db, DEAL)],
  ['mail met het rapport', ['ngs_workflows'], () => lib('ngs/rapport-link-server').rapportMailVoorstel(db, DEAL, null)],
  ['notities van een deal', ['ngs_deal_notities'], () => lib('ngs/server').notities(db, DEAL)],
  ['proces in het rapport', ['ngs_audit_processen|id'], () => { db.tabellen.ngs_deals[0].rapport_afgerond_op = null; return lib('ngs/audit-server').rapportActie(db, { actie: 'proces.nieuw', deal: DEAL, naam: 'Planning', betrokkenen: [{ naam: 'Jan', uren: 5 }] }, null) }],
  ['voorstel voor het rapport overnemen', ['ngs_audit_processen|id'], () => { db.tabellen.ngs_deals[0].rapport_afgerond_op = null; return lib('ngs/audit-server').rapportActie(db, { actie: 'voorstel.overnemen', deal: DEAL, processen: [{ naam: 'Planning', betrokkenen: [{ naam: 'Jan', uren: 5 }] }] }, null) }],
  ['project starten uit een deal', ['ngs_audit_processen', 'ngs_workflows'], () => { db.tabellen.ngs_projecten = []; return lib('ngs/levering-server').projectStarten(db, DEAL, null) }],
  ['rapport versturen', ['email_messages'], () => lib('ngs/rapport-link-server').verstuurRapportMail(db, DEAL, { to_email: adres('jan'), subject: 'Rapport', body: 'Dag', verzend_sleutel: U(99) }, { userId: IK, email: ik.email, naam: 'Marco' })],
  // Verkoop: agenda's, afspraken, herinneringen, leads, uren
  ['afspraak wijzigen', ['sales_appointments'], () => route('PATCH sales/appointments', { id: AFSPRAAK, notes: 'x' })],
  ['andere lead bij een afspraak', ['sales_leads'], () => route('PATCH sales/appointments', { id: AFSPRAAK, leadId: LEAD })],
  ['afspraak annuleren', ['sales_appointments'], () => route(`DELETE sales/appointments?id=${AFSPRAAK}`)],
  ['afloop vastleggen', ['sales_appointments'], () => route('POST sales/outcome', { appointmentId: AFSPRAAK, outcome: 'open' })],
  ['werkuren van een agenda', ['sales_calendar_connections'], () => route('POST sales/availability', { calendarId: AGENDA })],
  ['agenda afsplitsen', ['sales_calendar_connections|*', 'sales_calendar_connections|id, name, active'], () => route('POST sales/calendar/afsplitsen', { bronId: AGENDA, googleCalendarId: 'nieuw', naam: 'Marco' })],
  ['agenda hernoemen', ['sales_calendar_connections'], () => route('PATCH sales/calendar/agenda', { id: AGENDA, name: 'Marco' })],
  ['agenda loskoppelen', ['sales_calendar_connections'], () => { db.tabellen.sales_appointments = []; return route(`DELETE sales/calendar/agenda?id=${AGENDA}`) }],
  ["agenda's van Google", ['sales_calendar_connections'], () => route(`GET sales/calendar/calendars?connection=${AGENDA}`)],
  ['herinneringsmails', ['sales_appointments', 'sales_appointment_reminders'], () => route('GET sales/reminders')],
  ['herinnering tegenhouden', ['sales_appointments', 'sales_appointment_reminders'], () => route('POST sales/reminders/action', { action: 'cancel', appointmentId: AFSPRAAK })],
  ['herinneringen opschonen', ['sales_appointments', 'sales_appointment_reminders'], () => route('POST sales/reminders/action', { action: 'hide', appointmentId: AFSPRAAK })],
  ['herinnering inplannen', ['sales_appointment_reminders', 'sales_appointments', 'sales_clients=timezone', 'sales_calendar_connections'], () => lib('sales/reminders').scheduleReminderFor(AFSPRAAK)],
  ['herinnering verzetten', ['sales_appointment_reminders', 'sales_appointments', 'sales_clients=timezone', 'sales_calendar_connections'], () => lib('sales/reminders').rescheduleReminder(AFSPRAAK, Date.now() + 3_600_000)],
  ['herinnering intrekken', ['sales_appointment_reminders'], () => lib('sales/reminders').cancelReminderFor(AFSPRAAK)],
  ['herinneringen, de dagelijkse ronde', ['sales_appointments'], () => lib('sales/reminders').runSalesReminders()],
  ['leadfiche', ['sales_leads', 'sales_lead_events', 'sales_appointments'], () => route('GET sales/leads/[id]')],
  ['leadfiche bewaren', ['sales_companies'], () => route('PATCH sales/leads/[id]', { company: { city: 'Hasselt' } })],
  ['laatste controle van een lead', ['sales_lead_controle'], () => route('GET sales/leads/[id]/controle')],
  ['lead controleren', ['sales_leads'], () => route('POST sales/leads/[id]/controle', {})],
  ['lead kiezen', ['sales_leads'], () => route('GET sales/leads/keuzelijst')],
  ['lead zoeken', ['sales_companies', 'sales_contacts', 'sales_leads'], () => route('GET sales/leads/keuzelijst?q=pro')],
  ['gesprek noteren', ['sales_leads'], () => route('POST sales/activiteiten', { leadId: LEAD, type: 'telefoongesprek' })],
  ['gesprek aanpassen', ['sales_activiteiten'], () => route('PATCH sales/activiteiten/[id]', { notitie: 'Nog eens' }, ACTIVITEIT)],
  ['belscript aanpassen', ['sales_scripts'], () => route('PATCH sales/scripts', { id: SCRIPT, naam: 'Nieuw' })],
  ['belscript weg', ['sales_scripts'], () => route(`DELETE sales/scripts?id=${SCRIPT}`)],
  ['gewerkte uren', ['sales_time_entries'], () => route('GET sales/time')],
  ['uren aanpassen', ['sales_time_entries'], () => route('PATCH sales/time', { id: UUR, note: 'x' })],
  ['uren weg', ['sales_time_entries'], () => route(`DELETE sales/time?id=${UUR}`)],
  ['timer', ['sales_time_entries'], () => route('GET sales/timer')],
  ['koppeling met Harrie', ['harrie_tokens', 'harrie_instellingen', 'harrie_events', 'sales_leads', 'clients', 'kantoor_bedrijven'], () => route('GET sales/harrie')],
  ['setterprofiel', ['sales_setters'], () => lib('sales/setters').getOrCreateSetter(IK, 'Marco', null)],
  ['setters', ['sales_setters'], () => lib('sales/setters').listSetters()],
  ['kost van de setters', ['sales_time_entries', 'sales_appointments'], () => lib('sales/setters').setterCostByMonth(new Date().getFullYear())],
  ['leads importeren', ['clients', 'sales_leads'], () => route('PUT sales/import', { table: { headers: ['Bedrijf', 'Telefoon'], rows: [['Nieuw', '011 22 33 44']] }, mapping: { Bedrijf: 'company.name', Telefoon: 'company.phone' } })],
  ['organisatie op id', ['sales_clients'], () => lib('sales/service').getSalesClient(ORG)],
  ['onze organisatie', ['sales_calendar_connections'], () => { db.tabellen.sales_clients.push({ id: U(48), status: 'active', created_at: dag(-80) }); return lib('sales/service').getOrCreateSalesOrg() }],
  ['wie al klant is', ['clients', 'sales_leads'], () => lib('sales/klanten').laadKlantIndex(ORG)],
  ['nieuwe lead', ['sales_companies', 'sales_leads'], () => { db.tabellen.sales_leads = []; return lib('sales/service').createLead({ salesClientId: ORG, pipelineId: MEDIA, company: { name: 'Prospect', website: 'prospect.test' }, contact: { name: 'Jan' } }) }],
  ['wie ons aanraadde', ['doorverwijzingen', 'clients'], () => lib('sales/doorverwijzing-server').leesDoorverwijzing(db, { ngs_deal_id: DEAL })],
  ['wie ons aanraadde bewaren', ['doorverwijzingen'], () => lib('sales/doorverwijzing-server').zetDoorverwijzing(db, { ngs_deal_id: DEAL }, { door_naam: 'Piet' }, null)],
  ['prestaties', ['sales_activiteiten=created_at'], () => lib('sales/prestaties-data').laadPrestaties(db, new Date(dag(-30)), new Date())],
  ['registraties', ['sales_appointments', 'sales_activiteiten', 'sales_stat_correcties'], () => lib('sales/prestaties-data').laadRegistraties(db, new Date(dag(-30)), new Date())],
  ['verkoopstatistieken', ['sales_appointments=id, lead_id, setter_id, created_at, status', 'sales_lead_events|to_stage', 'sales_appointments=id, status'],
    () => lib('sales/statistieken-data').laadStatistieken({ periode: { van: new Date(dag(-30)), tot: new Date() } })],
  ['taak bij een lead', ['sales_leads'], () => lib('sales/lead-taken-server').maakLeadTaak(db, LEAD, { omschrijving: 'Bellen', deadline: dag(1).slice(0, 10), aanvraag_sleutel: U(98), assignee_id: U(34), merk: 'nextgenmedia' }, { userId: IK, email: null })],
  ['taak bij een deal', ['ngs_deals'], () => lib('sales/lead-taken-server').maakNgsTaak(db, DEAL, { omschrijving: 'Bellen', deadline: dag(1).slice(0, 10), aanvraag_sleutel: U(98), assignee_id: U(34), merk: 'nextgenmedia' }, { userId: IK, email: null })],
  ['taak bij een kaart', ['opdrachten'], () => lib('sales/lead-taken-server').maakOpdrachtTaak(db, KAART, { omschrijving: 'Bellen', deadline: dag(1).slice(0, 10), aanvraag_sleutel: U(98), assignee_id: U(34), merk: 'nextgenmedia' }, { userId: IK, email: null })],
  ['taken van een kaart', ['ag_items'], () => { db.tabellen.opdracht_taken = [{ id: U(49), opdracht_id: KAART, omschrijving: 'Bellen', deadline: '2027-01-04', clickup_task_id: 'x', sync_status: 'ok' }]; return lib('sales/lead-taken-server').opdrachtTaken(db, KAART).then((r: any) => ({ ok: !r.statusFout, error: r.statusFout })) }],
  // Projecten: het bord, de kaart, bestanden, uren en winst
  ['Projecten, het bord', ['personeel', 'opdrachten', 'uitvoering_kaarten=opdracht_id'], () => lib('uitvoering/server').laadBord(db, 'nextgensolutions')],
  ['een projectkaart', ['uitvoering_notities', 'contracts', 'ngs_projecten'], () => lib('uitvoering/server').kaartDetail(db, BORDKAART)],
  ['lopend project toevoegen', ['opdrachten'], () => lib('uitvoering/server').voegLopendeToe(db, 'nextgensolutions', [KAART], null, null)],
  ['werk op een kaart', ['werk_bijlagen', 'ag_items', 'ag_toegewezen'], () => lib('uitvoering/werk-server').werkVan(db, { soort: 'kaart', id: BORDKAART })],
  ['bestand bij een kaart', ['opslag'], () => lib('uitvoering/werk-server').bewaarBestand(db, { soort: 'kaart', id: BORDKAART }, { pad: `kaarten/${BORDKAART}/${U(50)}/x.pdf`, naam: 'x.pdf' }, null)],
  ['bijlage openen', ['werk_bijlagen'], () => lib('uitvoering/werk-server').bijlageAdres(db, BIJLAGE)],
  ['uren en winst', ['project_uren', 'opdrachten', 'contracts', 'invoices', 'project_facturen', 'ngs_deals', 'ngs_workflows', 'personeel_tarieven', 'cost_entries', 'purchases'], async () => {
    // Zonder de bedragen blijven de uren staan; geen bedragen bij een zaakvoerder = het scherm zegt dat ze niet te lezen waren.
    if (!(await lib('uitvoering/tijd-server').laadTijd(db, BORDKAART, baas)).geld) throw new Error('Bedragen even niet te lezen')
  }],
  ['klant van een project', ['contracts'], () => lib('uitvoering/tijd-server').klantEnContract(db, { client_id: null, contract_id: CONTRACT }, null)],
  ['mijn uren van vandaag', ['uitvoering_kaarten'], () => lib('uitvoering/tijd-server').mijnDag(db, baas, () => true)],
  ['winst per project', ['project_uren', 'invoices', 'personeel_tarieven'], () => lib('uitvoering/tijd-server').overzicht(db, 'nextgensolutions', baas)],
  ['urenverslag', ['project_uren', 'uitvoering_kaarten'], () => lib('uitvoering/tijd-server').urenVerslag(db, FACTUUR)],
  ['uren per maand', ['invoices', 'project_uren'], () => lib('uitvoering/tijd-server').urenFacturenVan(db, { clientId: KLANT })],
  // Bellijsten en leads uit Meta
  ['mails uit de bellijst', ['bel_afspraak_links', 'email_messages'], () => lib('bellijsten/mail-server').mailsVan(db, BELLEAD)],
  ['een lead openen of een uitkomst invullen', ['abm_lijsten'], () => lib('bellijsten/server').laadLead(db, BELLEAD, null)],
  ['mail uit de bellijst voorbereiden', ['bel_afspraak_links|onderwerp', 'bel_afspraak_links=id', 'sales_calendar_connections'], () => lib('bellijsten/mail-server').belMailContext(db, lead, baas, null)],
  ['mail uit de bellijst versturen', ['bel_afspraak_links|lead_id'], () => lib('bellijsten/mail-server').verstuurBelMail(db, lead, baas, { aan: adres('jan'), onderwerp: 'Dag', tekst: 'Hallo', merk: 'nextgenmedia', verzend_sleutel: U(97) }, null)],
  ['aangevraagde afspraken', ['bel_afspraak_aanvragen'], () => lib('bellijsten/afspraak-server').openAanvragen(db, null)],
  ['ander moment vragen na een bevestigde afspraak', ['klant_meetings=status'], async () => {
    db.tabellen.bel_afspraak_aanvragen = [{ id: U(55), link_id: U(46), status: 'bevestigd', meeting_id: U(35), created_at: dag(-1) }]
    db.tabellen.klant_meetings[0].status = 'ingepland'
    const link = { id: U(46), lead_id: BELLEAD, bedrijf: 'nextgenmedia', agenda_id: AGENDA, verloopt_op: dag(9) }
    const vraag = { start: lib('bellijsten/mail').aanvraagKandidaten(new Date())[0], naam: 'Jan', email: adres('jan') }
    // Staat de meeting er nog, dan hoort dat antwoord zo.
    await lib('bellijsten/afspraak-server').vraagAan(db, link, vraag).catch((e: Error) => { if (!/staat al vast/.test(e.message)) throw e })
  }],
  ['dubbels bij een import', ['sales_leads'], () => lib('bellijsten/server').controleerImport(db, U(45), [{ naam: 'Nieuw' }], null)],
  ['belstatistieken', ['clients'], () => lib('bellijsten/server').statistieken(db, { jaar: 2027, maand: -1, persoon: null, vast: null, metGeld: false })],
  ['blad met leads', ['lead_bronnen'], () => lib('leads/meta-leads-server').laadBron(db, BLAD)],
  ['bladen met leads', ['lead_bron_rijen'], () => lib('leads/meta-leads-server').bronnenOverzicht(db)],
  // Pipeline, offertes en contracten op een kaart
  ['het bord van de Pipeline', ['clients', 'contracts', 'invoices', 'offertes', 'contract_facturatie_opdrachten', 'opdrachten|voorstel_door'], () => route('GET opdrachten')],
  ['contract aan een kaart hangen', ['opdrachten=id, titel, verantwoordelijke'], () => route('PATCH opdrachten', { id: KAART, contract_id: CONTRACT })],
  ['kaart verplaatsen', ['opdrachten=client_id, klant_vrij, diensten, btw_nummer'], () => route('PATCH opdrachten', { id: KAART, status: 'open' })],
  ['mail vanaf een kaart', ['clients', 'contracts', 'offertes', 'mail_berichten'], () => route('GET opdrachten/[id]/mail', undefined, KAART)],
  ['verstuurde mail op de kaart', ['opdrachten', 'email_messages'], () => route('POST opdrachten/[id]/mail', { actie: 'verstuurd', email_id: MAIL }, KAART)],
  ['project in gang zetten', ['clients'], () => { db.tabellen.opdrachten[0].status = 'open'; return route('POST opdrachten/in-gang', { id: KAART }) }],
  ['kaart kiezen bij een offerte', ['opdrachten', 'clients'], () => lib('opdrachten-keuze-server').kaartenVoorKeuze(db, { clientId: KLANT, voor: 'offerte' })],
  ['klant voor een kaart', ['clients'], () => lib('opdrachten-keuze-server').klantVoorKaart(db, KLANT)],
  ['contracten zonder kaart', ['contracts', 'opdrachten'], () => lib('opdrachten-contracten').zorgVoorContractKaarten(db)],
  ['kaart bij een offerte', ['offertes', 'clients=company_name, sales_verantwoordelijke'], () => { db.tabellen.opdrachten = []; return lib('opdrachten-offertes').kaartVoorOfferte(db, OFFERTE) }],
  // Mail-opvolging
  ['nieuwe projecten uit de mail', ['mail_projecten', 'clients', 'opdrachten'], () => lib('mail-opvolging/projecten-server').mailProjectenLijst(db)],
  ['kaart maken uit een mail', ['mail_projecten:update'], () => lib('mail-opvolging/projecten-server').maakKaartUitMail(db, MAILPROJECT, { verantwoordelijke: 'Marco', merk: 'nextgenmedia' }, { email: null, naam: 'Marco' })],
  ['geen nieuw project', ['mail_projecten:update'], () => lib('mail-opvolging/projecten-server').zetMailProject(db, MAILPROJECT, 'nee', null)],
  ['wat er op te volgen is', ['clients'], () => { db.tabellen.opdrachten[0].status = 'open'; return lib('mail-opvolging/server').laadOpvolgingen(db) }],
  ['welke mailboxen gelezen zijn', ['mail_sync_status'], () => lib('mail-opvolging/server').syncStand(db)],
  // Bedrijven, diensten en account-based marketing
  ['account-based marketing', ['abm_notities', 'clients'], () => route('GET abm')],
  ['te classificeren', ['te_classificeren', 'opdrachten', 'clients'], () => lib('bedrijven/server').klassificatieLijst(db)],
  ['alle voorstellen bevestigen', ['te_classificeren'], () => lib('bedrijven/server').bevestigVoorstellen(db, 'opdrachten', 'bedrijf', { userId: IK })],
  ['wat er per dienst afgesproken is', ['diensten_catalogus'], () => lib('bedrijven/server').laadDeliverables(db)],
  // Wie aan één bedrijf vastzit
  ['doorgeven, vast aan Media', ['opdrachten=client_id#3'], () => { vast('nextgenmedia'); db.tabellen.opdrachten[0].merk = 'nextgenmedia'; return route('POST opdrachten/doorgeven', { opdracht_id: KAART, client_id: KLANT, naar: 'nextgensolutions', wat: 'Een chatbot' }) }],
  ['op te volgen, vast aan Solutions', ['opdrachten=id, merk, bedrijf, diensten'], () => { vast('nextgensolutions'); db.tabellen.opdrachten[0].status = 'open'; return route('GET mail-opvolging') }],
  ['klant op een Care, vast aan Solutions', ['ngs_care=client_id'], () => {
    vast('nextgensolutions')
    for (const t of ['ngs_deals', 'opdrachten', 'contracts', 'offertes', 'invoices']) db.tabellen[t] = []
    db.tabellen.clients[0].ngs_diensten = []; db.tabellen.client_services = [{ id: U(54), client_id: KLANT, active: true }]
    return route('POST nextgensolutions/levering', { actie: 'care.bewaar', id: CARE, client_id: KLANT, naam: 'Offertebot' })
  }],
  ['bedrijf kiezen, vast aan Solutions', ['klant_meetings=bedrijf'], () => { vast('nextgensolutions'); return route('POST bedrijven', { actie: 'zet', tabel: 'klant_meetings', id: U(35), veld: 'bedrijf', keuze: 'nextgensolutions' }) }],
]

/** Een melding dat het lezen niet lukte. Een melding die iets onjuists beweert, telt niet. */
const eerlijk = (e: Error | null) => !!e && /timeout|ging iets mis|even niet|probeer (het )?(zo )?opnieuw/i.test(e.message) && !/niet gevonden|bestaat niet|opgeladen/i.test(e.message)

for (const [naam, tabellen, f] of RIJEN) {
  test(`${naam}: niet te lezen is een fout, anders werkt het`, async () => {
    const stil: string[] = []
    for (const t of tabellen) {
      haper(t)
      const e = await doe(f).then(() => null, (x: Error) => x)
      if (!eerlijk(e)) stil.push(`${t}: ${e?.message ?? 'geen fout'}`)
      else assert.deepEqual([db.schrijf, mails], [[], 0], `${t}: er werd toch iets bewaard of verstuurd`)
    }
    assert.deepEqual(stil, [])
    db.fout = null
    await doe(f)
  })
}

test('offerte aanvaard en de kaart niet te lezen: geen taak voor de verkeerde persoon, wel een regel op de kaart', async () => {
  const aanvaard = () => {
    Object.assign(db.tabellen.offertes[0], { status: 'geaccepteerd', opdracht_id: KAART })
    return lib('opdrachten-offertes').naOfferteAkkoord(db, OFFERTE)
  }
  haper('opdrachten=verantwoordelijke, merk, contract_id')
  await doe(aanvaard)
  assert.ok(!db.schrijf.includes('opdracht_taken.insert'))
  assert.match(db.tabellen.opdracht_notities.map((n: any) => n.tekst).join('\n'), /kon niet in de agenda .*even niet te lezen/)
  db.fout = null
  await doe(aanvaard)
  assert.ok(db.schrijf.includes('opdracht_taken.insert'))
})

test('gesprek weg en de tijdlijn niet te lezen: de laatste notitie van de lead blijft staan', async () => {
  const weg = async () => {
    db.tabellen.sales_leads[0].laatste_notitie = 'Gebeld'
    db.tabellen.sales_lead_events = [{ id: U(51), lead_id: LEAD, kind: 'note', body: 'Vorige notitie', created_at: dag(-3) }]
    await lib('sales/activiteiten').tijdlijnNaVerwijderen(db, db.tabellen.sales_activiteiten[0], null)
    return db.tabellen.sales_leads[0].laatste_notitie
  }
  haper('sales_lead_events=kind, body, created_at')
  assert.equal(await doe(weg), 'Gebeld')
  db.fout = null
  assert.equal(await doe(weg), 'Vorige notitie')
})

test('enkel je timer niet te lezen: de uren van het project staan er, en de timer is onbekend, niet "loopt niet"', async () => {
  const laad = () => lib('uitvoering/tijd-server').laadTijd(db, BORDKAART, baas) as Promise<any>
  haper('project_uren=id, kaart_id, start_op, notitie')
  const t: any = await doe(laad)
  assert.deepEqual([t.totaalMinuten, t.lopend], [60, undefined])
  db.fout = null
  assert.equal((await doe(laad) as any).lopend, null)
})

test('notities van een deal komen pas op de kaart als te lezen is welke er al staan', async () => {
  const kopieer = async () => {
    db.tabellen.ngs_deal_notities = [{ id: U(52), deal_id: DEAL, soort: 'notitie', tekst: 'Belt maandag terug', created_at: dag(-2) }]
    db.tabellen.opdracht_notities = [{ id: U(53), opdracht_id: KAART, soort: 'notitie', tekst: 'Belt maandag terug', ngs_notitie_id: U(52) }]
    await lib('sales/deal-kaarten-server').zorgVoorDealKaarten(db)
    return db.tabellen.opdracht_notities.length
  }
  haper('opdracht_notities')
  assert.equal(await doe(kopieer), 1)
  db.fout = null
  assert.equal(await doe(kopieer), 1)
})

test('bord van de Pipeline: is een stuk even niet te lezen, dan ontbreekt enkel dat stuk en staat er niets onwaars', async () => {
  const bord = async () => {
    Object.assign(db.tabellen.opdrachten[0], { contract_id: null, ngs_deal_id: null })
    // De taak is al afgevinkt in de agenda; de rij op de kaart weet dat nog niet.
    db.tabellen.opdracht_taken = [{ id: U(56), opdracht_id: KAART, omschrijving: 'Opvolgen', deadline: dag(-3).slice(0, 10), afgerond_op: null, clickup_status_type: 'open', ag_item_id: U(44) }]
    db.tabellen.ag_items[0].status = 'klaar'
    const o = ((await (await route('GET opdrachten')).json()).opdrachten as any[]).find((x) => x.id === KAART)
    return { taak: o.opvolgtaak ?? null, facturatie: o.facturatie }
  }
  haper('ag_items')
  assert.equal((await doe(bord) as any).taak, null)
  haper('uitvoering_kaarten')
  assert.equal((await doe(bord) as any).facturatie, null)
  db.fout = null
  const heel: any = await doe(bord)
  assert.deepEqual([heel.taak, heel.facturatie.bron, heel.facturatie.totaal], [null, 'contract', 1000])
})

test('taak toevoegen: de lijst in de agenda even niet te lezen is niet "er is geen lijst"', async () => {
  const media = async () => (await lib('sales/lead-taken-server').leadTaakOpties(db)).lijsten[0].probleem as string
  haper('sales_pipelines')
  assert.match(await doe(media) as string, /even niet gelezen/)
  db.fout = null
  db.tabellen.sales_pipelines = []
  assert.match(await media(), /geen lijst in de Agenda/)
})
