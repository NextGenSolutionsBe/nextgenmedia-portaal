// Media Planning en contentkalender: is iets even niet te lezen, dan zegt het scherm dat, en geeft het geen raad die
// iemand dubbel werk laat doen. Uitvoeren: npx tsx --test tests/content-schermen-leesfout.test.ts
import { open, server, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

/* eslint-disable @typescript-eslint/no-require-imports */
const { AgendaKoppeling } = require('../app/admin/services/social-media/agenda-koppeling') as typeof import('../app/admin/services/social-media/agenda-koppeling')
const { DagelijkseWerking, Reeks1Voorstel } = require('../app/admin/contentplanning/werking') as typeof import('../app/admin/contentplanning/werking')
import type { CpData } from '../app/admin/contentplanning/types'
import { leesCp } from '../lib/contentplanning/model'
import { GEEN_CONTENTKALENDER } from '../lib/content/agenda-sync'

const niets = () => {}
beforeEach(() => { vragen.length = 0; server.antwoord = () => ({}) })

test('contentkalender in de agenda: enkel zonder lijst zegt het scherm dat je er een maakt', async () => {
  server.antwoord = () => ({ ok: false, fout: GEEN_CONTENTKALENDER })
  assert.match((await open(h(AgendaKoppeling, { clientId: 'k' }))).tekst(), /geen contentkalendermapje.* Maak in de agenda bij deze klant een lijst/)
  server.antwoord = () => new Error('Er ging iets mis. Probeer het opnieuw.')
  assert.equal((await open(h(AgendaKoppeling, { clientId: 'k' }))).tekst(), 'Er ging iets mis. Probeer het opnieuw.')
})

test('reeks 1: is niet te lezen wat er al gepland staat, dan stelt het scherm niemand voor', async () => {
  const data = (contentMaanden: CpData['contentMaanden']): CpData => ({
    instellingen: leesCp(null), batches: [], cpKlanten: [], cycli: [], taken: [], notities: [], checks: [], faseAanpassingen: {}, mensen: [], ik: null, bord: [], meetings: [],
    klanten: [{ id: 'k1', company_name: 'Bakkerij Voorbeeld', batch_id: null, contact_name: null, email: null }], socialKlanten: ['k1'], kan: { aanpassen: true, beheren: true }, contentMaanden,
  })
  const doe = async () => ({})
  const dag = (c: CpData['contentMaanden']) => open(h(DagelijkseWerking, { data: data(c), anker: '2027-01-05', vandaag: '2027-01-05', doe, modus: 'dag', onDag: niets, onKlant: niets, onWeergave: niets, reeksenOp: () => [1 as const], onFeedback: niets }))
  const waarom = (c: CpData['contentMaanden']) => open(h(Reeks1Voorstel, { data: data(c), doe, maand: '2027-01', kanSchrijven: true, onKlant: niets }))
  // Er staat echt nog niets voor februari: dan hoort de klant in reeks 1.
  let s = await dag({})
  assert.match(s.tekst(), /Nog niet in reeks 1: Bakkerij Voorbeeld/); assert.ok(s.knoppen().includes('Toevoegen'))
  assert.ok((await waarom({})).knoppen().includes('In reeks 1 zetten (1)'))
  s = await dag(null)
  assert.doesNotMatch(s.tekst(), /Nog niet in reeks 1/); assert.ok(!s.knoppen().includes('Toevoegen'))
  s = await waarom(null)
  assert.match(s.tekst(), /Even niet te lezen wat er al gepland staat/); assert.doesNotMatch(s.tekst(), /Niemand aan de beurt|Bakkerij/)
  assert.ok(!s.knoppen().some((k) => k.startsWith('In reeks 1 zetten')))
  // Staat februari er al in, dan is er ook niemand aan de beurt, en dat staat er zo.
  assert.match((await waarom({ k1: ['2027-02'] })).tekst(), /Niemand aan de beurt deze maand/)
})
