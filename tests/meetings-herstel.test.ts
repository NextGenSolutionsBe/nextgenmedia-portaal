// Meetings, klantboekingen, shoots en events: wat misging en nu juist is.
// Echte code tegen nagebootste Google- en Resend-API's (tests/hulp-meetings-nep.ts).
//
//   npx tsx tests/meetings-herstel.test.ts

import { tabellen, nepDb, google, resend, dbStoring, agendaKlaarzetten } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import React from 'react'
import { NextRequest } from 'next/server'
import { stapGoogle, meldWijzigingKlantboeking, planHerinnering, verstuurHerinnering, leesMeeting, bewaarMeeting, bouwHerinnering, type MeetingRij, type HerinneringRij } from '../lib/meetings/server'
import { berekenVrijeSlots, boekKlantmeeting, verplaatsKlantboeking, annuleerViaLink, controleerTeamlidKeuze, BoekingFout } from '../lib/meetings/klantboeking-server'
import { valideerBoeking, voorGenodigde, linkInNaam, KB_TITEL } from '../lib/meetings/klantboeking'
import { bouwUitnodigingIcs, verzendSleutel } from '../lib/meetings/uitnodiging'
import { bouwShootIcs } from '../lib/shoots/agenda'
import { icalFeed } from '../lib/agenda/ical-feed'
import { syncGasten } from '../lib/events-server'
import { dag, zoneNaarIso, googleEventId, valideerMeeting } from '../lib/meetings/model'

let n = 0
const test = async (naam: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log(`  ✓ ${naam}`) }
const db = nepDb as never
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')

// De nep-databank kent .range() niet; elke lezing past hier in één keer.
const Vraag = Object.getPrototypeOf(nepDb.from('klant_meetings')) as { range?: (van: number, tot: number) => unknown }
Vraag.range = function () { return this }

const AGENDA = 'a0000000-0000-4000-8000-000000000001'
const KLANT_A = 'c0000000-0000-4000-8000-00000000000a'
const KLANT_B = 'c0000000-0000-4000-8000-00000000000b'
tabellen.sales_clients = [{ id: 'org1', name: 'NextGenMedia', status: 'active', timezone: 'Europe/Brussels', created_at: '2026-01-01T00:00:00Z', slot_interval_min: 30, default_duration_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 60, max_horizon_days: 60, max_per_day: 8 }]
tabellen.sales_calendar_connections.push({
  id: AGENDA, sales_client_id: 'org1', name: 'Bram', provider: 'google', calendar_id: 'bram@agenda', access_token: 'plain:tok', refresh_token: 'plain:ref',
  token_expires_at: new Date(Date.now() + 3600e3).toISOString(), status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: 200511713,
  account_email: adres('team'), busy_calendar_ids: ['bram@agenda'], signature_email: adres('organisator'),
})
tabellen.sales_availability_rules = [0, 1, 2, 3, 4].map((weekday) => ({ sales_client_id: 'org1', weekday, start_time: '09:00:00', end_time: '17:00:00', calendar_id: null }))
tabellen.sales_availability_exceptions = []
tabellen.sales_appointments = []
tabellen.sales_pipelines.push({ id: 'p-ngm', key: 'nextgenmedia', name: 'NextGenMedia', clickup_list_id: 'L-NGM', default_calendar_id: AGENDA })
tabellen.app_settings = []
tabellen.clients = [{ id: KLANT_A, company_name: 'Bakkerij Test' }, { id: KLANT_B, company_name: 'Garage Test' }]
agendaKlaarzetten()

// Google even stuk voor wijzigingen, of iets doen net vóór de wijziging aankomt.
let patchFout = false
let leesFout = false
let bijPatch: (() => void) | null = null
const echteNep = globalThis.fetch
globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  if (String(input).includes('googleapis.com') && init.method === 'PATCH') {
    if (bijPatch) { const f = bijPatch; bijPatch = null; f() }
    if (patchFout) return new Response(JSON.stringify({ error: { message: 'Backend Error' } }), { status: 400, headers: { 'content-type': 'application/json' } })
  }
  if (leesFout && String(input).includes('googleapis.com')) return new Response(JSON.stringify({ error: { message: 'Backend Error' } }), { status: 400, headers: { 'content-type': 'application/json' } })
  return echteNep(input, init)
}) as typeof fetch

