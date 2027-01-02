// Agenda 6 dec 2026: reistijd vanaf Corda Campus, camera of pin, lijstvoorstel en kleur van de klant.
// Uitvoeren: npx tsx tests/agenda-reistijd.test.ts
import assert from 'node:assert/strict'
import { isKantoor, isRijAdres, reisMinuten, reisZones, reisTekst, heeftRit, adresPast, adresVarianten, reisSleutel, registerVarianten, isBuitenland, opnieuwNaMs, NIET_GEVONDEN, reisAdresVan } from '../lib/agenda/reistijd'
import { lijstVoorstellen } from '../lib/agenda/lijst-voorstel'
import { waarIs, kleurVan, mapVanKlant, shootReisAdressen, type Item, type KleurContext } from '../lib/agenda/model'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nAgenda: reistijd, icoontjes, lijst en kleur\n')

test('Kantoor = geen rit, in elke schrijfwijze', () => {
  assert.equal(isKantoor('Corda Campus, gebouw 6A, Kempische Steenweg 293/16 B, 3500 Hasselt'), true)
  assert.equal(isKantoor('Corda campus'), true)
  assert.equal(isKantoor('kempische steenweg 293'), true)
  assert.equal(isKantoor('Op kantoor'), true)
  assert.equal(isRijAdres('Corda Campus'), false)
  assert.equal(isRijAdres('Antwerpen'), true)
})

test('Een vergaderlink of "online" is geen plaats om naartoe te rijden', () => {
  assert.equal(isRijAdres('https://meet.google.com/abc-defg-hij'), false)
  assert.equal(isRijAdres('teams.microsoft.com/l/meetup'), false)
  assert.equal(isRijAdres('Online'), false)
  assert.equal(isRijAdres(''), false)
  assert.equal(isRijAdres(null), false)
})

test('Rijtijd afgerond op 5 minuten: Zonhoven 10, Antwerpen 65, naast de deur niets', () => {
  assert.equal(reisMinuten(623), 10)
  assert.equal(reisMinuten(3801), 65)
  assert.equal(reisMinuten(90), 0)
  assert.equal(reisMinuten(150), 5)
  assert.equal(reisMinuten(Number.NaN), 0)
})

test('Zones: heen vóór en terug na de meeting, nooit buiten de dag', () => {
  assert.deepEqual(reisZones(600, 660, 10), { heen: { van: 590, tot: 600 }, terug: { van: 660, tot: 670 } })
  assert.deepEqual(reisZones(30, 1430, 60), { heen: { van: 0, tot: 30 }, terug: { van: 1430, tot: 1440 } })
  assert.deepEqual(reisZones(600, 660, 0), { heen: null, terug: null })
  // Terug van een andere plaats: een andere rijtijd.
  assert.deepEqual(reisZones(600, 660, 40, 10), { heen: { van: 560, tot: 600 }, terug: { van: 660, tot: 670 } })
  assert.equal(reisTekst(10), '10 min')
  assert.equal(reisTekst(65), '1 u 5')
  assert.equal(reisTekst(60), '1 u')
})

// Sinds 6 dec 2026 (op vraag): alles met een uur en een locatie krijgt een rit, ook een taak of een shoot.
test('Welke items krijgen een rit: alles met een uur en een adres buiten het kantoor', () => {
  const basis = { heel_dag: false, start_op: '2026-12-09T09:00:00Z', eind_op: '2026-12-09T10:00:00Z' }
  assert.equal(heeftRit({ ...basis, locatie: 'Antwerpen' }), true)
  assert.equal(heeftRit({ ...basis, locatie: 'Corda Campus, gebouw 6A' }), false)
  assert.equal(heeftRit({ ...basis, locatie: 'Microsoft Teams-vergadering' }), false)
  assert.equal(heeftRit({ ...basis, heel_dag: true, locatie: 'Antwerpen' }), false)
  assert.equal(heeftRit({ ...basis, start_op: null, locatie: 'Antwerpen' }), false)
  // Zonder einduur: wel de heenrit.
  assert.equal(heeftRit({ ...basis, eind_op: null, locatie: 'Antwerpen' } as never), true)
  // Een shoot: het adres van de eerste plaats, ook als de getoonde locatie enkel namen zijn.
  assert.equal(heeftRit({ ...basis, locatie: 'Toonzaal · Werkplaats', reisAdres: 'Nijverheidsweg 10, 3960 Bree' }), true)
  assert.equal(reisAdresVan({ locatie: 'Toonzaal · Werkplaats', reisAdres: 'Nijverheidsweg 10, 3960 Bree' }), 'Nijverheidsweg 10, 3960 Bree')
})

