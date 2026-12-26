// Verkoop (afspraken met leads, werkuren, uren en commissie, taken, doorgeven, account-based marketing): hapert de databank
// bij één vraag, dan wordt er niets dubbel aangemaakt, overschreven of uitgenodigd, en zegt het scherm wat niet lukte.
// Uitvoeren: npx tsx --test tests/sales-weigering.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, hapering, eenKeer, opnieuw, rijen, vervang, STORING, type Rij, type Vraag } from './hulp-hapering'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'

const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ORG, MEDIA, AGENDA, ZUSTER, LEAD, AFSPRAAK, IK, SETTER, BEDRIJF, KLANT, KAART, PERSOON, DEAL] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(id)
const beheerder = { id: IK, email: adres('an'), user_metadata: { name: 'An' } }

const nep: Record<string, unknown> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient, requireAdmin: async () => beheerder, requireStaff: async () => beheerder,
    insertResilient: async (a: any, t: string, rij: Rij, o: { select?: string } = {}) => a.from(t).insert(rij).select(o.select ?? 'id').single(),
  },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ naam: 'An', role: 'admin' }) },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: IK, email: adres('an'), naam: 'An', isAdmin: true }), leesInstellingen: async () => ({}) },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, klantenVanBedrijf: async () => null },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async () => ({ ok: true }) },
  '@/lib/leads/google-sheets-server': { geldigToken: async () => ({ token: 't', nieuw: null }), leesBlad: async () => ({ rijen: blad }) },
}
/** Het Google-blad met de leads uit Meta. */
let blad: string[][] = []
vervang(nep)
const dienst = require('../lib/sales/service') as typeof import('../lib/sales/service')
const merken = require('../lib/sales/pipelines') as typeof import('../lib/sales/pipelines')
const google = require('../lib/sales/google-calendar') as typeof import('../lib/sales/google-calendar')
const { statsFor, payoutsFor, monthPeriod } = require('../lib/sales/setters') as typeof import('../lib/sales/setters')
const { monthKey } = require('../lib/sales/earnings') as typeof import('../lib/sales/earnings')
const { maakClickupTaak } = require('../lib/sales/afspraak-sync') as typeof import('../lib/sales/afspraak-sync')
const { maakOpdrachtTaak } = require('../lib/sales/lead-taken-server') as typeof import('../lib/sales/lead-taken-server')
const { doorgeven, DoorgevenFout } = require('../lib/sales/doorgeven-server') as typeof import('../lib/sales/doorgeven-server')
const { dealNaVerloren } = require('../lib/sales/deal-kaarten-server') as typeof import('../lib/sales/deal-kaarten-server')
const { leesBron } = require('../lib/leads/meta-leads-server') as typeof import('../lib/leads/meta-leads-server')

const vraag = (methode: string, body?: unknown, zoek = '') => new NextRequest(`https://app.test/api${zoek}`, { method: methode, ...(body ? { body: JSON.stringify(body) } : {}) })
const route = (pad: string) => require(`../app/api/admin/${pad}/route`) as Record<'GET' | 'POST' | 'PATCH' | 'DELETE', (r: NextRequest, c?: unknown) => Promise<Response>>
const antwoord = async (r: Promise<Response>) => { const x = await r; return { status: x.status, ...(await x.json()) as any } }
const leest = (tabel: string, zoek = '') => (v: Vraag) => v.soort === 'lees' && v.tabel === tabel && v.zoek.includes(zoek)
const admin = createAdminSupabaseClient() as any
/** De fout van de databank komt door, en geen andere. */
const stopt = (p: Promise<unknown>) => assert.rejects(p, { message: STORING })
const ORG_RIJ = { id: ORG, name: 'Wij', status: 'active', timezone: 'Europe/Brussels', max_per_day: 0, created_at: '2026-01-01T00:00:00Z' }

beforeEach(() => {
  opnieuw(); console.warn = () => {}; console.error = () => {}
  rijen('sales_clients').push({ ...ORG_RIJ })
})

test('een mislukte lezing maakt geen tweede organisatie en zet de instellingen van een merk niet terug op de beginwaarden', async () => {
  rijen('sales_pipelines').push({ id: MEDIA, sales_client_id: ORG, key: 'nextgenmedia', name: 'NextGenMedia', position: 0, reminder_from: adres('eigen'), notify_email: null },
    { id: id(20), sales_client_id: ORG, key: 'nextgensolutions', name: 'NextGenSolutions', position: 1, reminder_from: adres('eigen2'), notify_email: null })
  const voor = structuredClone(rijen('sales_pipelines'))
  for (const tabel of ['sales_clients', 'sales_pipelines']) {
    hapering.bij = eenKeer(leest(tabel))
    await stopt(merken.listPipelines())
    assert.deepEqual([hapering.gedaan, rijen('sales_clients').length, rijen('sales_pipelines')], [[], 1, voor])
  }
  assert.equal((await merken.listPipelines()).length, 2)
})

