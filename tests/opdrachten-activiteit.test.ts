// Activiteit op een kaart in de Pipeline: één tijdlijn uit notities,
// systeemregels, taken en mails, nieuwste eerst en zonder dubbels.
//
//   npx tsx tests/opdrachten-activiteit.test.ts

import assert from 'node:assert/strict'
import { bouwActiviteit, soortVanRegel, relatief, volledig } from '../lib/opdrachten-activiteit'
import { verplaatsTekst } from '../lib/opdrachten-kanban'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nActiviteit op een kaart\n')

const notitie = (id: string, tekst: string, op: string, soort: 'notitie' | 'systeem' = 'notitie', naam: string | null = 'Bram') =>
  ({ id, tekst, soort, auteur_user_id: soort === 'notitie' ? 'u1' : null, auteur_email: null, auteur_naam: naam, created_at: op })

test('1. Systeemregels krijgen een soort uit hun tekst', () => {
  assert.equal(soortVanRegel(verplaatsTekst('open', 'voorstel_voorgelegd', { via: 'mail' })!), 'fase')
  assert.equal(soortVanRegel(verplaatsTekst('contract_verstuurd', 'getekend', { automatisch: 'contract getekend' })!), 'fase')
  assert.equal(soortVanRegel(verplaatsTekst('open', 'geen_interesse', { reden: 'te duur' })!), 'fase')
  assert.equal(soortVanRegel('Mail verstuurd aan jan@voorbeeld.be: "Even polsen"'), 'mail')
  assert.equal(soortVanRegel('Taak in de agenda: Opvolgen, deadline 3 dec. 2026, voor Marco (NextGenMedia)'), 'taak')
  assert.equal(soortVanRegel('De taak "Bellen" kon niet in de agenda (fout).'), 'taak')
  assert.equal(soortVanRegel('Offerte "Website": de kaart staat nu in Offerte gestuurd.'), 'offerte')
  assert.equal(soortVanRegel('De klant opende de offerte "Website" (gsm).'), 'offerte')
  assert.equal(soortVanRegel('Kaart aangemaakt bij het contract "Social media".'), 'contract')
  assert.equal(soortVanRegel('Voorstel klaar (Jonathan). Klaar om te versturen.'), 'voorstel')
  assert.equal(soortVanRegel('Afgerond: werkopdracht "Logo" is opgeleverd door Lisa.'), 'werk')
  assert.equal(soortVanRegel('In gang gezet op basis van de bevestigde offerte "X", zonder contract.'), 'fase')
  assert.equal(soortVanRegel('Pipeline NextGenSolutions: Afspraak → Voorstel.'), 'fase')
  assert.equal(soortVanRegel('Doorgegeven aan NextGenSolutions: AI-chatbot'), 'systeem')
})

test('2. Alles samen, nieuwste eerst; notities van mensen vallen op, systeemregels niet', () => {
  const lijst = bouwActiviteit({
    notities: [
      notitie('a', 'Klant belt vrijdag terug', '2026-12-01T09:00:00Z'),
      notitie('b', 'Naar Voorstel gestuurd (per mail)', '2026-12-01T10:00:00Z', 'systeem', null),
    ],
    gebeurtenissen: [{ sleutel: 'm1', soort: 'in', op: '2026-12-01T11:00:00Z', titel: 'Vraag over de prijs', wie: 'Jan', fragment: 'Kan het iets goedkoper?' }],
  })
  assert.deepEqual(lijst.map((i) => i.sleutel), ['g:m1', 'n:b', 'n:a'])
  assert.equal(lijst[0].soort, 'mail_in')
  assert.equal(lijst[0].tekst, 'Mail van Jan: Vraag over de prijs')
  assert.equal(lijst[0].detail, 'Kan het iets goedkoper?')
  assert.equal(lijst[1].mens, false)
  assert.equal(lijst[2].mens, true)
  assert.equal(lijst[2].notitieId, 'a')
  assert.equal(lijst[2].wie, 'Bram')
})