test('Online vergaderingen zijn geen plaats, een adres met "online" in de naam wel', () => {
  for (const a of ['Microsoft Teams-vergadering', 'Teams meeting', 'Zoom', 'Zoom meeting', 'Google Meet', 'Webex', 'Online', 'Telefonisch', 'https://teams.microsoft.com/l/x']) assert.equal(isRijAdres(a), false, a)
  assert.equal(isRijAdres('Online Marketing BV, Kerkstraat 5, 3500 Hasselt'), true)
  assert.equal(isRijAdres('Zoomstraat 4, 3500 Hasselt'), true)
})

test('Een fout van de kaart is geen "niet gevonden": na 10 minuten opnieuw, niet gevonden pas na een week', () => {
  assert.equal(opnieuwNaMs(NIET_GEVONDEN), 7 * 24 * 3_600_000)
  assert.equal(opnieuwNaMs('De kaart antwoordt niet'), 10 * 60_000)
  // De oude melding van de eerste versie telde storingen als niet gevonden: die proberen we opnieuw.
  assert.equal(opnieuwNaMs('Adres niet (zeker) gevonden'), 10 * 60_000)
})

test('Adressenregister: straat en nummer met elk woord als gemeente, enkel in België', () => {
  assert.deepEqual(registerVarianten('Pyxis College Lanaken Stationsstraat 232'), ['Stationsstraat 232, Lanaken', 'Stationsstraat 232, College', 'Stationsstraat 232, Pyxis'])
  assert.deepEqual(registerVarianten('Antwerpen'), [])
  assert.equal(isBuitenland('Antwerpenlaan, 5628 XH Eindhoven, Nederland'), true)
  assert.equal(isBuitenland('Roosterstraat 12, 3510 Hasselt'), false)
})

test('Shoot op meerdere plaatsen: heen naar de eerste plaats van het programma, terug van de laatste', () => {
  const locaties = [{ naam: 'Toonzaal', adres: 'Nijverheidsweg 10, 3960 Bree' }, { naam: 'Werf', adres: 'Kerkstraat 1, 3500 Hasselt' }, { naam: 'Kantoor', adres: '' }]
  const programma = [{ van: '13:00', locatie: 'Werf' }, { van: '9:30', locatie: 'Toonzaal' }, { van: '15:00', locatie: 'Kantoor' }]
  assert.deepEqual(shootReisAdressen(locaties, programma), { heen: 'Nijverheidsweg 10, 3960 Bree', terug: 'Kerkstraat 1, 3500 Hasselt' })
  // Eén plaats of geen programma: het eerste adres, geen aparte terugrit.
  assert.deepEqual(shootReisAdressen(locaties, []), { heen: 'Nijverheidsweg 10, 3960 Bree', terug: null })
  assert.deepEqual(shootReisAdressen(null, null), { heen: null, terug: null })
})

test('Een gevonden adres moet passen: "Kantoor Bram" wordt geen CM-kantoor in Zoutleeuw', () => {
  assert.equal(adresPast('Kantoor Bram', 'CM-kantoor Zoutleeuw, Sint-Truidensesteenweg 28, 3440 Zoutleeuw'), false)
  assert.equal(adresPast('Kantoor GRCE', 'Oud Kantoorstraat - Grensweg, 3620 Lanaken'), false)
  assert.equal(adresPast('Antwerpen', 'Antwerpen'), true)
  assert.equal(adresPast('Fruit At Work, Senator A. Jeurissenlaan 1154/Bus 4, 3520 Zonhoven', 'Senator A. Jeurissenlaan 1154, 3520 Zonhoven'), true)
  // Een andere postcode dan gevraagd = niet hetzelfde adres.
  assert.equal(adresPast('Stationsstraat 5, 3500 Hasselt', 'Stationsstraat 5, 3600 Genk'), false)
  assert.equal(reisSleutel('  Antwerpen,  '), 'antwerpen')
})