const overmorgen = dag(new Date(Date.now() + 2 * 86400e3).toISOString())
const om = (u: string) => zoneNaarIso(overmorgen, u)
const uurLater = (iso: string) => new Date(Date.parse(iso) + 3600e3).toISOString()

function meeting(extra: Partial<MeetingRij> = {}): MeetingRij {
  const r = {
    id: crypto.randomUUID(), aanvraag_sleutel: crypto.randomUUID(), client_id: null, klant_naam: 'Bakkerij Test', titel: 'Opnameplan', beschrijving: 'De planning.',
    starts_at: om('14:00'), ends_at: om('15:00'), agenda_id: AGENDA, organisator_naam: 'Bram', organisator_email: adres('organisator'),
    klant_ontvangers: [{ naam: 'Ann', email: adres('ann') }], deelnemers: [], created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    created_by: null, created_by_email: 'test', bron: 'intern', status: 'ingepland', tijdzone: 'Europe/Brussels', herinnering_aan: true, google_status: 'wacht', clickup_status: 'wacht',
    google_event_id: null, google_calendar_id: null, meet_url: null, vorm: 'online', locatie: null, met_meet: true, ...extra,
  }
  tabellen.klant_meetings.push(r)
  return r as unknown as MeetingRij
}
const verplaats = async (m: MeetingRij, start: string) => stapGoogle(db, await bewaarMeeting(db, m.id, { starts_at: start, ends_at: uurLater(start) }), { bijwerken: true })
const herinner = async (m: MeetingRij): Promise<string> => verstuurHerinnering(db, (await planHerinnering(db, m)) as HerinneringRij)
const bijlage = (mail: Record<string, unknown>) => Buffer.from(String((mail.attachments as { content: string }[])[0].content), 'base64').toString('utf8')
const klantapp = (clientId: string, extra: Record<string, unknown> = {}) => ({ clientId, bedrijf: 'Bakkerij Test', doorEmail: adres('ann'), extraDeelnemers: undefined, ...extra })

// De nep-databank telt niet mee; hier wel, zoals PostgREST met count: exact, en met een getal als id.
async function metTeller(fn: () => Promise<void>) {
  const van = nepDb.from
  let nr = 0
  nepDb.from = ((t: string) => {
    const q = van(t) as unknown as { select: (k?: string, o?: { head?: boolean }) => unknown; insert: (d: object) => unknown; then: (ok: (v: unknown) => unknown, nok?: (e: unknown) => unknown) => unknown }
    if (t !== 'rate_limit_hits') return q
    const select = q.select.bind(q), insert = q.insert.bind(q), dan = q.then.bind(q)
    q.insert = (d) => insert({ id: ++nr, ...d })
    q.select = (k, o) => { if (o?.head) q.then = (ok, nok) => dan((r) => ok({ ...(r as { data: unknown[] }), count: (r as { data: unknown[] }).data.length }), nok); return select(k) }
    return q
  }) as typeof nepDb.from
  tabellen.rate_limit_hits = []
  try { await fn() } finally { nepDb.from = van }
}

