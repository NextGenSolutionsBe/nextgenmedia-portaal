// Scripts bij een shoot: plakken, opmaak, spreektijd en afvinken (3 dec 2026).
// Uitvoeren: npx tsx tests/shoot-scripts.test.ts
import assert from 'node:assert/strict'
import {
  scriptsUitTekst, scriptBlokken, spreekSeconden, duurTekst, normaliseerScripts, scriptStand, opnamesUit, inlineDelen, zonderSterren, scriptTitel, schoneTekst,
} from '../lib/shoots/scripts'
import { normaliseerPlan, LEEG_PLAN, voegVoorstelSamen } from '../lib/shoots/model'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nScripts bij een shoot\n')

test('plakken zonder koppen = één script, niets valt weg', () => {
  const t = 'Wist je dat 8 op de 10 klanten eerst online kijken?\n\nBij Bakkerij Peeters bakken we elke ochtend vers.\nKom langs!'
  const s = scriptsUitTekst(t)
  assert.equal(s.length, 1)
  assert.equal(s[0].titel, '')
  assert.equal(s[0].tekst, t)
})

test('eerste korte regel zonder punt wordt de titel', () => {
  const s = scriptsUitTekst('Achter de schermen\n\nHook: Zo begint onze dag.\nWe openen om 6 uur.')
  assert.equal(s.length, 1)
  assert.equal(s[0].titel, 'Achter de schermen')
  assert.equal(s[0].tekst, 'Hook: Zo begint onze dag.\nWe openen om 6 uur.')
  // Een zin of een label is geen titel.
  assert.equal(scriptsUitTekst('Hallo allemaal.\nWelkom.')[0].titel, '')
  assert.equal(scriptsUitTekst('Hook: Wist je dat?\nTweede regel')[0].titel, '')
})

test('splitsen op koppen als "Reel 2: …", "Script 3", "## Video 1" en een scheidingslijn', () => {
  const t = [
    'Reel 1: Achter de schermen', 'Hook: Zo begint onze dag.', 'Tekst.',
    '', '**Reel 2:** Ons team', 'Maak kennis met Jan.',
    '## Video 3', 'Over ons.',
    '---', 'Losse tekst na een lijn',
    'SCRIPT 5 - Afsluiter', 'Tot ziens!',
  ].join('\n')
  const s = scriptsUitTekst(t)
  assert.deepEqual(s.map((x) => x.titel), ['Reel 1: Achter de schermen', 'Reel 2: Ons team', 'Video 3', '', 'SCRIPT 5: Afsluiter'])
  assert.equal(s[0].tekst, 'Hook: Zo begint onze dag.\nTekst.')
  assert.equal(s[1].tekst, 'Maak kennis met Jan.')
  assert.equal(s[3].tekst, 'Losse tekst na een lijn')
  assert.equal(s[4].tekst, 'Tot ziens!')
})

test('geen valse splitsing: uren, zinnen en scènes blijven in hetzelfde script', () => {
  const t = 'Video 10:00 opbouw\nScène 1: buiten\nScène 2: binnen\nWe posten 1 video per week.'
  const s = scriptsUitTekst(t)
  assert.equal(s.length, 1)
  assert.match(s[0].tekst, /Scène 2: binnen/)
})

test('een inleiding vóór de eerste kop blijft bewaard', () => {
  const s = scriptsUitTekst('Scripts voor december\n\nReel 1\nTekst één\nReel 2\nTekst twee')
  assert.deepEqual(s.map((x) => [x.titel, x.tekst]), [['', 'Scripts voor december'], ['Reel 1', 'Tekst één'], ['Reel 2', 'Tekst twee']])
})

test('opmaak: koppen, labels, opsomming, nummering, regie en witruimte', () => {
  const b = scriptBlokken('# Intro\nHOOK\nHook: Wist je dat?\n**Voice-over:** Welkom bij ons.\n\n\n- Tip één\n2. Stap twee\n(kijkt in de camera)\n[b-roll van de oven]\nDan zeggen we samen heel luid: hallo\nOm 10:00 beginnen we.\nhttps://nextgenmedia.be')
  assert.deepEqual(b.map((x) => x.soort), ['kop', 'kop', 'label', 'label', 'wit', 'punt', 'nummer', 'regie', 'regie', 'tekst', 'tekst', 'tekst'])
  assert.deepEqual(b[2], { soort: 'label', label: 'Hook', tekst: 'Wist je dat?' })
  assert.deepEqual(b[3], { soort: 'label', label: 'Voice-over', tekst: 'Welkom bij ons.' })
  assert.deepEqual(b[6], { soort: 'nummer', nr: '2', tekst: 'Stap twee' })
  assert.deepEqual(b[7], { soort: 'regie', tekst: 'kijkt in de camera' })
})

