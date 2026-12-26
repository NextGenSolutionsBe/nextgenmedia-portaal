// Shoot planner (2 dec 2026): agendabestand, Google Agenda, bevestigen, klikbare adressen in de mail en de weekweergave.
//
//   npx tsx tests/shoots-agenda.test.ts

import assert from 'node:assert/strict'
import {
  shootMoment, bouwShootIcs, googleAgendaLink, agendaTitel, agendaLocatie, icsBestandsnaam, bevestigStand, momentSleutel,
  magBevestigen, adresLinksInHtml, shootUid, type AgendaShoot,
} from '../lib/shoots/agenda'
import { maandagVan, weekDagen, weekLabel, selectie, blokVan, banen, snap, minOpHoogte } from '../lib/shoots/week'
import { normaliseerPlan, voegVoorstelSamen } from '../lib/shoots/model'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }

console.log('\nShoot planner: agenda, bevestigen en week\n')

const shoot = (x: Partial<AgendaShoot> = {}): AgendaShoot => ({
  id: '11111111-2222-3333-4444-555555555555', klant: 'Bakkerij Peeters', titel: 'Bedrijfsvideo', datum: '2026-12-05', status: 'gepland', doel: 'Video over het vakmanschap.',
  start: '09:00', einde: '12:30',
  locaties: [{ id: 'a', naam: 'Winkel', adres: 'Markt 1, 3500 Hasselt', contact: '', telefoon: '', notitie: '' }],
  programma: [{ id: 'p', van: '09:00', tot: '12:30', locatie: 'Winkel', wat: 'Interview en sfeerbeelden', wie: 'Bram' }],
  ...x,
})

test('Moment in UTC uit de Belgische tijd (winter en zomer), zonder uur een hele dag, zonder einde een uur', () => {
  assert.deepEqual(shootMoment(shoot()), { heleDag: false, start: '2026-12-05T08:00:00.000Z', einde: '2026-12-05T11:30:00.000Z' })
  assert.deepEqual(shootMoment(shoot({ datum: '2027-06-10', start: '09:00', einde: null })), { heleDag: false, start: '2027-06-10T07:00:00.000Z', einde: '2027-06-10T08:00:00.000Z' })
  assert.deepEqual(shootMoment(shoot({ start: null, einde: null })), { heleDag: true, dag: '2026-12-05', totDag: '2026-12-06' })
  assert.equal(shootMoment(shoot({ datum: '' })), null)
})

test('Agendabestand: uitnodiging met de ontvanger, vaste id, plaats, link en herinnering', () => {
  const ics = bouwShootIcs(shoot(), { methode: 'REQUEST', link: 'https://app.example/shoot/abc', genodigde: { naam: 'Jan Peeters', email: 'Jan@Peeters.be' }, volgnummer: 42, nu: new Date('2026-12-02T10:00:00Z') })!
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'))
  assert.ok(ics.includes('METHOD:REQUEST'))
  assert.ok(ics.includes(`UID:${shootUid(shoot().id)}`))
  assert.ok(ics.includes('DTSTART:20261205T080000Z'))
  assert.ok(ics.includes('DTEND:20261205T113000Z'))
  assert.ok(ics.includes('SUMMARY:Shoot: Bedrijfsvideo'))
  assert.ok(ics.includes('LOCATION:Winkel\\, Markt 1\\, 3500 Hasselt'))
  assert.ok(ics.includes('URL:https://app.example/shoot/abc'))
  assert.ok(ics.includes('ORGANIZER;CN="NextGenMedia":mailto:info@nextgenmedia.be'))
  assert.ok(ics.includes('RSVP=FALSE:mailto:jan@peeters.be'))
  assert.ok(ics.includes('TRIGGER:-P1D'))
  // Elke regel hoogstens 75 bytes (vouwen).
  for (const r of ics.split('\r\n')) assert.ok(new TextEncoder().encode(r).length <= 75, r)
})

test('Agendabestand: downloaden zonder genodigde, hele dag, en een geannuleerde shoot = annulering', () => {
  const ics = bouwShootIcs(shoot({ start: null, einde: null }), { methode: 'PUBLISH', link: null, genodigde: { naam: null, email: 'x@y.be' }, volgnummer: 1 })!
  assert.ok(ics.includes('METHOD:PUBLISH'))
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261205'))
  assert.ok(ics.includes('DTEND;VALUE=DATE:20261206'))
  assert.ok(!ics.includes('ATTENDEE'))
  const weg = bouwShootIcs(shoot({ status: 'geannuleerd' }), { methode: 'REQUEST', link: null, genodigde: { naam: null, email: 'x@y.be' }, volgnummer: 2 })!
  assert.ok(weg.includes('METHOD:CANCEL'))
  assert.ok(weg.includes('STATUS:CANCELLED'))
  assert.ok(!weg.includes('VALARM'))
  assert.equal(bouwShootIcs(shoot({ datum: '' }), { methode: 'PUBLISH', link: null, volgnummer: 1 }), null)
})

