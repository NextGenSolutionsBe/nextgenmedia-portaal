// Agenda → Pipeline: een taak of interne meeting met één klik in de Pipeline.
// Uitvoeren: npx tsx --test tests/agenda-pipeline.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nieuweKaartFout, nieuweKaartBody, standaardVerantwoordelijke, taakDag, koppelRegel, koppelSleutel, zoekKaarten, type PipelineKeuze } from '../lib/agenda/pipeline'

type Nieuw = Extract<PipelineKeuze, { soort: 'nieuw' }>
const basis: Nieuw = { soort: 'nieuw', titel: 'Kennismaking', client_id: null, klant_vrij: 'Bakkerij Peeters', merk: 'nextgenmedia', verantwoordelijke: 'Bram' }

test('nieuwe kaart: klant of prospect, waarover, bedrijf en verantwoordelijke zijn nodig', () => {
  assert.equal(nieuweKaartFout(basis), null)
  assert.match(nieuweKaartFout({ ...basis, klant_vrij: '  ' }) ?? '', /klant of prospect/)
  assert.equal(nieuweKaartFout({ ...basis, klant_vrij: null, client_id: '6f2d2d8e-1c1a-4b55-9a3e-2b6a1f0c9d11' }), null)
  assert.match(nieuweKaartFout({ ...basis, klant_vrij: null, client_id: 'nep' }) ?? '', /klant/)
  assert.match(nieuweKaartFout({ ...basis, titel: '' }) ?? '', /Waarover/)
  assert.match(nieuweKaartFout({ ...basis, verantwoordelijke: null }) ?? '', /verantwoordelijk/)
  assert.match(nieuweKaartFout({ ...basis, merk: 'iets' as never }) ?? '', /NextGenMedia/)
})

test('de kaart komt in Afspraak, precies zoals een nieuwe kaart in de Pipeline', () => {
  assert.deepEqual(nieuweKaartBody(basis), { titel: 'Kennismaking', klant_vrij: 'Bakkerij Peeters', merk: 'nextgenmedia', verantwoordelijke: 'Bram', status: 'open' })
  const metKlant = nieuweKaartBody({ ...basis, client_id: '6f2d2d8e-1c1a-4b55-9a3e-2b6a1f0c9d11', klant_vrij: 'genegeerd' })
  assert.equal(metKlant.client_id, '6f2d2d8e-1c1a-4b55-9a3e-2b6a1f0c9d11')
  assert.equal('klant_vrij' in metKlant, false, 'een bestaande klant, geen vrije naam erbij')
})

test('standaard verantwoordelijke: jijzelf, enkel Marco, Bram of Chiara', () => {
  assert.equal(standaardVerantwoordelijke('Bram Reinquin'), 'Bram')
  assert.equal(standaardVerantwoordelijke('Chiara'), 'Chiara')
  assert.equal(standaardVerantwoordelijke('Jonathan De Prest'), null)
  assert.equal(standaardVerantwoordelijke(null), null)
})

test('dag van de taak: de deadline, anders wanneer je eraan werkt (Belgische tijd)', () => {
  assert.equal(taakDag({ deadline_op: '2026-12-08T16:00:00Z' }), '2026-12-08')
  assert.equal(taakDag({ start_op: '2026-12-08T23:30:00Z' }), '2026-12-09', 'half 1 in de nacht is al de volgende dag')
  assert.equal(taakDag({}), null)
})

test('regel op de kaart', () => {
  assert.equal(koppelRegel({ titel: 'Offerte opmaken', deadline_op: '2026-12-08T16:00:00Z' }), 'Taak uit de agenda: Offerte opmaken, deadline di 8 dec')
  assert.equal(koppelRegel({ titel: 'Kennismaking', soort: 'meeting', start_op: '2026-12-09T13:00:00Z' }), 'Meeting uit de agenda: Kennismaking, wo 9 dec 14:00')
  assert.equal(koppelRegel({ titel: 'Bellen' }), 'Taak uit de agenda: Bellen')
  assert.equal(koppelSleutel('abc'), 'agenda:abc')
})

test('kaarten zoeken: lopend, op naam, recentste eerst', () => {
  const k = [
    { naam: 'Bakkerij Peeters (sociale media)', afgesloten: false, bijgewerkt: '2026-12-01' },
    { naam: 'Bakkerij Peeters (website)', afgesloten: true, bijgewerkt: '2026-12-03' },
    { naam: 'Café Zürich (AI-automatisatie)', afgesloten: false, bijgewerkt: '2026-12-02' },
  ]
  assert.deepEqual(zoekKaarten(k, '').map((x) => x.naam), ['Café Zürich (AI-automatisatie)', 'Bakkerij Peeters (sociale media)'])
  assert.deepEqual(zoekKaarten(k, 'peeters').map((x) => x.naam), ['Bakkerij Peeters (sociale media)'])
  assert.deepEqual(zoekKaarten(k, 'cafe zurich').map((x) => x.naam), ['Café Zürich (AI-automatisatie)'], 'zonder accenten')
  assert.equal(zoekKaarten(k, 'x', 1).length, 0)
})