test('vrije momenten: zonder de werkuren, sluitingsdagen of afspraken is niets vrij', async () => {
  // Google zegt dat er niets staat; elke dag werkt van 0 tot 23 uur.
  db.buiten = async () => new Response(JSON.stringify({ calendars: { cal: { busy: [] } } }), { status: 200 })
  Object.assign(rijen('sales_clients')[0], { buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 0, max_horizon_days: 90, slot_interval_min: 30 })
  rijen('sales_calendar_connections').push({ id: AGENDA, sales_client_id: ORG, name: 'An', active: true, status: 'connected', calendar_id: 'cal', busy_calendar_ids: ['cal'], access_token: 'plain:t', token_expires_at: new Date(Date.now() + 36e5).toISOString() })
  for (let weekday = 0; weekday < 7; weekday++) rijen('sales_availability_rules').push({ sales_client_id: ORG, weekday, start_time: '00:00', end_time: '23:00', calendar_id: null })
  const nu = Date.now(), laad = (strikt: boolean) => dienst.loadCalendar(ORG, nu, nu + 2 * 864e5, AGENDA, { strikt })
  assert.ok((await laad(true))!.segments.length > 0)
  for (const tabel of ['sales_availability_rules', 'sales_availability_exceptions', 'sales_appointments']) {
    hapering.bij = leest(tabel)
    await stopt(laad(false))
    const strikt = await laad(true)
    assert.deepEqual([strikt!.segments, strikt!.beschikbaarheidFout], [[], 'De werkuren en afspraken konden niet gelezen worden.'])
  }
  hapering.bij = leest('sales_calendar_connections')
  await stopt(dienst.listOwners(ORG))
})

test('Google koppelen: niet weten of de agenda al gekoppeld is, maakt geen tweede koppeling', async () => {
  db.buiten = async (url) => new Response(JSON.stringify(/token/.test(url) ? { access_token: 't', refresh_token: 'r', expires_in: 3600 } : /userinfo/.test(url) ? { email: adres('agenda') } : { items: [] }), { status: 200 })
  process.env.ENCRYPTION_KEY ??= 'x'.repeat(32)
  rijen('sales_calendar_connections').push({ id: AGENDA, sales_client_id: ORG, provider: 'google', calendar_id: adres('agenda'), pipeline_id: null, active: true, name: 'An' })
  // Eerst de rij van dit merk zoeken, dan die zonder merk: geen van beide mag stil "niets" worden.
  for (const zoek of [`pipeline_id=eq.${MEDIA}`, 'pipeline_id=is.null']) {
    hapering.bij = leest('sales_calendar_connections', zoek)
    await stopt(google.exchangeCode(ORG, 'c', 'An', undefined, { pipelineId: MEDIA }))
    assert.equal(rijen('sales_calendar_connections').length, 1)
  }
  hapering.bij = null
  await google.exchangeCode(ORG, 'c', 'An', undefined, { pipelineId: MEDIA })
  assert.deepEqual(rijen('sales_calendar_connections').map((r) => r.pipeline_id), [MEDIA])
})

test('uitkomst van een afspraak: nooit een percentage of setter vastleggen die niet gelezen kon worden', async () => {
  const { POST } = route('sales/outcome')
  const gewonnen = () => antwoord(POST(vraag('POST', { appointmentId: AFSPRAAK, outcome: 'won', dealValue: '1000' })))
  const start = () => { rijen('sales_appointments').splice(0, 9, { id: AFSPRAAK, sales_client_id: ORG, setter_id: IK, setter_profile_id: null, lead_id: null, outcome: null, aanwezigheid: 'niet_gehouden' }) }
  rijen('sales_setters').push({ id: SETTER, auth_user_id: IK, commission_pct: 10, onbezoldigd: false })
  for (const zoek of [['sales_setters', 'auth_user_id'], ['sales_setters', 'commission_pct'], ['sales_appointments', 'select=aanwezigheid']]) {
    start(); hapering.bij = leest(zoek[0], zoek[1])
    assert.equal((await gewonnen()).status, 400)
    assert.equal(rijen('sales_appointments')[0].outcome, null)
  }
  hapering.bij = null; start()
  assert.equal((await gewonnen()).status, 200)
  const a = rijen('sales_appointments')[0]
  assert.deepEqual([a.setter_profile_id, a.commission_pct, a.commission_cents, a.aanwezigheid], [SETTER, 10, 10_000, 'niet_gehouden'])
})