test('Titel, plaats bij meerdere locaties en bestandsnaam', () => {
  assert.equal(agendaTitel({ titel: 'Contentshoot Peeters', klant: 'Peeters' }), 'Contentshoot Peeters')
  assert.equal(agendaTitel({ titel: '', klant: 'Peeters' }), 'Shoot Peeters')
  const twee = shoot({
    locaties: [{ id: 'a', naam: 'Winkel', adres: 'Markt 1, Hasselt', contact: '', telefoon: '', notitie: '' }, { id: 'b', naam: 'Atelier', adres: 'Weg 2, Genk', contact: '', telefoon: '', notitie: '' }],
    programma: [{ id: '2', van: '13:00', tot: '', locatie: 'Winkel', wat: '', wie: '' }, { id: '1', van: '09:00', tot: '', locatie: 'Atelier', wat: '', wie: '' }],
  })
  assert.equal(agendaLocatie(twee), 'Atelier, Weg 2, Genk')
  assert.equal(icsBestandsnaam({ titel: 'Café & co: shoot', klant: null, datum: '2026-12-05' }), 'Cafe co shoot 2026-12-05.ics')
})

test('Google Agenda: datums in UTC, tijdzone, plaats en de link in de omschrijving', () => {
  const g = new URL(googleAgendaLink(shoot(), 'https://app.example/shoot/abc')!)
  assert.equal(g.hostname, 'calendar.google.com')
  assert.equal(g.searchParams.get('dates'), '20261205T080000Z/20261205T113000Z')
  assert.equal(g.searchParams.get('ctz'), 'Europe/Brussels')
  assert.equal(g.searchParams.get('location'), 'Winkel, Markt 1, 3500 Hasselt')
  assert.ok(g.searchParams.get('details')!.includes('https://app.example/shoot/abc'))
  assert.equal(new URL(googleAgendaLink(shoot({ start: null }), null)!).searchParams.get('dates'), '20261205/20261206')
})

test('Bevestigen: open, bevestigd, of gewijzigd als datum of uur daarna verschoof', () => {
  const s = shoot()
  assert.equal(bevestigStand({}, s), 'open')
  assert.equal(bevestigStand({ bevestigd_op: '2026-12-02T10:00:00Z', bevestigd_moment: momentSleutel(s) }, s), 'bevestigd')
  assert.equal(bevestigStand({ bevestigd_op: '2026-12-02T10:00:00Z', bevestigd_moment: momentSleutel(s) }, { ...s, start: '10:00' }), 'gewijzigd')
  // Een bevestiging zonder bewaard moment (vóór de migratie) blijft gewoon bevestigd.
  assert.equal(bevestigStand({ bevestigd_op: '2026-12-02T10:00:00Z', bevestigd_moment: null }, s), 'bevestigd')
  assert.equal(magBevestigen(s, '2026-12-02'), true)
  assert.equal(magBevestigen(s, '2026-12-06'), false)
  assert.equal(magBevestigen({ ...s, status: 'geannuleerd' }, '2026-12-02'), false)
})

test('Adressen in de mail klikbaar, nooit in een tag of een bestaande link', () => {
  const html = '<p style="x">We spreken af op Winkel, Markt 1, 3500 Hasselt.<br>En Markt 1, 3500 Hasselt-Zuid</p><a href="https://x">Markt 1, 3500 Hasselt</a><img alt="Markt 1, 3500 Hasselt">'
  const uit = adresLinksInHtml(html, ['Markt 1, 3500 Hasselt', 'Markt 1, 3500 Hasselt-Zuid'])
  assert.ok(uit.includes('<a href="https://www.google.com/maps/search/?api=1&amp;query=Markt%201%2C%203500%20Hasselt" target="_blank" style="color:inherit;text-decoration:underline">Markt 1, 3500 Hasselt</a>.'))
  assert.ok(uit.includes('query=Markt%201%2C%203500%20Hasselt-Zuid'))
  assert.ok(uit.includes('<a href="https://x">Markt 1, 3500 Hasselt</a>'))
  assert.ok(uit.includes('<img alt="Markt 1, 3500 Hasselt">'))
  // De mail-HTML is al ge-escapet (& = &amp;): het adres wordt toch herkend.
  assert.ok(adresLinksInHtml('<p>Café &amp; Co, Kerkstraat 1</p>', ['Café & Co, Kerkstraat 1']).includes('query=Caf%C3%A9%20%26%20Co%2C%20Kerkstraat%201" target="_blank" style="color:inherit;text-decoration:underline">Café &amp; Co, Kerkstraat 1</a>'))
  assert.equal(adresLinksInHtml('<p>niets</p>', []), '<p>niets</p>')
})

