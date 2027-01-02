// Een boeking via de publieke pagina: de genodigde ziet onze Google-afspraak in zijn eigen agenda, dus daar staat
// niet wat de boeker zelf intikte. Interne meetings en de klantapp: exact zoals ze waren (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/boeking-google.test.ts
import { tabellen, nepDb, google, resend, agendaKlaarzetten } from './hulp-meetings-nep'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { bewaarMeeting, contactregelOpKomendeMeetings, leesMeeting, stapGoogle, type MeetingRij } from '../lib/meetings/server'
import { berekenVrijeSlots, boekKlantmeeting } from '../lib/meetings/klantboeking-server'
import { KB_TITEL } from '../lib/meetings/klantboeking'
import { dag, zoneNaarIso } from '../lib/meetings/model'

const db = nepDb as never
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
// De nep-databank kent .range() niet; elke lezing past hier in één keer.
const Vraag = Object.getPrototypeOf(nepDb.from('klant_meetings')) as { range?: () => unknown }
Vraag.range = function () { return this }

const AGENDA = 'a0000000-0000-4000-8000-000000000001', KLANT = 'c0000000-0000-4000-8000-00000000000a'
tabellen.sales_clients = [{ id: 'org1', name: 'NextGenMedia', status: 'active', timezone: 'Europe/Brussels', created_at: '2026-01-01T00:00:00Z', slot_interval_min: 30, default_duration_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 60, max_horizon_days: 60, max_per_day: 8 }]
tabellen.sales_calendar_connections.push({
  id: AGENDA, sales_client_id: 'org1', name: 'Agenda', provider: 'google', calendar_id: 'x@agenda', access_token: 'plain:tok', refresh_token: 'plain:ref',
  token_expires_at: new Date(Date.now() + 3600e3).toISOString(), status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: 200511713,
  account_email: adres('team'), busy_calendar_ids: ['x@agenda'], signature_email: adres('organisator'),
})
tabellen.sales_availability_rules = [0, 1, 2, 3, 4].map((weekday) => ({ sales_client_id: 'org1', weekday, start_time: '09:00:00', end_time: '17:00:00', calendar_id: null }))
tabellen.sales_availability_exceptions = []; tabellen.sales_appointments = []; tabellen.app_settings = []; tabellen.personeel = []
tabellen.sales_pipelines.push({ id: 'p-ngm', key: 'nextgenmedia', name: 'NextGenMedia', clickup_list_id: 'L-NGM', default_calendar_id: AGENDA })
tabellen.clients = [{ id: KLANT, company_name: 'Bakkerij Test' }]
agendaKlaarzetten()

const event = (m: { google_event_id?: string | null }) => google.events.get(m.google_event_id!)!
const alles = (e: unknown) => JSON.stringify(e)
const boek = async (extra: object = {}, klantapp?: object) => {
  const { slots } = await berekenVrijeSlots(db, { vers: true })
  const r = await boekKlantmeeting(db, { aanvraag_sleutel: crypto.randomUUID(), naam: 'Ann Van Test', email: adres('ann'), start: slots[0], bedrijf: 'Vreemde tekst bv', reden: 'Kijk op https://ergens.voorbeeld.test/x', ...extra }, new Date(), klantapp as never)
  return (await leesMeeting(db, r.id))!
}
const VREEMD = /Vreemde tekst|ergens\.voorbeeld|Kijk op|Van Test/
beforeEach(() => { google.patches.length = 0; resend.verstuurd.length = 0 })

test('publieke boeking: bedrijf, onderwerp en familienaam staan in de app, niet in de Google-afspraak', async () => {
  const m = await boek()
  const e = event(m)
  assert.equal(e.summary, KB_TITEL)
  assert.match(e.description, /Mail .*organisator/)
  assert.deepEqual(e.attendees, [{ email: adres('ann'), displayName: 'Ann' }])
  assert.doesNotMatch(alles(e), VREEMD)
  // In de app blijft alles staan.
  assert.equal(m.titel, `${KB_TITEL} (Vreemde tekst bv)`)
  assert.deepEqual([m.boeker_bedrijf, m.boeker_reden, m.klant_ontvangers[0].naam], ['Vreemde tekst bv', 'Kijk op https://ergens.voorbeeld.test/x', 'Ann Van Test'])
})

test('verplaatsen en de contactregel bijwerken: ook dan niet; wat het team zelf schrijft wel', async () => {
  let m = await boek()
  const later = new Date(Date.parse(m.starts_at) + 86_400_000 * 7).toISOString()
  m = await stapGoogle(db, await bewaarMeeting(db, m.id, { starts_at: later, ends_at: new Date(Date.parse(later) + 1_800_000).toISOString() }), { bijwerken: true })
  assert.equal(google.patches.length, 1)
  assert.equal(event(m).start.dateTime, later)
  assert.doesNotMatch(alles(google.patches), VREEMD)
  await contactregelOpKomendeMeetings(db, { toepassen: true })
  assert.ok(google.patches.length > 1)
  assert.doesNotMatch(alles(google.patches), VREEMD)
  m = await stapGoogle(db, await bewaarMeeting(db, m.id, { titel: 'Kennismaking bij jullie', beschrijving: 'We bekijken jullie website.' }), { bijwerken: true })
  assert.equal(event(m).summary, 'Kennismaking bij jullie')
  assert.match(event(m).description, /We bekijken jullie website\./)
})

test('een interne meeting en een boeking in de klantapp blijven exact zoals ze waren', async () => {
  const overmorgen = dag(new Date(Date.now() + 2 * 86_400_000).toISOString())
  const rij = {
    id: crypto.randomUUID(), aanvraag_sleutel: crypto.randomUUID(), client_id: KLANT, klant_naam: 'Bakkerij Test', titel: `${KB_TITEL} (Bakkerij Test)`, beschrijving: 'Zie https://intern.voorbeeld.test',
    starts_at: zoneNaarIso(overmorgen, '08:00'), ends_at: zoneNaarIso(overmorgen, '08:30'), agenda_id: AGENDA, organisator_naam: 'Bram', organisator_email: adres('organisator'),
    klant_ontvangers: [{ naam: 'Ann Van Test', email: adres('ann') }], deelnemers: [{ naam: 'Jan Janssens', email: adres('jan') }], bron: 'intern', status: 'ingepland', tijdzone: 'Europe/Brussels',
    herinnering_aan: true, google_status: 'wacht', clickup_status: 'wacht', google_event_id: null, google_calendar_id: null, meet_url: null, vorm: 'online', locatie: null, met_meet: true,
    created_at: new Date().toISOString(), updated_at: new Date().toISOString(), created_by_email: 'test',
  }
  tabellen.klant_meetings.push(rij)
  const intern = event(await stapGoogle(db, rij as unknown as MeetingRij))
  assert.equal(intern.summary, rij.titel)
  assert.match(intern.description, /Zie https:\/\/intern\.voorbeeld\.test/)
  assert.deepEqual(intern.attendees, [{ email: adres('ann'), displayName: 'Ann Van Test' }, { email: adres('jan'), displayName: 'Jan Janssens' }])

  const app = event(await boek({}, { clientId: KLANT, bedrijf: 'Bakkerij Test', doorEmail: adres('ann') }))
  assert.equal(app.summary, `${KB_TITEL} (Bakkerij Test)`)
  assert.match(app.description, /Kijk op https:\/\/ergens\.voorbeeld\.test\/x/)
  assert.equal(app.attendees[0].displayName, 'Ann Van Test')
})
