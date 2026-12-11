// Media Planning (11 dec 2026): klantrijen voor meetings, shoots, Feedback mondeling
// en Ideeën & concepten; eigen agenda in de Meeting Planner.
//
//   npx tsx tests/media-planning-dec.test.ts

import assert from 'node:assert/strict'
import { klantRijen, feedbackRijen, ideeMaanden, leesCp } from '../lib/contentplanning/model'
import { eigenAgenda } from '../lib/meetings/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

const klanten = [
  { id: 'k-zon', company_name: 'Zonnebloem' },
  { id: 'k-aap', company_name: 'Aap bv' },
  { id: 'k-eigen', company_name: 'NextGenMedia' },
  { id: 'k-weg', company_name: 'Verborgen' },
  { id: 'k-geen', company_name: 'Geen social' },
  { id: 'k-inn', company_name: 'Inner Stance' },
]
const basis = {
  klanten,
  socialKlanten: ['k-zon', 'k-aap', 'k-eigen', 'k-weg'],
  bord_verborgen: ['k-weg'],
  meeting_verborgen: ['k-eigen'],
  meeting_extra: [{ key: 'inn_sll_k_j', naam: 'INN · K · J', client_id: 'k-inn' }],
}

test('meetings en shoots: alle socialmediaklanten, alfabetisch, plus de extra rij', () => {
  const r = klantRijen(basis)
  assert.deepEqual(r.map((x) => x.naam), ['Aap bv', 'Zonnebloem', 'INN · K · J'])
  assert.equal(r[2].extra, true)
  assert.equal(r[2].sleutel, 'inn_sll_k_j')
  assert.equal(r[2].clientId, 'k-inn')
})

test('geen klant weggelaten: een klant met mediastart of kwartaal staat er gewoon bij', () => {
  // Vroeger liet de shootlijst klanten met een kwartaalcyclus weg; nu dezelfde lijst als de meetings.
  const r = klantRijen({ ...basis, socialKlanten: [...basis.socialKlanten, 'k-geen'] })
  assert.ok(r.some((x) => x.naam === 'Geen social'))
})

test('een klant die ook als extra rij staat, komt er maar één keer in', () => {
  const r = klantRijen({ ...basis, socialKlanten: [...basis.socialKlanten, 'k-inn'] })
  assert.equal(r.filter((x) => x.clientId === 'k-inn').length, 1)
})

test('Feedback mondeling: klanten die die maand op het bord staan, plus wie al feedback heeft', () => {
  const rijen = klantRijen(basis)
  const bord = [{ client_id: 'k-zon', maand: '2026-12', actief: true }, { client_id: 'k-aap', maand: '2026-11', actief: true }]
  assert.deepEqual(feedbackRijen(rijen, bord, '2026-12', new Set()).map((x) => x.naam), ['Zonnebloem', 'INN · K · J'])
  assert.deepEqual(feedbackRijen(rijen, bord, '2026-12', new Set(['k-aap'])).map((x) => x.naam), ['Aap bv', 'Zonnebloem', 'INN · K · J'])
})

test('Feedback mondeling zonder bord voor die maand: alle klanten', () => {
  assert.equal(feedbackRijen(klantRijen(basis), [], '2027-01', new Set()).length, 3)
})

test('ideeën: maand kiezen van nu tot een jaar later', () => {
  const m = ideeMaanden('2026-12')
  assert.equal(m.length, 13)
  assert.equal(m[0], '2026-12')
  assert.equal(m[1], '2027-01')
  assert.equal(m[12], '2027-12')
})

test('opgeslagen instellingen: geen SLL, geen community, geen content inplannen meer als beginwaarde', () => {
  const cp = leesCp(null)
  assert.ok(!/Straight/i.test(cp.vaste_sub))
  assert.ok(!cp.vaste_taken.some((t) => ['inn_community', 'inn_inplannen'].includes(t.key)))
})

test('Meeting Planner: de eigen agenda (handtekening = eigen adres) gaat voor', () => {
  const agendas = [
    { id: 'a-collega', status: 'connected', provider: 'google', signature_email: 'collega@voorbeeld.be' },
    { id: 'a-ik', status: 'connected', provider: 'google', signature_email: 'Ik@Voorbeeld.be ' },
  ]
  assert.equal(eigenAgenda(agendas, 'ik@voorbeeld.be'), 'a-ik')
  assert.equal(eigenAgenda(agendas, 'iemand@voorbeeld.be'), null)
  assert.equal(eigenAgenda(agendas, null), null)
  // Niet gekoppeld of geen Google: niet als standaard kiezen.
  assert.equal(eigenAgenda([{ ...agendas[1], status: 'disconnected' }], 'ik@voorbeeld.be'), null)
  assert.equal(eigenAgenda([{ ...agendas[1], provider: 'outlook' }], 'ik@voorbeeld.be'), null)
})

console.log(`\n${n} tests geslaagd`)