test('vet in de tekst: op het scherm als nadruk, in de pdf zonder sterretjes', () => {
  assert.deepEqual(inlineDelen('Kom **vandaag** nog langs'), [{ tekst: 'Kom ', vet: false }, { tekst: 'vandaag', vet: true }, { tekst: ' nog langs', vet: false }])
  assert.equal(zonderSterren('Kom **vandaag** nog __langs__'), 'Kom vandaag nog langs')
})

test('spreektijd: ± 150 woorden per minuut, regie en beeld tellen niet', () => {
  const tien = 'een twee drie vier vijf zes zeven acht negen tien'
  assert.equal(spreekSeconden(tien), 5)
  assert.equal(spreekSeconden(Array(10).fill(tien).join(' ')), 40) // 100 woorden = 40 sec
  assert.equal(spreekSeconden(`${tien}\n(lacht en kijkt weg naar de oven daar achteraan)\nBeeld: close-up van de oven met brood en een bakker`), 5)
  assert.equal(spreekSeconden(''), 0)
  assert.equal(duurTekst(0), '')
  assert.equal(duurTekst(35), '± 35 sec')
  assert.equal(duurTekst(80), '± 1 min 20 sec')
  assert.equal(duurTekst(120), '± 2 min')
})

test('normaliseren: lege weg, id blijft, dubbel id = nieuw, grenzen', () => {
  const s = normaliseerScripts([
    { id: 'abcd-1', titel: '  Reel 1 ', tekst: 'Tekst\r\n\r\n\r\n\r\nmeer' },
    { id: 'abcd-1', titel: 'Kopie', tekst: 'x' },
    { titel: '', tekst: '   ' },
    'onzin',
  ])
  assert.equal(s.length, 2)
  assert.equal(s[0].id, 'abcd-1')
  assert.equal(s[0].titel, 'Reel 1')
  assert.equal(s[0].tekst, 'Tekst\n\nmeer')
  assert.notEqual(s[1].id, 'abcd-1')
  assert.equal(normaliseerScripts(Array.from({ length: 80 }, (_, i) => ({ tekst: `s${i}` }))).length, 60)
  assert.equal(scriptTitel({ titel: '' }, 2), 'Script 3')
  assert.equal(schoneTekst('a  \n\n\n\nb\n\n'), 'a\n\nb')
})

test('afvinken: stand telt enkel scripts die er nog staan', () => {
  const o = opnamesUit([
    { script_id: 'aaaa-1', opgenomen_op: '2026-12-11T10:00:00Z', opgenomen_door: 'Bram' },
    { script_id: 'weg-weg', opgenomen_op: '2026-12-11T10:05:00Z', opgenomen_door: null },
  ])
  assert.deepEqual(o['aaaa-1'], { op: '2026-12-11T10:00:00Z', door: 'Bram' })
  assert.deepEqual(scriptStand([{ id: 'aaaa-1' }, { id: 'bbbb-2' }], o), { opgenomen: 1, totaal: 2 })
  assert.deepEqual(scriptStand([], null), { opgenomen: 0, totaal: 0 })
})

test('het plan bewaart scripts; het AI-voorstel raakt ze nooit aan', () => {
  const p = normaliseerPlan({ scripts: [{ id: 'aaaa-1', titel: 'Reel 1', tekst: 'Hallo' }] })
  assert.deepEqual(p.scripts, [{ id: 'aaaa-1', titel: 'Reel 1', tekst: 'Hallo' }])
  assert.deepEqual(normaliseerPlan({}).scripts, [])
  assert.deepEqual(LEEG_PLAN.scripts, [])
  const samen = voegVoorstelSamen(p, normaliseerPlan({ titel: 'Nieuw' }))
  assert.deepEqual(samen.scripts, p.scripts)
})

console.log(`\n${n} tests geslaagd\n`)