test('uren en uitbetaling: niet te lezen is niet nul, niet gestopt en niet vrij', async () => {
  rijen('sales_setters').push({ id: SETTER, sales_client_id: ORG, auth_user_id: IK, name: 'An', hourly_rate_cents: 1500, commission_pct: 7 })
  const uur = (n: number) => new Date(Date.now() - n * 3600_000).toISOString()
  // De maandcijfers die bij het uitbetalen vastgezet worden.
  for (const [tabel, zoek] of [['sales_time_entries', ''], ['sales_appointments', 'starts_at=gte'], ['sales_appointments', 'outcome_at=gte']]) {
    hapering.bij = leest(tabel, zoek)
    await stopt(statsFor(monthPeriod()))
  }
  // Stop: een timer die loopt.
  rijen('sales_time_entries').push({ id: id(30), setter_id: SETTER, started_at: uur(2), ended_at: null })
  hapering.bij = leest('sales_time_entries')
  assert.equal((await antwoord(route('sales/timer').POST(vraag('POST', { action: 'stop' })))).status, 400)
  hapering.bij = null
  assert.equal((await antwoord(route('sales/timer').POST(vraag('POST', { action: 'stop' })))).status, 200)
  assert.ok(rijen('sales_time_entries')[0].ended_at)
  // Dezelfde uren nog eens boeken: de overlap wordt altijd nagekeken.
  const boek = () => antwoord(route('sales/time').POST(vraag('POST', { setterId: SETTER, startIso: uur(1.5), eindIso: uur(1) })))
  hapering.bij = leest('sales_time_entries')
  assert.equal((await boek()).status, 400)
  assert.equal(rijen('sales_time_entries').length, 1)
  // Een periode rechtzetten over een andere heen: idem.
  const begin = uur(6)
  rijen('sales_time_entries').push({ id: id(31), setter_id: SETTER, started_at: begin, ended_at: uur(5) })
  hapering.bij = leest('sales_time_entries', 'started_at=lt.')
  assert.equal((await antwoord(route('sales/time').PATCH(vraag('PATCH', { id: id(31), startIso: uur(1.5), eindIso: uur(1) })))).status, 400)
  assert.equal(rijen('sales_time_entries')[1].started_at, begin)
  hapering.bij = null
  assert.equal((await boek()).status, 400, 'die uren staan er al')
})

test('uitbetalingen: niet te lezen wat al betaald is, is een fout en nooit "nog te betalen"', async () => {
  rijen('sales_setters').push({ id: SETTER, sales_client_id: ORG, auth_user_id: IK, name: 'An', hourly_rate_cents: 1500, commission_pct: 7 })
  rijen('sales_payouts').push({ setter_id: SETTER, month: monthKey(new Date()), kind: 'hours', amount_cents: 9000, status: 'paid', paid_at: new Date().toISOString() })
  hapering.bij = leest('sales_payouts')
  await stopt(payoutsFor(new Date()))
  hapering.bij = null
  assert.deepEqual((await payoutsFor(new Date())).map((p) => [p.kind, p.status, p.amountCents]), [['hours', 'paid', 9000], ['commission', 'open', 0]])
})

test('werkuren en agendakeuze: het scherm krijgt een fout in plaats van een leeg rooster of de standaardkeuze', async () => {
  rijen('sales_availability_rules').push({ id: id(40), sales_client_id: ORG, weekday: 0, start_time: '09:00', end_time: '17:00', calendar_id: null })
  for (const tabel of ['sales_availability_rules', 'sales_availability_exceptions', 'sales_calendar_connections']) {
    hapering.bij = leest(tabel)
    assert.equal((await antwoord(route('sales/availability').GET(vraag('GET')))).status, 400)
  }
  hapering.bij = null
  assert.equal((await antwoord(route('sales/availability').GET(vraag('GET')))).rules.length, 1)

  rijen('sales_calendar_connections').push({ id: AGENDA, sales_client_id: ORG, calendar_id: 'cal', busy_calendar_ids: ['privé'], access_token: null })
  hapering.bij = eenKeer(leest('sales_calendar_connections', 'select=*'))
  const uit = await antwoord(route('sales/calendar/calendars').GET(vraag('GET', undefined, `?connection=${AGENDA}`)))
  assert.deepEqual([uit.status, uit.selected], [400, undefined])
  // Gaf Google geen enkele agenda, dan blijft de vorige keuze staan.
  const bewaard = await antwoord(route('sales/calendar/calendars').POST(vraag('POST', { connection: AGENDA, ids: ['privé'] })))
  assert.deepEqual([bewaard.status, rijen('sales_calendar_connections')[0].busy_calendar_ids], [502, ['privé']])
})

