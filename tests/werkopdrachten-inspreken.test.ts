// Werkopdracht inspreken: wat de AI teruggeeft nakijken.
// Uitvoeren: npx tsx --test tests/werkopdrachten-inspreken.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leesInspraakVoorstel, zoekKlant, zoekMedewerker, sleutel, inspraakPrompt, type InspraakContext } from '../lib/werkopdrachten/inspreken'

const ctx: InspraakContext = {
  vandaag: '2026-11-29',
  medewerkers: [
    { id: 'a', naam: 'Alida De Smet', functie: 'Foto & videograaf' },
    { id: 'b', naam: 'Arthur Smeets', functie: 'Foto & videograaf' },
    { id: 'd', naam: 'Dilara Kaya', functie: 'Grafisch ontwerp' },
  ],
  klanten: [{ id: 'p', naam: 'PeppedUp(BV)' }, { id: 'e', naam: 'Era Nobis NV' }, { id: 'b1', naam: 'Bakkerij Peeters' }, { id: 'b2', naam: 'Bakkerij Janssens' }],
}

test('namen en klanten zoals ze gezegd worden', () => {
  assert.equal(sleutel('PeppedUp(BV)'), 'peppedup')
  assert.equal(zoekMedewerker('Dilara', ctx.medewerkers), 'd')
  assert.equal(zoekMedewerker('arthur smeets', ctx.medewerkers), 'b')
  assert.equal(zoekMedewerker('Jonas', ctx.medewerkers), null)
  assert.equal(zoekKlant('Pepped Up', ctx.klanten), 'p')
  assert.equal(zoekKlant('era nobis', ctx.klanten), 'e')
  assert.equal(zoekKlant('Bakkerij', ctx.klanten), null) // twee bakkerijen: niet gokken
})

test('voorstel nakijken: niets verzonnen, datums binnen bereik, links enkel uit de tekst', () => {
  const zin = 'Dilara en Jonas, voor Pepped Up tegen vrijdag 4 december drie ideeën. Zie https://youtu.be/dQw4w9WgXcQ'
  const v = leesInspraakVoorstel({
    titel: 'Drie AI-video-ideeën voor PeppedUp', medewerkers: ['Dilara', 'Jonas'], klant: 'Pepped Up',
    start: '2026-12-10', deadline_dag: '2026-12-04', deadline_uur: '17u', geschatte_uren: '6,5', prioriteit: 'heel dringend',
    briefing: 'Bedenk drie ideeën.', interne_notitie: 'Klant betaalt € 2.400', fases: [{ naam: 'Ideeën', deadline: '2026-12-04' }, { naam: '' }],
    taken: [{ titel: 'Ideeën uitschrijven', fase: 0 }, { titel: 'X', fase: 5 }, { titel: 'Moodboard', fase: 9 }],
    links: [{ url: 'https://youtu.be/dQw4w9WgXcQ', titel: 'Voorbeeld' }, { url: 'https://verzonnen.be/x' }],
  }, ctx, zin)
  assert.ok(v)
  assert.deepEqual(v!.personeel_ids, ['d'])
  assert.deepEqual(v!.nietGevonden, ['Jonas'])
  assert.equal(v!.client_id, 'p')
  assert.equal(v!.start_op, null) // start na de deadline = misverstand
  assert.equal(v!.deadline_dag, '2026-12-04')
  assert.equal(v!.deadline_uur, '17:00')
  assert.equal(v!.geschatte_uren, 6.5)
  assert.equal(v!.prioriteit, 'normaal')
  assert.equal(v!.interne_notitie, 'Klant betaalt € 2.400')
  assert.deepEqual(v!.fases, [{ naam: 'Ideeën', deadline: '2026-12-04' }])
  assert.deepEqual(v!.taken.map((t) => [t.titel, t.fase]), [['Ideeën uitschrijven', 0], ['Moodboard', null]])
  assert.deepEqual(v!.links, [{ titel: 'Voorbeeld', url: 'https://youtu.be/dQw4w9WgXcQ' }])
})

test('zonder titel geen voorstel; datums ver weg vallen weg', () => {
  assert.equal(leesInspraakVoorstel({ titel: '' }, ctx, 'x'), null)
  assert.equal(leesInspraakVoorstel(null, ctx, 'x'), null)
  const v = leesInspraakVoorstel({ titel: 'Iets doen', deadline_dag: '2029-01-01', deadline_uur: '17:00' }, ctx, 'iets')
  assert.equal(v!.deadline_dag, null)
  assert.equal(v!.deadline_uur, null)
})

test('de opdracht aan de AI bevat geen bedragen-regel-loze tekst en wel de dag van vandaag', () => {
  const p = inspraakPrompt('Dilara, maak iets', ctx, 'Bram')
  assert.match(p, /zondag 2026-11-29/)
  assert.match(p, /NOOIT in briefing/)
  assert.match(p, /Dilara Kaya · Grafisch ontwerp/)
})