test('Wat de kaart niet kent, vragen we eenvoudiger: zonder bus, zonder naam, dan enkel de gemeente', () => {
  assert.deepEqual(adresVarianten('Fruit At Work, Senator A. Jeurissenlaan 1154/Bus 4, 3520 Zonhoven'), [
    'Fruit At Work, Senator A. Jeurissenlaan 1154/Bus 4, 3520 Zonhoven',
    'Fruit At Work, Senator A. Jeurissenlaan 1154, 3520 Zonhoven',
    'Senator A. Jeurissenlaan 1154, 3520 Zonhoven',
    '3520 Zonhoven',
  ])
  assert.deepEqual(adresVarianten('Antwerpen'), ['Antwerpen'])
})

test('Camera voor Google Meet, pin voor een adres', () => {
  const m = (x: Partial<Item>) => waarIs({ bron: 'meeting', soort: 'meeting', locatie: null, meet_url: null, ...x })
  assert.deepEqual(m({}), { online: true, locatie: false })
  assert.deepEqual(m({ locatie: 'Antwerpen' }), { online: false, locatie: true })
  assert.deepEqual(m({ locatie: 'Antwerpen', meet_url: 'https://meet.google.com/x' }), { online: true, locatie: true })
  assert.deepEqual(m({ bron: 'ag', soort: 'taak' }), { online: false, locatie: false })
  assert.deepEqual(m({ bron: 'ag', meet_url: 'https://meet.google.com/x' }), { online: true, locatie: false })
})

const boom = {
  mappen: [
    { id: 'm1', parent_id: null, naam: 'Metaalwerken Bartels', client_id: 'k1' },
    { id: 'm2', parent_id: null, naam: 'Bartels', client_id: null },
    { id: 'm3', parent_id: null, naam: 'NextGenMedia', client_id: null },
  ],
  lijsten: [
    { id: 'l1', map_id: 'm1', naam: 'Contentkalender' },
    { id: 'l2', map_id: 'm1', naam: 'Taken' },
    { id: 'l3', map_id: 'm2', naam: 'List' },
    { id: 'l4', map_id: 'm3', naam: 'Taken' },
  ],
}

test('Lijstvoorstel uit de klant: gewone lijst eerst, contentkalender achteraan', () => {
  assert.deepEqual(lijstVoorstellen(boom, { clientId: 'k1' }), ['l2', 'l1'])
})

test('Lijstvoorstel uit de titel: langste mapnaam eerst, eigen bedrijf telt niet', () => {
  assert.deepEqual(lijstVoorstellen(boom, { titel: 'Briefing shoot Metaalwerken Bartels' }), ['l2', 'l1', 'l3'])
  assert.deepEqual(lijstVoorstellen(boom, { titel: 'Overleg NextGenMedia' }), [])
  assert.deepEqual(lijstVoorstellen(boom, { titel: 'Kennismaking' }), [])
})

test('Meeting met een klant maar zonder lijst: de kleur van de map van die klant', () => {
  const c: KleurContext = {
    klantKleuren: {}, labels: {},
    lijsten: {},
    mappen: { m1: { id: 'm1', space_id: 's', parent_id: null, naam: 'Metaalwerken Bartels', kleur: '#f59e0b', client_id: 'k1', prive: false, volgorde: 0, clickup_id: null } },
  }
  assert.equal(mapVanKlant('k1', c.mappen), 'm1')
  const i = { kleur: null, client_id: 'k1', lijst_id: null, labels: [], clickup_status_kleur: null, status: 'open', bron: 'meeting', bedrijf: null } as const
  assert.equal(kleurVan(i as never, c, 'map'), '#f59e0b')
  // Zonder klant en zonder lijst: het groen van een meeting, zoals vroeger.
  assert.equal(kleurVan({ ...i, client_id: null } as never, c, 'map'), '#bbf7d0')
})

console.log(`\n${n} tests geslaagd\n`)