test('lijsten kiezen in de instellingen: zonder de mappen en spaces geen lijsten uit een privéruimte', async () => {
  rijen('ag_mappen').push({ id: 'm1', naam: 'Privémap', prive: true })
  rijen('ag_lijsten').push({ id: 'l1', naam: 'Geheim', map_id: 'm1', space_id: null, prive: false }, { id: 'l2', naam: 'Taken', map_id: null, space_id: null, prive: false })
  for (const tabel of ['ag_mappen', 'ag_spaces']) {
    hapering.bij = leest(tabel)
    const r = await antwoord(route('sales/clickup-opties').GET(vraag('GET')))
    assert.deepEqual([r.status, r.lijsten], [400, undefined])
  }
  hapering.bij = null
  assert.deepEqual((await antwoord(route('sales/clickup-opties').GET(vraag('GET')))).lijsten.map((l: Rij) => l.naam ?? l.pad), ['Taken'])
})

// ── Afspraak met een lead: boeken en aanpassen ──────────────────────────────

const bijGoogle: { wat: string; titel?: string }[] = []
let googleWeigert = false
/** Google weigert een nieuw uur of een aanpassing van een bestaande afspraak. */
let googleWijzigt: Error | null = null
function metAgenda() {
  const eigenaars = [{ id: AGENDA, name: 'An', status: 'connected', account_email: adres('gedeeld'), pipeline_id: null }, { id: ZUSTER, name: 'An (2)', status: 'connected', account_email: adres('gedeeld'), pipeline_id: null }]
  Object.assign(nep, {
    '@/lib/sales/service': { ...dienst, getOrCreateSalesOrg: async () => ORG_RIJ, listOwners: async () => eigenaars, logLeadEvent: async () => undefined, loadCalendar: async () => ({ client: ORG_RIJ, ownerId: AGENDA, owners: eigenaars, segments: [{ start: 0, end: 9e15 }], appointments: [] }) },
    '@/lib/sales/pipelines': { listPipelines: async () => [{ id: MEDIA, key: 'nextgenmedia', name: 'NextGenMedia' }], defaultPipelineId: async () => MEDIA },
    '@/lib/sales/google-calendar': {
      ...google, deleteEvent: async () => null,
      createEvent: async (_a: string, e: Rij) => { if (googleWeigert) throw new Error('nee'); bijGoogle.push({ wat: 'nieuw', titel: e.summary }); return { eventId: 'ev-2', meetUrl: null } },
      werkEventBij: async (_a: string, _e: string, e: Rij) => { if (googleWijzigt) throw googleWijzigt; bijGoogle.push({ wat: 'bij', titel: e.summary }) },
      moveEvent: async () => { if (googleWijzigt) throw googleWijzigt; bijGoogle.push({ wat: 'verzet' }) },
    },
    '@/lib/sales/verantwoordelijke': { gebruikerVoorAgenda: async () => null },
    '@/lib/sales/afspraak-sync': { maakClickupTaak: async () => null, werkClickupTaakBij: async () => null, stuurInterneMelding: async () => null },
    '@/lib/sales/activiteiten': { registreerActiviteit: async () => undefined },
    '@/lib/meetings/server': { afspraakHerinneringBijwerken: async () => true },
    '@/lib/meetings/kalender-server': { controleerVrij: async () => ({ vrij: true }) },
  })
  const r = route('sales/appointments')
  bijGoogle.length = 0; googleWeigert = false; googleWijzigt = null
  rijen('sales_leads').push({ id: LEAD, sales_client_id: ORG, contact_id: null, stage_key: 'outbound', pipeline_id: MEDIA, sales_companies: { name: 'Bakkerij Voorbeeld' }, sales_contacts: { name: 'Jan', email: adres('jan') } })
  return r
}
const START = Date.parse('2027-02-02T09:00:00Z'), EIND = START + 1800_000
const geboekt = (over: Rij = {}): Rij => ({ id: AFSPRAAK, sales_client_id: ORG, calendar_id: AGENDA, lead_id: LEAD, pipeline_id: MEDIA, status: 'scheduled', external_event_id: 'ev-1', titel: null, starts_at: new Date(START).toISOString(), ends_at: new Date(EIND).toISOString(), attendee_email: adres('jan'), adres: null, notes: null, meet_url: null, ...over })