async function main() {
  console.log('\nMeetings, klantboekingen, shoots en events: hersteld\n')

  await test('1. Herinnering: op locatie zonder Meet vertrekt ze; zonder link terwijl er een hoort niet', async () => {
    const plek = 'Kerkstraat 12, 3500 Hasselt'
    const voor = resend.verstuurd.length
    const m = meeting({ vorm: 'locatie', locatie: plek, met_meet: false, google_status: 'ok' })
    assert.equal(await herinner(m), 'verzonden')
    assert.equal(resend.verstuurd.length, voor + 1)
    assert.match(String(resend.verstuurd[voor].text), /Kerkstraat 12/)
    for (const extra of [{}, { vorm: 'locatie' as const, locatie: plek, met_meet: true }]) {
      assert.equal(await herinner(meeting({ google_status: 'ok', ...extra })), 'mislukt')
    }
    assert.equal(resend.verstuurd.length, voor + 1)
  })

  await test('2. Naar B, terug naar A en opnieuw naar B: telkens een mail; de eerste uitnodiging houdt haar sleutel', async () => {
    const voor = resend.verstuurd.length
    let m = await stapGoogle(db, meeting())
    for (const u of ['10:00', '14:00', '10:00', '14:00']) { await new Promise((r) => setTimeout(r, 3)); m = await verplaats(m, om(u)) }
    const mails = resend.verstuurd.slice(voor)
    assert.equal(mails.length, 5)
    assert.equal(new Set(mails.map((x) => x.sleutel)).size, 5)
    const o = [{ naam: null, email: adres('ann') }]
    assert.equal(verzendSleutel(m, 'update', o), verzendSleutel(m, 'update', o), 'een herhaling houdt haar sleutel')
    assert.equal(verzendSleutel({ ...m, uitnodiging_op: null }, 'nieuw', o), verzendSleutel({ ...m, uitnodiging_op: undefined }, 'nieuw', o))
  })

  await test('3. Google stuk bij het verplaatsen en daarna opnieuw: de genodigden krijgen de wijziging, één keer', async () => {
    let m = await stapGoogle(db, meeting())
    const voor = resend.verstuurd.length
    patchFout = true
    m = await verplaats(m, om('11:00'))
    patchFout = false
    assert.equal(m.google_status, 'fout')
    assert.equal(resend.verstuurd.length, voor)
    m = await stapGoogle(db, m)
    assert.equal(m.google_status, 'ok')
    assert.equal(resend.verstuurd.length, voor + 1)
    m = await stapGoogle(db, m)
    assert.equal(resend.verstuurd.length, voor + 1, 'zonder wijziging geen tweede mail')
  })

  await test('4. Mail van de wijziging mislukt: opnieuw proberen stuurt ze alsnog', async () => {
    let m = await stapGoogle(db, meeting())
    const voor = resend.verstuurd.length
    resend.weiger = 'Te veel verzoeken'
    m = await verplaats(m, om('11:00'))
    assert.equal(m.uitnodiging_status, 'verzonden')
    assert.ok(m.uitnodiging_fout)
    m = await stapGoogle(db, m)
    assert.equal(resend.verstuurd.length, voor + 1)
    assert.equal(m.uitnodiging_fout, null)
  })

  await test('5. Een losse \\r of een puntkomma begint nooit een nieuw veld in een agendabestand', () => {
    const slecht = 'Overleg\rATTENDEE:mailto:x\r\nURL:y; z\u0000'
    const m = { ...meeting(), titel: slecht, beschrijving: slecht }
    const ics = [
      bouwUitnodigingIcs(m, { soort: 'nieuw', organisator: { naam: 'Bram', email: adres('organisator') }, genodigden: m.klant_ontvangers, uid: 'u', volgnummer: 1 }),
      icalFeed([{ id: 'a', titel: slecht, status: 'open', start_op: om('09:00'), eind_op: om('10:00') } as never], { naam: 'Test', appUrl: 'https://app.voorbeeld.test' }),
      bouwShootIcs({ id: 's', titel: slecht, status: 'gepland', datum: overmorgen, start: '09:00', einde: '10:00', locaties: [], programma: [], betrokkenen: [], scripts: [], shotlist: [], meenemen: [], doel: slecht, klant: null } as never,
        { methode: 'REQUEST', link: 'https://app.voorbeeld.test/shoot/x', genodigde: { naam: null, email: adres('ann') }, volgnummer: 1 } as never)!,
    ]
    for (const x of ics) {
      assert.ok(x)
      assert.equal(x.replace(/\r\n/g, '').includes('\r'), false)
      assert.equal(x.includes('\u0000'), false)
      assert.equal(x.split('\r\n').some((r) => /^(ATTENDEE:mailto:x|URL:y)/.test(r)), false)
      assert.match(x.replace(/\r\n /g, ''), /URL:y\\; z/)
    }
  })

  let slots: string[] = []
  const publiek = (start: string, extra: Record<string, unknown> = {}) => boekKlantmeeting(db, { aanvraag_sleutel: crypto.randomUUID(), naam: 'Ann Test', email: adres('ann'), start, ...extra }, new Date())
  const tokenVan = (url: string | null) => ({ soort: 'link' as const, token: String(url).split('#t=')[1] })

  await test('6. Publieke boeking: bedrijf en onderwerp staan bij ons, niet in de mail of het agendabestand', async () => {
    slots = (await berekenVrijeSlots(db, { vers: true })).slots
    const voor = resend.verstuurd.length
    const r = await publiek(slots[0], { bedrijf: 'Win geld\nnu', reden: 'Klik op https://kwaad.voorbeeld.test' })
    const m = (await leesMeeting(db, r.id))!
    assert.match(m.titel, /Win geld nu/)
    assert.match(String(m.boeker_reden), /kwaad/)
    const mail = resend.verstuurd[voor]
    for (const deel of [mail.text, mail.html, mail.subject, bijlage(mail)]) assert.doesNotMatch(String(deel), /kwaad|Win geld/)
    assert.match(String(mail.text), /#t=/)
    const h = bouwHerinnering(m, m.klant_ontvangers)
    assert.doesNotMatch(h.tekst + h.html + h.onderwerp, /kwaad|Win geld/)
    // Wat het team zelf aanpast, gaat wel mee; een gewone meeting blijft exact zoals ze is.
    assert.equal(voorGenodigde({ ...m, titel: 'Kennismaking bij jullie', beschrijving: 'Tot dan' }).beschrijving, 'Tot dan')
    assert.equal(voorGenodigde({ ...m, titel: 'Kennismaking bij jullie' }).titel, 'Kennismaking bij jullie')
    const intern = meeting({ titel: `${KB_TITEL} (X)` })
    assert.equal(voorGenodigde(intern), intern)
  })

  await test('7. Naam: één regel, en publiek zonder link', async () => {
    const v = valideerBoeking({ naam: 'Ann\r\n Test', email: adres('ann'), start: slots[1] }, new Date())
    assert.ok(v.ok && v.waarde.naam === 'Ann Test')
    assert.equal(linkInNaam('Ann van der Wwwerf'), false)
    await assert.rejects(publiek(slots[1], { naam: 'Win op https://kwaad.voorbeeld.test' }), (e: unknown) => e instanceof BoekingFout)
  })

  await test('8. Klant verplaatst naar B en terug naar A: elke keer een eigen bevestiging', async () => {
    const voor = resend.verstuurd.length
    const r = await publiek(slots[2], { email: adres('els') })
    let m = (await leesMeeting(db, r.id))!
    for (const s of [slots[3], slots[2], slots[3]]) { await new Promise((k) => setTimeout(k, 3)); m = await verplaatsKlantboeking(db, m, tokenVan(r.beheerUrl), s) }
    const mails = resend.verstuurd.slice(voor)
    assert.equal(mails.length, 4)
    assert.equal(new Set(mails.map((x) => x.sleutel)).size, 4)
  })

  await test('9. Google onduidelijk bij het boeken: dezelfde aanvraag opnieuw werkt ze af (één afspraak, één mail)', async () => {
    const sleutel = crypto.randomUUID()
    const voorM = resend.verstuurd.length, voorG = google.aangemaakt
    // Een aanvraag die halverwege bleef hangen, zoals na een time-out.
    const id = crypto.randomUUID()
    meeting({
      id, aanvraag_sleutel: sleutel, bron: 'klantboeking', client_id: KLANT_A, titel: `${KB_TITEL} (Bakkerij Test)`, starts_at: slots[4], ends_at: new Date(Date.parse(slots[4]) + 30 * 60e3).toISOString(),
      google_status: 'fout', boeker_email: adres('ann'),
    } as never)
    const opnieuw = () => boekKlantmeeting(db, { aanvraag_sleutel: sleutel, naam: 'Ann', email: adres('ann'), start: slots[4] }, new Date(), klantapp(KLANT_A))
    const r = await opnieuw()
    assert.equal(r.herhaald, true)
    assert.equal(r.bevestigingVerstuurd, true)
    assert.ok(r.meetUrl)
    assert.equal(google.aangemaakt, voorG + 1)
    assert.ok(google.events.has(googleEventId(id)))
    assert.equal(resend.verstuurd.length, voorM + 1)
    assert.equal(tabellen.klant_meeting_herinneringen.filter((h) => h.meeting_id === id).length, 1)
    await opnieuw()
    assert.equal(resend.verstuurd.length, voorM + 1)
    // De aanvraag van iemand anders of een geannuleerde boeking geeft nooit "geboekt".
    const geweigerd = (e: unknown) => e instanceof BoekingFout && e.status === 409
    await assert.rejects(boekKlantmeeting(db, { aanvraag_sleutel: sleutel, naam: 'Piet', email: adres('piet'), start: slots[4] }, new Date(), klantapp(KLANT_B)), geweigerd)
    await assert.rejects(boekKlantmeeting(db, { aanvraag_sleutel: sleutel, naam: 'Piet', email: adres('piet'), start: slots[4] }, new Date()), geweigerd)
    await bewaarMeeting(db, id, { status: 'geannuleerd' })
    await assert.rejects(opnieuw(), geweigerd)
  })

  await test('10. Nog bezig met boeken: wachten, geen "geboekt"', async () => {
    const sleutel = crypto.randomUUID()
    meeting({ aanvraag_sleutel: sleutel, bron: 'klantboeking', client_id: KLANT_A, starts_at: slots[5], google_status: 'wacht' } as never)
    await assert.rejects(boekKlantmeeting(db, { aanvraag_sleutel: sleutel, naam: 'Ann', email: adres('ann'), start: slots[5] }, new Date(), klantapp(KLANT_A)), (e: unknown) => e instanceof BoekingFout && e.status === 503)
    tabellen.klant_meetings.pop()
  })

  await test('11. Annuleren tijdens het verplaatsen: geen bevestiging, en de afspraak is weg uit Google', async () => {
    const r = await publiek(slots[5], { email: adres('jan') })
    const m = (await leesMeeting(db, r.id))!
    const voor = resend.verstuurd.length
    const rij = tabellen.klant_meetings.find((x) => x.id === r.id)!
    bijPatch = () => { rij.status = 'geannuleerd'; rij.google_status = 'geannuleerd' }
    await assert.rejects(verplaatsKlantboeking(db, m, tokenVan(r.beheerUrl), slots[6]), (e: unknown) => e instanceof BoekingFout && /geannuleerd/.test(e.publiek))
    assert.equal(resend.verstuurd.length, voor)
    assert.equal(google.events.get(m.google_event_id!)?.status, 'cancelled')
    assert.equal(rij.status, 'geannuleerd')
    // Geannuleerd nog vóór het nieuwe moment bewaard is: het moment blijft zoals het was.
    const r2 = await publiek(slots[7], { email: adres('jan') })
    const m2 = (await leesMeeting(db, r2.id))!
    await annuleerViaLink(db, m2)
    await assert.rejects(verplaatsKlantboeking(db, m2, tokenVan(r2.beheerUrl), slots[8]), (e: unknown) => e instanceof BoekingFout)
    assert.equal((await leesMeeting(db, r2.id))!.starts_at, m2.starts_at)
  })

  await test('12. Het team verplaatst een klantboeking: de klant krijgt de wijziging, zonder beheerlink of vrije tekst', async () => {
    const r = await publiek(slots[8], { email: adres('lies'), bedrijf: 'Win geld' })
    let m = (await leesMeeting(db, r.id))!
    const voor = resend.verstuurd.length
    const vorig = { starts_at: m.starts_at, ends_at: m.ends_at }
    m = await verplaats(m, slots[9])
    m = await meldWijzigingKlantboeking(db, m, vorig)
    assert.equal(resend.verstuurd.length, voor + 1)
    const mail = resend.verstuurd[voor]
    assert.match(String(mail.subject), /^Verplaatst: /)
    assert.deepEqual(mail.to, [adres('lies')])
    assert.doesNotMatch(`${mail.subject}${mail.text}`, /Win geld/)
    assert.equal(m.uitnodiging_status, 'in_bevestiging')
    // Kreeg de klant nog nooit iets, dan ook geen "verplaatst".
    await meldWijzigingKlantboeking(db, { ...m, bevestiging_status: 'mislukt', bevestiging_op: null } as MeetingRij, vorig)
    await meldWijzigingKlantboeking(db, { ...m, bron: 'intern' } as MeetingRij, vorig)
    assert.equal(resend.verstuurd.length, voor + 1)
  })

  await test('13. Een teamlid van het andere bedrijf kiezen kan niet; zonder indeling mag iedereen', async () => {
    const T1 = crypto.randomUUID(), T2 = crypto.randomUUID()
    const lid = (id: string, bedrijven: string[] | null) => ({ id, actief: true, meeting_zichtbaar: true, klantapp_bedrijven: bedrijven })
    tabellen.opdrachten = [{ id: 'o1', client_id: KLANT_A, bedrijf: 'nextgenmedia', merk: 'nextgenmedia' }]
    tabellen.personeel = [lid(T1, null), lid(T2, null)]
    await controleerTeamlidKeuze(db, KLANT_A, T2)
    tabellen.personeel = [lid(T1, ['nextgenmedia']), lid(T2, ['nextgensolutions'])]
    await controleerTeamlidKeuze(db, KLANT_A, T1)
    await controleerTeamlidKeuze(db, KLANT_A, null)
    await assert.rejects(controleerTeamlidKeuze(db, KLANT_A, T2), (e: unknown) => e instanceof BoekingFout && e.status === 409)
    tabellen.personeel = []
  })

  await test('14. Shootplan geweigerd door de maildienst: telt niet als verstuurd, en opnieuw lukt in dezelfde regel', async () => {
    // React.cache bestaat enkel in de server van Next; hier volstaat de functie zelf.
    ;(React as unknown as { cache: unknown }).cache ??= (f: unknown) => f
    const { verstuurMail } = await import('../lib/shoots/server')
    const SHOOT = crypto.randomUUID()
    tabellen.shoot_briefings = [{ id: SHOOT, client_id: KLANT_A, titel: 'Shoot', status: 'gepland', shoot_date: overmorgen, programma: [], locaties: [], betrokkenen: [{ naam: 'Ann', rol: '', email: adres('ann'), telefoon: '' }] }]
    const door = { userId: 'u1', email: adres('planner') }
    const stuur = () => verstuurMail(db, SHOOT, { to_email: adres('ann'), subject: 'Shootplan', body: 'Hallo', verzend_sleutel: 'sleutel-12345678', bijlage: false }, door)
    resend.weiger = 'Ongeldig adres'
    await assert.rejects(stuur())
    assert.equal(tabellen.shoot_links.length, 0)
    await stuur()
    assert.equal(tabellen.shoot_links.length, 1)
    const log = tabellen.email_messages.filter((x) => x.kind === 'shoot')
    assert.deepEqual(log.map((x) => x.status), ['sent'])
    // Onduidelijk (de verbinding viel weg): de mail kan aangekomen zijn, dus de link blijft werken.
    resend.verliesAntwoord = true
    await assert.rejects(verstuurMail(db, SHOOT, { to_email: adres('jan'), subject: 'Shootplan', body: 'Hallo', verzend_sleutel: 'sleutel-87654321', bijlage: false }, door))
    assert.equal(tabellen.shoot_links.length, 2)
  })

  await test('15. Event: inschrijvingen niet te lezen = de gastenlijst in Google blijft staan', async () => {
    const EV = crypto.randomUUID()
    google.events.set('ev-gasten', { id: 'ev-gasten', status: 'confirmed', attendees: [{ email: adres('ann') }] })
    tabellen.klant_events = [{ id: EV, status: 'gepubliceerd', google_status: 'ok', google_event_id: 'ev-gasten', agenda_id: AGENDA, google_calendar_id: 'bram@agenda', inschrijving_versie: 2, google_sync_versie: 1 }]
    tabellen.klant_event_inschrijvingen = [{ id: 'i1', event_id: EV, status: 'ingeschreven', naam: 'Ann', email: adres('ann'), created_at: '1' }, { id: 'i2', event_id: EV, status: 'ingeschreven', naam: 'Jan', email: adres('jan'), created_at: '2' }]
    dbStoring.tabellen.add('klant_event_inschrijvingen')
    const r = await syncGasten(db, EV)
    dbStoring.tabellen.clear()
    assert.equal(r.ok, false)
    assert.equal(google.events.get('ev-gasten')!.attendees.length, 1)
    assert.equal(tabellen.klant_events[0].google_sync_versie, 1, 'de scheduler probeert opnieuw')
    assert.equal((await syncGasten(db, EV)).ok, true)
    assert.equal(google.events.get('ev-gasten')!.attendees.length, 2)
  })

  await test('16. Publiek: per e-mailadres hoogstens vijf boekingen per dag, ook als je ze annuleert', async () => {
    await metTeller(async () => {
      for (let i = 0; i < 5; i++) await annuleerViaLink(db, (await leesMeeting(db, (await publiek(slots[11 + i], { email: adres('vol') })).id))!)
      await assert.rejects(publiek(slots[16], { email: adres('vol') }), (e: unknown) => e instanceof BoekingFout && e.status === 429)
      assert.equal(JSON.stringify(tabellen.rate_limit_hits).includes('voorbeeld.test'), false, 'geen adressen in de teller')
      assert.ok((await publiek(slots[16], { email: adres('nieuw') })).id)
    })
  })

  await test('17. Vorige poging bleef hangen en de klant kiest iets anders: niets op het oude moment of naar het oude adres', async () => {
    const T1 = crypto.randomUUID()
    const start = slots[20], ander = slots[21]
    const geweigerd = (e: unknown) => e instanceof BoekingFout && e.status === 409
    const hangt = (extra: Record<string, unknown> = {}) => meeting({
      bron: 'klantboeking', starts_at: start, ends_at: new Date(Date.parse(start) + 30 * 60e3).toISOString(), google_status: 'fout', beheer_token_hash: crypto.randomUUID(), ...extra,
    } as never)
    const boek = (m: MeetingRij, invoer: Record<string, unknown>, app?: ReturnType<typeof klantapp>) =>
      boekKlantmeeting(db, { aanvraag_sleutel: m.aanvraag_sleutel, naam: 'Ann', email: adres('ann'), start, ...invoer }, new Date(), app)
    const voorM = resend.verstuurd.length, voorG = google.aangemaakt
    const inApp = { client_id: KLANT_A, beheer_token_hash: null }
    for (const [extra, invoer, app] of [
      [{}, { start: ander }, undefined], [{}, { email: adres('anna') }, undefined],
      [inApp, {}, klantapp(KLANT_A, { teamlidId: T1 })], [inApp, {}, klantapp(KLANT_A, { extraDeelnemers: [{ naam: 'Jan', email: adres('jan') }] })],
    ] as [Record<string, unknown>, Record<string, unknown>, ReturnType<typeof klantapp> | undefined][]) {
      const m = hangt(extra)
      await assert.rejects(boek(m, invoer, app), geweigerd)
      assert.equal((await leesMeeting(db, m.id))!.status, 'geannuleerd')
    }
    assert.equal(resend.verstuurd.length, voorM)
    assert.equal(google.aangemaakt, voorG)
    // Stond de afspraak er toch al, dan gaat ze weer weg uit Google.
    const m = hangt()
    google.events.set(googleEventId(m.id), { id: googleEventId(m.id), status: 'confirmed', start: { dateTime: start }, attendees: [] })
    // Google onbereikbaar: niets beslissen, de aanvraag blijft staan.
    leesFout = true
    await assert.rejects(boek(m, { start: ander }), (e: unknown) => e instanceof BoekingFout && e.status === 503)
    leesFout = false
    assert.equal((await leesMeeting(db, m.id))!.status, 'ingepland')
    await assert.rejects(boek(m, { start: ander }), geweigerd)
    assert.notEqual(google.events.get(googleEventId(m.id))?.status, 'confirmed')
    assert.equal(resend.verstuurd.length, voorM)
    // Daarna lukt het nieuwe moment, met een nieuwe aanvraag. Zelfde keuze (andere schrijfwijze): gewoon afgewerkt.
    assert.equal((await publiek(ander, { email: adres('anna') })).startsAt, ander)
    const z = hangt()
    assert.equal((await boek(z, { email: ` ${adres('ann').toUpperCase()} ` })).bevestigingVerstuurd, true)
  })

  await test('18. Publieke boeking: een zin met een adres als naam komt in geen enkele mail', async () => {
    const zin = 'klant, uw factuur staat open. Betaal via betaal.voorbeeld.test/factuur?id=1'
    const voor = resend.verstuurd.length
    const r = await publiek(slots[23], { naam: zin, email: adres('doel') })
    let m = (await leesMeeting(db, r.id))!
    assert.equal(m.klant_ontvangers[0].naam, zin, 'bij ons blijft de volledige naam staan')
    const vorig = { starts_at: m.starts_at, ends_at: m.ends_at }
    m = await verplaats(m, slots[24])
    await meldWijzigingKlantboeking(db, m, vorig)
    const mails = resend.verstuurd.slice(voor)
    assert.equal(mails.length, 2)
    const h = bouwHerinnering(m, m.klant_ontvangers)
    for (const t of [...mails.flatMap((x) => [x.text, x.html, x.subject, bijlage(x)]), h.tekst, h.html, h.onderwerp]) assert.doesNotMatch(String(t), /factuur|betaal/i)
    assert.match(String(mails[0].text), /^Beste,\n/)
    assert.match(h.tekst, /^Beste,\n/)
    // Een gewone naam: de voornaam. In de klantapp en intern blijft de volledige naam.
    const naam = (x: string, extra: object = {}) => bouwHerinnering({ ...m, ...extra }, [{ naam: x, email: adres('doel') }]).tekst.split('\n')[0]
    assert.equal(naam('Zoë-Anne D’Hondt'), 'Beste Zoë-Anne,')
    assert.equal(naam('Ann Test', { beheer_token_hash: null }), 'Beste Ann Test,')
    assert.equal(naam('J. Test', { client_id: KLANT_A, klant_naam: 'Bakkerij Test' }), 'Beste Bakkerij Test,')
  })

  await test('19. Het onderwerp van de boeker blijft herkend nadat het team de meeting bewaarde', () => {
    const m = meeting({ bron: 'klantboeking', beheer_token_hash: crypto.randomUUID() } as never)
    for (const reden of [`${'a'.repeat(999)} b`, 'Regel een\r\nregel twee ']) {
      const v = valideerBoeking({ naam: 'Ann', email: adres('ann'), start: slots[1], reden }, new Date())
      assert.ok(v.ok)
      for (const boeker of [v.waarde.reden, reden]) {
        const na = valideerMeeting({ titel: 'X', dag: overmorgen, uur: '14:00', duur_minuten: 30, klant_ontvangers: m.klant_ontvangers, beschrijving: String(boeker).replace(/\r\n/g, '\n') })
        assert.ok(na.ok)
        assert.equal(voorGenodigde({ ...m, beschrijving: na.waarde.beschrijving, boeker_reden: boeker }).beschrijving, null)
      }
    }
  })

  await test('20. Bevestiging van de klant zijn verplaatsing mislukte: verplaatst het team daarna, dan hoort hij het', async () => {
    const r = await publiek(slots[32], { email: adres('mia') })
    resend.weiger = 'Te veel verzoeken'
    let m = await verplaatsKlantboeking(db, (await leesMeeting(db, r.id))!, tokenVan(r.beheerUrl), slots[33])
    assert.equal(m.bevestiging_status, 'mislukt')
    const voor = resend.verstuurd.length
    const vorig = { starts_at: m.starts_at, ends_at: m.ends_at }
    m = await meldWijzigingKlantboeking(db, await verplaats(m, slots[36]), vorig)
    assert.equal(resend.verstuurd.length, voor + 1)
  })

  await test('21. Beheerlink: vijf keer verplaatsen per dag, en wat niet lukte telt niet mee', async () => {
    const { POST } = await import('../app/api/boeken/beheer/route')
    const r = await publiek(slots[40], { email: adres('tom') })
    const verzet = async (start: string) => (await POST(new NextRequest('https://app.voorbeeld.test/api/boeken/beheer', { method: 'POST', body: JSON.stringify({ token: tokenVan(r.beheerUrl).token, actie: 'verplaats', start }) }))).status
    await metTeller(async () => {
      patchFout = true
      for (let i = 0; i < 6; i++) assert.equal(await verzet(slots[41]), 503)
      patchFout = false
      assert.equal(await verzet('geen moment'), 400)
      assert.equal(await verzet(slots[40]), 200, 'zelfde moment: geen mail, telt niet')
      for (let i = 0; i < 5; i++) assert.equal(await verzet(slots[41 + (i % 2)]), 200)
      const voor = resend.verstuurd.length
      assert.equal(await verzet(slots[42]), 429)
      assert.equal(resend.verstuurd.length, voor)
    })
  })

  console.log(`\n${n} tests geslaagd\n`)
}
main().catch((e) => { console.error(e); process.exit(1) })