test('3. Geen dubbels: een mail die de app stuurde staat al als regel, offerte en contract uit de opvolging ook', () => {
  const lijst = bouwActiviteit({
    notities: [notitie('s', 'Mail verstuurd aan jan@voorbeeld.be: "Even polsen"', '2026-12-01T10:00:00Z', 'systeem')],
    gebeurtenissen: [
      { sleutel: 'u1', soort: 'uit', op: '2026-12-01T10:01:00Z', titel: 'Even polsen' },
      { sleutel: 'u2', soort: 'uit', op: '2026-12-01T15:00:00Z', titel: 'Iets anders' },
      { sleutel: 'o1', soort: 'offerte', op: '2026-11-30T10:00:00Z', titel: 'Website' },
      { sleutel: 'c1', soort: 'contract', op: '2026-11-30T10:00:00Z', titel: 'Website' },
      { sleutel: 'me', soort: 'meeting', op: '2026-11-29T10:00:00Z', titel: 'Kennismaking' },
    ],
  })
  assert.deepEqual(lijst.map((i) => i.sleutel), ['g:u2', 'n:s', 'g:me'])
  assert.equal(lijst[0].tekst, 'Mail van ons: Iets anders')
  assert.equal(lijst[2].soort, 'meeting')
})

test('4. Taken: afgevinkt komt erbij; gemaakt enkel als er nog geen regel "Taak in de agenda" is', () => {
  const lijst = bouwActiviteit({
    notities: [notitie('s', 'Taak in de agenda: Bellen, deadline 3 dec. 2026, voor Marco (NextGenMedia)', '2026-12-01T10:00:05Z', 'systeem')],
    taken: [
      { id: 't1', omschrijving: 'Bellen', created_at: '2026-12-01T10:00:00Z', afgerond_op: '2026-12-02T08:00:00Z', clickup_assignee_naam: 'Marco' },
      { id: 't2', omschrijving: 'Offerte opmaken', created_at: '2026-11-20T10:00:00Z', afgerond_op: null, clickup_assignee_naam: 'Bram' },
    ],
  })
  assert.deepEqual(lijst.map((i) => i.sleutel), ['ta:t1', 'n:s', 't:t2'])
  assert.equal(lijst[0].soort, 'taak_af')
  assert.equal(lijst[0].tekst, 'Taak afgevinkt: Bellen')
  assert.equal(lijst[2].tekst, 'Taak: Offerte opmaken, voor Bram')
})

test('5. Leeg = lege lijst; niets wordt verzonnen', () => {
  assert.deepEqual(bouwActiviteit({}), [])
  assert.deepEqual(bouwActiviteit({ notities: [], taken: [], gebeurtenissen: [] }), [])
})

test('6. Relatieve tijd in Belgische tijd, met de volledige datum voor bij hover', () => {
  const nu = new Date('2026-12-02T14:00:00Z') // 15:00 in Brussel
  assert.equal(relatief('2026-12-02T13:59:40Z', nu), 'net nu')
  assert.equal(relatief('2026-12-02T13:55:00Z', nu), '5 min geleden')
  assert.equal(relatief('2026-12-02T10:00:00Z', nu), '4 u geleden')
  assert.equal(relatief('2026-12-01T20:00:00Z', nu), 'gisteren')
  assert.equal(relatief('2026-11-28T10:00:00Z', nu), '4 dagen geleden')
  assert.equal(relatief('2026-11-10T10:00:00Z', nu), '3 weken geleden')
  assert.equal(relatief('2026-09-01T10:00:00Z', nu), '1 sep')
  assert.equal(relatief('2025-09-01T10:00:00Z', nu), '1 sep 2025')
  assert.equal(relatief('', nu), '')
  assert.match(volledig('2026-12-02T13:05:00Z'), /2 dec.* 2026 om 14:05/)
})

console.log(`\n${n} tests geslaagd\n`)