test('Week: maandag, dagen en label', () => {
  assert.equal(maandagVan('2026-12-02'), '2026-11-30')
  assert.equal(maandagVan('2026-12-06'), '2026-11-30')
  assert.equal(maandagVan('2026-11-30'), '2026-11-30')
  assert.deepEqual(weekDagen('2026-11-30').slice(-1), ['2026-12-06'])
  assert.equal(weekLabel('2026-11-30'), '30 nov – 6 dec 2026')
  assert.equal(weekLabel('2026-12-07'), '7 – 13 dec 2026')
  assert.equal(weekLabel('2026-12-28'), '28 dec 2026 – 3 jan 2027')
})

test('Week: slepen = vak van 15 minuten, naar boven ook, klikken = een uur, binnen het rooster', () => {
  assert.deepEqual(selectie(9 * 60 + 7, 11 * 60 + 40), { van: '09:00', tot: '11:45', vanMin: 540, totMin: 705 })
  assert.deepEqual(selectie(11 * 60 + 40, 9 * 60 + 7), { van: '09:00', tot: '11:45', vanMin: 540, totMin: 705 })
  assert.equal(selectie(600, 602).tot, '11:00')
  assert.equal(selectie(20 * 60 + 50, 20 * 60 + 50).tot, '21:00')
  assert.equal(selectie(20 * 60 + 59, 20 * 60 + 59).van, '20:45')
  assert.equal(selectie(5 * 60, 6 * 60).van, '07:00')
  assert.equal(snap(9 * 60 + 8), 9 * 60 + 15)
  assert.equal(minOpHoogte(96, 48), 9 * 60)
})

test('Week: shoots op hun uur, zonder uur bovenaan, overlap naast elkaar', () => {
  assert.deepEqual(blokVan({ start: '09:00', einde: '12:30' }), { top: 120, duur: 210 })
  assert.deepEqual(blokVan({ start: '9u30', einde: null }), { top: 150, duur: 60 })
  assert.deepEqual(blokVan({ start: '06:00', einde: '08:00' }), { top: 0, duur: 60 })
  assert.equal(blokVan({ start: null, einde: null }), null)
  const b = banen([{ id: 'a', top: 0, duur: 120 }, { id: 'b', top: 60, duur: 60 }, { id: 'c', top: 130, duur: 30 }, { id: 'd', top: 90, duur: 60 }])
  // a (0-120), b (60-120) en d (90-150) raken elkaar: drie banen; c (130-160) neemt de vrije eerste baan.
  assert.deepEqual(b.get('a'), { baan: 0, banen: 3 })
  assert.deepEqual(b.get('b'), { baan: 1, banen: 3 })
  assert.deepEqual(b.get('d'), { baan: 2, banen: 3 })
  assert.deepEqual(b.get('c'), { baan: 0, banen: 3 })
  assert.deepEqual(banen([{ id: 'x', top: 0, duur: 60 }, { id: 'y', top: 60, duur: 60 }]).get('y'), { baan: 0, banen: 1 })
})

test('Voorstel samenvoegen: adres en contact van een locatie blijven, lijsten worden aangevuld, een gekozen uur blijft', () => {
  const huidig = normaliseerPlan({
    locaties: [{ naam: 'Winkel', adres: 'Markt 1, Hasselt', telefoon: '0470 00 00 00' }, { naam: 'Kantoor', adres: 'Weg 2, Genk' }],
    programma: [{ van: '09:00', tot: '12:00', wat: '' }],
    paklijst: ['Camera A'], shotlist: ['Sfeerbeeld winkel'],
  })
  const v = normaliseerPlan({
    locaties: [{ naam: 'winkel', adres: '', contact: 'Jan' }],
    programma: [{ van: '', wat: 'Interview met Jan', locatie: 'Winkel' }],
    paklijst: ['camera a', 'Dasspeldmicrofoons (2)'], shotlist: ['Close-ups van het brood'],
  })
  const s = voegVoorstelSamen(huidig, v)
  assert.deepEqual(s.locaties.map((l) => `${l.naam}|${l.adres}|${l.contact}|${l.telefoon}`), ['Winkel|Markt 1, Hasselt|Jan|0470 00 00 00', 'Kantoor|Weg 2, Genk||'])
  assert.deepEqual(s.paklijst, ['Camera A', 'Dasspeldmicrofoons (2)'])
  assert.deepEqual(s.shotlist, ['Sfeerbeeld winkel', 'Close-ups van het brood'])
  // Het voorstel heeft geen uur: het gekozen vak blijft en krijgt wat er gebeurt.
  assert.deepEqual(s.programma.map((p) => `${p.van}-${p.tot} ${p.wat} @${p.locatie}`), ['09:00-12:00 Interview met Jan @Winkel'])
  // Met uren in het voorstel geldt het voorstel.
  const s2 = voegVoorstelSamen(huidig, normaliseerPlan({ programma: [{ van: '10:00', wat: 'Start' }] }))
  assert.deepEqual(s2.programma.map((p) => p.van), ['10:00'])
})

console.log(`\n${n} tests geslaagd\n`)
