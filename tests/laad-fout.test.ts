/**
 * Lukt laden niet, dan zegt het scherm dat, met een knop. Nooit "nog geen …": dan lijkt alles weg.
 * Draaien: npx tsx --test tests/laad-fout.test.ts
 */
import './hulp-nepdatabank'
import { open, server } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { ClientTasks } from '../app/admin/clients/[id]/client-tasks'
import { ClientMonths } from '../app/admin/clients/[id]/client-months'
import { OffertesBij } from '../components/admin/offertes-bij'
import { VerzondenMails } from '../components/contracten/verzonden-mails'
import { MijnOpdrachten } from '../app/team/opdrachten/lijst'
import { WerkinstructiesClient } from '../app/admin/informatief/werkinstructies-client'

const leeg = { tasks: [], entries: [], offertes: [], mails: [], opdrachten: [], instructies: [], gelezen: {}, lezers: {}, magBeheren: false, diensten: [], sjablonen: [] }
const NIETS = /nog geen|geen mail|nog niet ingepland|geen lopende opdrachten|niets/i

for (const [naam, scherm, zegtNiets] of [
  ['taken van een klant', createElement(ClientTasks, { clientId: 'k' }), true],
  ['gepland in maanden', createElement(ClientMonths, { clientId: 'k' }), true],
  ['offertes bij een klant', createElement(OffertesBij, { clientId: 'k' }), false],
  ['verzonden mails', createElement(VerzondenMails, { contractId: 'c' }), true],
  ['mijn opdrachten', createElement(MijnOpdrachten), true],
  ['werkinstructies', createElement(WerkinstructiesClient), true],
] as [string, React.ReactElement, boolean][]) {
  test(`${naam}: een storing is geen lege lijst`, async () => {
    server.antwoord = () => new Error('De databank reageert even niet.')
    const s = await open(scherm)
    assert.match(s.tekst(), /kon even niet geladen worden/)
    assert.doesNotMatch(s.tekst(), NIETS)
    server.antwoord = () => leeg
    await s.klik('Opnieuw proberen')
    assert.doesNotMatch(s.tekst(), /kon even niet geladen worden/)
    if (zegtNiets) assert.match(s.tekst(), NIETS)
  })
}