test('afspraak boeken: kan de app de andere agenda of de lead niet lezen, dan boekt ze niet en vertrekt er geen uitnodiging', async () => {
  const { POST } = metAgenda()
  const boek = () => antwoord(POST(vraag('POST', { startsAt: START, endsAt: EIND, ownerId: AGENDA, leadId: LEAD, pipelineId: MEDIA })))
  hapering.bij = leest('sales_appointments', 'calendar_id=in.')
  assert.equal((await boek()).status, 503)
  hapering.bij = leest('sales_leads', 'select=sales_companies')
  const r = await boek()
  assert.equal(r.status, 502); assert.match(r.error, /niet geboekt/)
  assert.deepEqual([bijGoogle, rijen('sales_appointments').length], [[], 0])
  // Kan de rij ook niet weer weg, dan zegt de melding dat ze er nog staat.
  hapering.bij = (v) => leest('sales_leads', 'select=sales_companies')(v) || (v.soort === 'weg' && v.tabel === 'sales_appointments')
  assert.match((await boek()).error, /staat wel nog in Calendar/)
  rijen('sales_appointments').length = 0
  // Geboekt, maar de koppeling met Google niet bewaard: een waarschuwing, geen stil succes.
  hapering.bij = eenKeer((v) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && 'external_event_id' in v.rij)
  const ok = await boek()
  assert.equal(ok.status, 200); assert.match(ok.waarschuwing, /koppeling niet bewaren/)
  assert.match(bijGoogle[0].titel!, /Bakkerij Voorbeeld/)
})

test('afspraak boeken: raakt je eigen titel niet bewaard, dan zegt het scherm dat', async () => {
  const { POST } = metAgenda()
  const boek = (over: Rij = {}) => antwoord(POST(vraag('POST', { startsAt: START, endsAt: EIND, ownerId: AGENDA, leadId: LEAD, pipelineId: MEDIA, ...over })))
  const metTitel = (v: Vraag) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && 'titel' in v.rij
  hapering.bij = metTitel
  const r = await boek({ titel: 'Kennismaking op kantoor' })
  assert.equal(r.status, 200); assert.match(r.waarschuwing, /titel kon niet bewaard/)
  assert.match(bijGoogle[0].titel!, /Kennismaking op kantoor/)
  // De standaardtitel rekent de app telkens opnieuw uit, en vóór de migratie bestaat de kolom niet: dan geen waarschuwing.
  assert.equal((await boek()).waarschuwing, null)
  hapering.bij = null
  db.weiger = (t, rij) => (t === 'sales_appointments' && 'titel' in rij ? { code: 'PGRST204', message: "Could not find the 'titel' column of 'sales_appointments' in the schema cache" } : null)
  assert.equal((await boek({ titel: 'Kennismaking op kantoor' })).waarschuwing, null)
})

test('afspraak aanpassen: is de lead niet te lezen, dan verandert er niets, ook niet in Google', async () => {
  const { PATCH } = metAgenda()
  rijen('sales_appointments').push(geboekt())
  const pas = (over: Rij = {}) => antwoord(PATCH(vraag('PATCH', { id: AFSPRAAK, startsAt: START, endsAt: EIND, notes: 'Graag parkeren achteraan', ...over })))
  hapering.bij = leest('sales_leads', 'select=sales_companies')
  assert.equal((await pas()).status, 400)
  assert.deepEqual([bijGoogle, rijen('sales_appointments')[0].notes], [[], null])
  // De titel die niet bewaard raakt, wordt gemeld.
  hapering.bij = (v) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && 'titel' in v.rij
  const r = await pas({ titel: 'Kennismaking' })
  assert.equal(r.status, 200); assert.match(r.waarschuwing, /titel kon niet bewaard/)
  assert.match(bijGoogle[0].titel!, /Kennismaking/)
})

test('een nieuw uur dat Google weigert: in de app staat de afspraak weer zoals ze was, en de melding klopt', async () => {
  const { PATCH } = metAgenda()
  const { TijdslimietFout } = require('../lib/fetch-met-limiet') as typeof import('../lib/fetch-met-limiet')
  const LATER = START + 864e5
  googleWijzigt = new Error('Google zegt nee')
  const pas = (over: Rij = {}) => antwoord(PATCH(vraag('PATCH', { id: AFSPRAAK, startsAt: LATER, endsAt: LATER + 1800_000, ...over })))
  const uur = () => new Date(rijen('sales_appointments')[0].starts_at).getTime()
  // Enkel een ander uur, en een ander uur samen met een notitie (dan gaat het hele event mee).
  for (const over of [{}, { notes: 'Graag parkeren achteraan' }]) {
    rijen('sales_appointments').splice(0, 9, geboekt())
    const x = await pas(over)
    assert.equal(x.status, 502); assert.match(x.error, /^Niets gewijzigd: de agenda gaf een fout \(Google zegt nee\)/)
    assert.deepEqual([uur(), rijen('sales_appointments')[0].notes], [START, null])
  }
  // Lukt terugzetten ook niet, dan zegt de melding dat.
  hapering.bij = (v) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && new Date(v.rij.starts_at).getTime() === START
  assert.match((await pas()).error, /terugzetten lukte niet/)
  hapering.bij = null
  // Geen antwoord van Google: misschien staat ze daar wel verzet.
  rijen('sales_appointments').splice(0, 9, geboekt()); googleWijzigt = new TijdslimietFout('https://www.googleapis.com/x', 10000)
  assert.match((await pas()).error, /antwoordde niet op tijd.*Kijk in Google Agenda/)
  assert.equal(uur(), START)
  // En gewoon: verzet in de app en bij Google.
  googleWijzigt = null
  assert.equal((await pas()).status, 200)
  assert.deepEqual([uur(), bijGoogle.length], [LATER, 1])
})

