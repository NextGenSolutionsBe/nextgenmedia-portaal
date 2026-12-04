import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eigenVoorwaardenVoor, akkoordVoorwaardenTekst, akkoordDetails, akkoordRegels, zelfdeVersie, AKKOORD_VOORWAARDEN_TEKST, VOORWAARDEN_URL } from '../lib/voorwaarden'
import { offerteVoorwaardenTekst, OFFERTE_AKKOORD_VOORWAARDEN } from '../lib/offertes'
import { STANDAARD_WERKING, leesWerking, juridischIngevuld } from '../lib/werking/instellingen'
import { nieuweVervaldatum } from '../lib/opleveringen'

test('juridische teksten: leeg tot ze ingevuld zijn, dan alles zoals vroeger', () => {
  const J = STANDAARD_WERKING.juridisch
  assert.deepEqual(Object.values(J).map((x) => x.tekst), ['', '', '', ''])
  assert.equal(juridischIngevuld(J.solutions_voorwaarden), false)
  assert.equal(eigenVoorwaardenVoor('nextgensolutions', J), null)
  assert.equal(akkoordVoorwaardenTekst(null), AKKOORD_VOORWAARDEN_TEKST)
  assert.equal(offerteVoorwaardenTekst(null), OFFERTE_AKKOORD_VOORWAARDEN)
  assert.equal(akkoordDetails('2026-11-28T10:00:00Z', 'https://app.x').voorwaarden.url, VOORWAARDEN_URL)
  assert.equal(zelfdeVersie(null, null), true)
  assert.equal(zelfdeVersie(null, undefined), true)
})

test('voorwaarden van NextGenSolutions: enkel voor Solutions, met versie en volledige tekst als bewijs', () => {
  const J = leesWerking({ juridisch: { solutions_voorwaarden: { tekst: 'Artikel 1. ...', versie: '2027-01' } } }).juridisch
  assert.equal(juridischIngevuld(J.solutions_voorwaarden), true)
  assert.equal(eigenVoorwaardenVoor('nextgenmedia', J), null)
  const e = eigenVoorwaardenVoor('nextgensolutions', J)!
  assert.equal(e.naam, 'NextGenSolutions')
  assert.match(akkoordVoorwaardenTekst(e), /NextGenSolutions \(versie 2027-01\)/)
  assert.match(offerteVoorwaardenTekst(e), /NextGenSolutions \(versie 2027-01\)/)
  const d = akkoordDetails('2026-11-28T10:00:00Z', 'https://app.x', e)
  assert.deepEqual([d.voorwaarden.url, d.voorwaarden.versie, d.voorwaarden.inhoud], ['', '2027-01', 'Artikel 1. ...'])
  assert.equal(zelfdeVersie(e, '2027-01'), true)
  assert.equal(zelfdeVersie(e, '2026-12'), false, 'een andere versie gezien = opnieuw lezen')
  assert.equal(zelfdeVersie(e, null), false)
  assert.deepEqual(akkoordRegels({ voorwaardenOp: 'x', voorwaardenVersie: '2027-01' })[0], ['Algemene voorwaarden', 'Aanvaard, ook voor toekomstige opdrachten (versie 2027-01)'])
  // zonder versie telt een tekst niet
  assert.equal(eigenVoorwaardenVoor('nextgensolutions', leesWerking({ juridisch: { solutions_voorwaarden: { tekst: 'x', versie: ' ' } } }).juridisch), null)
})

test('opleveringen: bewaartermijn als instelling, beginwaarde 3 dagen', () => {
  assert.equal(STANDAARD_WERKING.opleveringen.bewaar_dagen, 3)
  assert.equal(leesWerking({ opleveringen: { bewaar_dagen: 7 } }).opleveringen.bewaar_dagen, 7)
  assert.equal(leesWerking({ opleveringen: { bewaar_dagen: 0 } }).opleveringen.bewaar_dagen, 3)
  assert.equal(nieuweVervaldatum(new Date('2026-11-01T10:00:00Z'), 7), '2026-11-08T10:00:00.000Z')
})
