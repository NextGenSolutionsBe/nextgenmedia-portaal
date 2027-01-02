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
import { WerkvoorraadBlok } from '../app/admin/ritme/werkvoorraad'
import { WachtOpKlant } from '../components/admin/wacht-op-klant'
import { MailOpvolging } from '../app/admin/opdrachten/mail-opvolging'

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

test('werkvoorraad: een storing is geen leeg Command Center, en de rode bouw staat er na Opnieuw proberen', async () => {
  server.antwoord = () => new Error('De databank reageert even niet.')
  const s = await open(createElement(WerkvoorraadBlok))
  assert.match(s.tekst(), /Werkvoorraad.*kon even niet geladen worden/)
  server.antwoord = () => ({ werkvoorraad: [{ bedrijf: 'nextgensolutions', teFactureren: 0, gefactureerd13: 0, weken: null, band: null }], bouw: [{ naam: 'Jan', inBouw: 3, wachtrij: 4, tegelijk: 2, dagen: null, weekdagen: [], rood: true }], media: [] })
  await s.klik('Opnieuw proberen')
  assert.match(s.tekst(), /Bouw Jan: 3 in bouw, 4 in de wachtrij/)
  assert.doesNotMatch(s.tekst(), /kon even niet/)
})

test('wacht op de klant: opnieuw openen na een storing toont de lijst, niet de oude fout', async () => {
  server.antwoord = () => new Error('De databank reageert even niet.')
  const s = await open(createElement(WachtOpKlant))
  await s.klik('Wacht op de klant')
  assert.match(s.tekst(), /reageert even niet/)
  await s.klik('Wacht op de klant')
  server.antwoord = () => ({ rijen: [] })
  await s.klik('Wacht op de klant')
  assert.match(s.tekst(), /we wachten op geen enkele klant/)
  assert.doesNotMatch(s.tekst(), /reageert even niet/)
})

test('opvolging op de kaart: niet te laden is niet "niets op te volgen"', async () => {
  ;(globalThis as { document?: unknown }).document ??= { body: {} }
  server.antwoord = () => new Error('De databank reageert even niet.')
  const s = await open(createElement(MailOpvolging, { opdrachtId: 'o' } as never))
  assert.match(s.tekst(), /Opvolging.*kon even niet geladen worden/)
  server.antwoord = () => ({ opvolging: null, gebeurtenissen: [], actief: false, stand: { gekoppeld: true, mailboxen: [] } })
  await s.klik('Opnieuw proberen')
  assert.doesNotMatch(s.tekst(), /kon even niet/)
})