test('afspraak naar een andere agenda: wat niet teruggezet of niet bewaard raakte, staat in de melding', async () => {
  const { PATCH } = metAgenda()
  rijen('sales_appointments').push(geboekt())
  googleWeigert = true
  const pas = () => antwoord(PATCH(vraag('PATCH', { id: AFSPRAAK, startsAt: START, endsAt: EIND, ownerId: ZUSTER })))
  hapering.bij = (v) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && v.rij.calendar_id === AGENDA
  assert.match((await pas()).error, /terugzetten lukte niet/)
  hapering.bij = null; rijen('sales_appointments').splice(0, 1, geboekt())
  assert.match((await pas()).error, /^Niets gewijzigd/)
  assert.equal(rijen('sales_appointments')[0].calendar_id, AGENDA)
  // Google nam ze over, maar de app onthoudt de koppeling niet: Google volgt later niet mee, dus dat zeggen we.
  googleWeigert = false
  hapering.bij = eenKeer((v) => v.soort === 'wijzig' && v.tabel === 'sales_appointments' && 'external_event_id' in v.rij)
  const r = await pas()
  assert.equal(r.status, 200); assert.match(r.waarschuwing, /koppeling niet bewaren/)
})

// ── Taken, leads, doorgeven en account-based marketing ──────────────────────

test('de afspraak in de agenda: is niet te lezen wie hem doet, dan een waarschuwing en geen afspraak zonder iemand', async () => {
  rijen('ag_personen').push({ id: PERSOON, clickup_id: '77', naam: 'An', actief: true, user_id: IK })
  const g = { apptId: AFSPRAAK, startMs: START, endMs: EIND, bedrijf: 'Bakkerij Voorbeeld', contact: null, telefoon: null, email: null, adres: null, meetUrl: null, notities: null, agendaNaam: null, setterEmail: null }
  hapering.bij = eenKeer(leest('ag_personen'))
  assert.match(String(await maakClickupTaak(null, 77, g)), /niet in de agenda/)
  assert.equal(rijen('ag_items').length, 0)
  assert.equal(await maakClickupTaak(null, 77, g), null)
  assert.deepEqual(rijen('ag_toegewezen').map((t) => t.persoon_id), [PERSOON])
})

test('taak bij een kaart: raakte ze niet in de agenda, dan zet nog eens Toevoegen ze er alsnog in, één keer', async () => {
  db.uniek.opdracht_taken = [['aanvraag_sleutel']]; db.uniek.ag_items = [['bron_ref']]
  rijen('ag_personen').push({ id: PERSOON, naam: 'An', email: adres('an'), actief: true, user_id: IK })
  rijen('opdrachten').push({ id: KAART, titel: 'Website', client_id: null, klant_vrij: 'Bakkerij Voorbeeld', verantwoordelijke: null })
  rijen('sales_pipelines').push({ id: MEDIA, key: 'nextgenmedia', ag_lijst_id: id(62) }); rijen('ag_lijsten').push({ id: id(62), naam: 'Taken' })
  const morgen = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10)
  const voegToe = () => maakOpdrachtTaak(admin, KAART, { omschrijving: 'Opvolgen', deadline: morgen, assignee_id: PERSOON, merk: 'nextgenmedia', aanvraag_sleutel: id(60) } as any, { userId: IK, email: adres('an') })
  hapering.bij = (v) => v.soort === 'nieuw' && v.tabel === 'ag_items'
  const een = await voegToe()
  assert.deepEqual([een.taak.sync_status === 'ok', rijen('ag_items').length], [false, 0])
  rijen('opdracht_taken')[0].id = id(61) // de nagebootste databank geeft zelf geen uuid
  hapering.bij = null
  const twee = await voegToe()
  assert.deepEqual([twee.taak.sync_status, twee.herhaald, rijen('ag_items').length, rijen('opdracht_taken').length], ['ok', true, 1, 1])
  // Hetzelfde als de app eerst niet kon lezen dat de taak er al was (dan zegt de databank dat ze dubbel is).
  rijen('ag_items').length = 0; Object.assign(rijen('opdracht_taken')[0], { ag_item_id: null, sync_status: 'fout' })
  hapering.bij = eenKeer(leest('opdracht_taken', 'aanvraag_sleutel'))
  assert.equal((await voegToe()).taak.sync_status, 'ok')
  await voegToe()
  assert.deepEqual([rijen('ag_items').length, rijen('opdracht_taken').length], [1, 1])
})

