// Shootplan nog niet verstuurd en meetings zonder mail naar de klant (8 dec 2026).
// Uitvoeren: npx tsx --test tests/shoot-verstuurd.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moetVersturen, namenLijst, verstuurDeadline, verstuurDringend, verstuurStand, verstuurZin } from '../lib/shoots/verstuurd'
import { klantMailStand } from '../lib/meetings/model'

const vandaag = '2026-12-08'
const mensen = [
  { naam: 'Jan Peeters', email: 'jan@voorbeeld.be' },
  { naam: 'Sara Janssens', email: 'Sara@Voorbeeld.be' },
  { naam: 'Zonder adres', email: '' },
]

test('geplande shoot naar niemand verstuurd = niemand, met iedereen met een adres', () => {
  const s = verstuurStand({ status: 'gepland', datum: '2026-12-15', betrokkenen: mensen }, [], vandaag)
  assert.equal(s.soort, 'niemand')
  assert.ok(moetVersturen(s))
  assert.deepEqual(s.open.map((p) => p.email), ['jan@voorbeeld.be', 'Sara@Voorbeeld.be'])
  assert.equal(verstuurZin(s), 'Het shootplan is nog naar niemand verstuurd.')
})

test('deels verstuurd: enkel wie het nog niet kreeg, hoofdletters tellen niet', () => {
  const s = verstuurStand({ status: 'gepland', datum: '2026-12-15', betrokkenen: mensen }, ['sara@voorbeeld.be'], vandaag)
  assert.equal(s.soort, 'deels')
  assert.ok(moetVersturen(s))
  assert.deepEqual(s.open.map((p) => p.naam), ['Jan Peeters'])
  assert.equal(verstuurZin(s), 'Jan kreeg het shootplan nog niet.')
})

test('iedereen verstuurd = niets te doen', () => {
  const s = verstuurStand({ status: 'gepland', datum: '2026-12-15', betrokkenen: mensen }, ['jan@voorbeeld.be', 'sara@voorbeeld.be'], vandaag)
  assert.equal(s.soort, 'iedereen')
  assert.equal(moetVersturen(s), false)
  assert.equal(verstuurZin(s), null)
})

test('niet nodig: concept, afgerond, geannuleerd, voorbij, zonder datum of zonder adressen', () => {
  for (const status of ['concept', 'afgerond', 'geannuleerd']) {
    assert.equal(verstuurStand({ status, datum: '2026-12-15', betrokkenen: mensen }, [], vandaag).soort, 'niet_nodig', status)
  }
  assert.equal(verstuurStand({ status: 'gepland', datum: '2026-12-07', betrokkenen: mensen }, [], vandaag).soort, 'niet_nodig', 'voorbij')
  assert.equal(verstuurStand({ status: 'gepland', datum: null, betrokkenen: mensen }, [], vandaag).soort, 'niet_nodig', 'geen datum')
  assert.equal(verstuurStand({ status: 'gepland', datum: '2026-12-15', betrokkenen: [{ naam: 'X', email: '' }] }, [], vandaag).soort, 'niet_nodig', 'geen adres')
  assert.equal(verstuurStand({ status: 'gepland', datum: vandaag, betrokkenen: mensen }, [], vandaag).soort, 'niemand', 'vandaag telt nog')
})

test('dubbele adressen tellen één keer', () => {
  const s = verstuurStand({ status: 'gepland', datum: '2026-12-15', betrokkenen: [...mensen, { naam: 'Jan bis', email: 'JAN@voorbeeld.be' }] }, [], vandaag)
  assert.ok(moetVersturen(s))
  assert.equal(s.open.length, 2)
})

test('namen netjes opgesomd', () => {
  const p = (naam: string) => ({ naam, email: `${naam.toLowerCase()}@x.be` })
  assert.equal(namenLijst([p('Jan')]), 'Jan')
  assert.equal(namenLijst([p('Jan'), p('Sara')]), 'Jan en Sara')
  assert.equal(namenLijst([p('Jan'), p('Sara'), p('Tom')]), 'Jan, Sara en Tom')
  assert.equal(namenLijst([p('Jan'), p('Sara'), p('Tom'), p('Lien'), p('Bo')]), 'Jan, Sara en 3 anderen')
})

test('deadline: de dag na het aanmaken, zeker 3 dagen voor de shoot, nooit voor het aanmaken', () => {
  assert.equal(verstuurDeadline('2026-12-04', '2026-12-15'), '2026-12-05')
  assert.equal(verstuurDeadline('2026-12-04', '2026-12-06'), '2026-12-04', 'shoot binnen 3 dagen: dezelfde dag')
  assert.equal(verstuurDeadline('2026-12-04', '2026-12-08'), '2026-12-05')
  assert.equal(verstuurDeadline('2026-12-04T15:00:00Z', '2026-12-07'), '2026-12-04')
})

test('dringend binnen 3 dagen', () => {
  assert.equal(verstuurDringend('2026-12-11', vandaag), true)
  assert.equal(verstuurDringend('2026-12-12', vandaag), false)
})

const basis = { status: 'ingepland', google_status: 'ok', meet_url: 'https://meet.google.com/abc', clickup_status: 'ok', herinnering_aan: true }

test('meeting: uitnodiging verstuurd = de klant kreeg een mail', () => {
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: 'verzonden', klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'ok', via: 'uitnodiging' })
  // Vroeger via Google (geen status, agenda in orde).
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: null, klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'ok', via: 'uitnodiging' })
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: 'in_bevestiging', bevestiging_status: 'verzonden', klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'ok', via: 'bevestiging' })
})

test('meeting: uitnodiging mislukt of niemand van de klant genodigd = open', () => {
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: 'mislukt', klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'open', waarom: 'mislukt' })
  assert.deepEqual(klantMailStand({ ...basis, google_status: 'fout', uitnodiging_status: null, klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'open', waarom: 'mislukt' })
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: null, klant_ontvangers: [], client_id: 'k1' }), { soort: 'open', waarom: 'geen_genodigden' })
})

test('meeting: een verstuurde extra mail telt, geannuleerd en intern zonder klant niet', () => {
  assert.deepEqual(klantMailStand({ ...basis, uitnodiging_status: 'mislukt', klant_ontvangers: [{ email: 'klant@x.be' }] }, 1), { soort: 'ok', via: 'mail' })
  assert.deepEqual(klantMailStand({ ...basis, status: 'geannuleerd', uitnodiging_status: 'mislukt', klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'niet_nodig' })
  assert.deepEqual(klantMailStand({ ...basis, klant_ontvangers: [], client_id: null }), { soort: 'niet_nodig' })
  assert.deepEqual(klantMailStand({ ...basis, google_status: 'bezig', uitnodiging_status: null, klant_ontvangers: [{ email: 'klant@x.be' }] }), { soort: 'wacht' })
})