test('een lead verwijderen: kan de app niet tellen wie het bedrijf nog gebruikt, dan blijft het bedrijf staan', async () => {
  const { DELETE } = route('sales/leads/[id]')
  const verwijder = (l: string) => antwoord(DELETE(vraag('DELETE'), { params: Promise.resolve({ id: l }) }))
  rijen('sales_companies').push({ id: BEDRIJF, name: 'Bakkerij Voorbeeld' })
  rijen('sales_leads').push({ id: LEAD, company_id: BEDRIJF, stage_key: 'outbound' }, { id: id(70), company_id: BEDRIJF, stage_key: 'outbound' })
  hapering.bij = (v) => v.soort === 'tel'
  assert.equal((await verwijder(LEAD)).bedrijfVerwijderd, false)
  assert.equal(rijen('sales_companies').length, 1)
  hapering.bij = null
  assert.equal((await verwijder(id(70))).bedrijfVerwijderd, true)
})

test('doorgeven aan het andere bedrijf: niets half, niets op een verkeerde naam en nooit "gelukt" zonder de tekst', async () => {
  const door = { naam: 'An', email: adres('an') }
  const geef = (naar: string, wie: Rij = { client_id: KLANT }, databank = admin) => doorgeven(databank, { naar, ...wie, wat: 'Wil een webshop', verantwoordelijke: 'Gezamenlijke lead' }, door)
  rijen('clients').push({ id: KLANT, company_name: 'Bakkerij Voorbeeld', contact_name: 'Jan', email: adres('jan'), telefoon: null })
  hapering.bij = eenKeer(leest('clients', `id=eq.${KLANT}`))
  await stopt(geef('nextgenmedia'))
  assert.deepEqual(hapering.gedaan, [])
  // Er loopt al een kaart: de tekst staat enkel in de notitie, dus zonder notitie is er niets doorgegeven.
  rijen('opdrachten').push({ id: KAART, client_id: KLANT, klant_vrij: null, titel: 'Kennismaking', status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: [], created_at: '2026-12-20T08:00:00Z' })
  hapering.bij = eenKeer((v) => v.soort === 'nieuw' && v.tabel === 'opdracht_notities')
  await assert.rejects(geef('nextgenmedia'), DoorgevenFout)
  const r = await geef('nextgenmedia')
  assert.deepEqual([r.id, rijen('opdrachten').length, rijen('opdracht_notities').length], [KAART, 1, 1])
  // Vanaf een kaart: zonder de klant ging het verder op de vrije naam van die kaart.
  hapering.gedaan = []; hapering.bij = eenKeer(leest('clients', `id=eq.${KLANT}`))
  await stopt(geef('nextgenmedia', { opdracht_id: KAART }))
  // Geeft het nakijken op een lopende kaart een fout, dan komt er geen tweede.
  let n = 0
  await stopt(geef('nextgenmedia', undefined, { from: (t: string) => { if (t === 'opdrachten' && n++ === 0) throw new Error(STORING); return admin.from(t) } }))
  assert.deepEqual([hapering.gedaan, rijen('opdrachten').length], [[], 1])
})

test('account-based marketing: geen tweede klant, en weghalen, koppelen of opvolgen zegt het als het niet bewaard is', async () => {
  const doe = (body: Rij) => antwoord(route('abm').POST(vraag('POST', { id: LEAD, ...body })))
  const start = () => rijen('abm_bedrijven').splice(0, 9, { id: LEAD, naam: 'Bakkerij Voorbeeld', contactpersoon: 'Jan', email: adres('jan'), telefoon: null, btw_nummer: null, gemeente: null, client_id: null, opdracht_id: null, opvolgen_op: null })
  rijen('clients').push({ id: KLANT, company_name: 'Bakkerij Voorbeeld', email: adres('jan'), btw_nummer: null, archived_at: null })
  start(); hapering.bij = leest('clients')
  assert.equal((await doe({ actie: 'klant' })).status, 400)
  assert.equal(rijen('clients').length, 1)
  for (const [body, soort] of [[{ actie: 'verwijder' }, 'weg'], [{ actie: 'opdracht', opdracht_id: KAART }, 'wijzig'], [{ actie: 'klant' }, 'wijzig'], [{ actie: 'notitie', tekst: 'Terugbellen', opvolgen_op: '2027-01-05' }, 'wijzig']] as [Rij, string][]) {
    start(); rijen('abm_notities').length = 0
    hapering.bij = eenKeer((v) => v.soort === soort && v.tabel === 'abm_bedrijven')
    assert.equal((await doe(body)).status, 400, body.actie)
    assert.deepEqual([rijen('abm_bedrijven').length, rijen('abm_notities').length], [1, 0])
    assert.equal((await doe(body)).status, 200, body.actie)
  }
  assert.deepEqual([rijen('abm_bedrijven')[0].opvolgen_op, rijen('abm_notities').length, rijen('clients').length], ['2027-01-05', 1, 1])
})

test('kaart op Verloren: hapert de databank even, dan gaat de deal toch mee; lukt het niet, dan staat dat op de kaart', async () => {
  const start = () => {
    rijen('opdrachten').splice(0, 9, { id: KAART, ngs_deal_id: DEAL, ngs_fase: 'opvolgen', status: 'geen_interesse' })
    rijen('ngs_deals').splice(0, 9, { id: DEAL, bedrijf: 'Bakkerij Voorbeeld', fase: 'opvolgen', verwijderd_op: null })
    rijen('opdracht_notities').length = 0
  }
  const verloren = () => dealNaVerloren(admin, KAART, 'Te duur', 'An')
  for (const past of [leest('opdrachten'), leest('ngs_deals', 'select=id,fase'), leest('ngs_deals', 'select=*'), (v: Vraag) => v.soort === 'wijzig' && v.tabel === 'ngs_deals']) {
    start(); hapering.bij = eenKeer(past)
    await verloren()
    const deal = rijen('ngs_deals')[0]
    assert.deepEqual([deal.fase, deal.verloren_reden, rijen('opdrachten')[0].ngs_fase, rijen('opdracht_notities').length], ['lost', 'Te duur', 'lost', 0])
  }
  for (const tabel of ['opdrachten', 'ngs_deals']) {
    start(); hapering.bij = leest(tabel)
    await assert.rejects(verloren())
    assert.deepEqual([rijen('ngs_deals')[0].fase, rijen('opdracht_notities').length], ['opvolgen', 1])
    assert.match(rijen('opdracht_notities')[0].tekst, /zelf op Closed Lost/)
  }
})

test('aanvraag via de website: niet te lezen wie het is, geeft geen tweede kaart en geen kaart zonder klant', async () => {
  process.env.WEBSITE_LEAD_TOKEN = 'proef'
  const { POST } = require('../app/api/leads/website/route') as typeof import('../app/api/leads/website/route')
  const stuur = () => antwoord(POST(new NextRequest('https://app.test/api/leads/website', {
    method: 'POST', headers: { 'x-lead-token': 'proef' }, body: JSON.stringify({ site: 'media', bedrijf: 'Bakkerij Voorbeeld', naam: 'Jan', email: adres('jan'), bericht: 'Wij willen 4 reels per maand.' }),
  })))
  rijen('clients').push({ id: KLANT, company_name: 'Bakkerij Voorbeeld', email: adres('jan'), archived_at: null })
  hapering.bij = eenKeer(leest('clients'))
  assert.deepEqual([(await stuur()).bestaand, rijen('opdrachten')[0].client_id], [false, KLANT])
  hapering.bij = eenKeer(leest('opdrachten'))
  assert.deepEqual([(await stuur()).bestaand, rijen('opdrachten').length, rijen('opdracht_notities').length], [true, 1, 2])
  // Blijft het haperen, dan gaat de aanvraag zelf nooit verloren.
  hapering.bij = (v) => leest('opdrachten', 'status=in')(v) || leest('clients')(v)
  assert.deepEqual([(await stuur()).status, rijen('opdrachten').length, rijen('opdracht_notities').length], [200, 2, 3])
})

test('lead uit Meta: niet te lezen of het een klant is, dan komt de kaart er de volgende ronde, met de klant', async () => {
  blad = [['id', 'created_time', 'email', 'full_name', 'phone_number', 'form_name'], ['l:900', '2026-12-25T08:00:00+0000', adres('jan'), 'Jan Voorbeeld', 'p:+32470111222', 'Gratis gesprek']]
  const bron = { id: id(90), naam: 'blad', sheet_id: 's', tab_gid: 0, bedrijf: 'nextgenmedia', vanaf: null, actief: true, refresh_token: 'r' } as any
  rijen('lead_bronnen').push({ ...bron }); rijen('clients').push({ id: KLANT, company_name: 'Bakkerij Voorbeeld', email: adres('jan'), archived_at: null })
  hapering.bij = eenKeer(leest('clients'))
  assert.deepEqual([(await leesBron(admin, bron)).fouten, rijen('opdrachten').length], [1, 0])
  assert.deepEqual([(await leesBron(admin, bron)).kaarten, rijen('opdrachten')[0].client_id], [1, KLANT])
})
