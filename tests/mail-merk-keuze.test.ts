import assert from 'node:assert/strict'
import { wisselMerkInTekst } from '../lib/merk-mail'
import { meetingMailVoorstel } from '../lib/meetings/meeting-mail'
import { herinneringsMail } from '../lib/meetings/model'

// Huisstijl kiezen in elke mail (9 dec 2026): naam, algemeen adres en website wisselen mee.
const tekst = 'Beste Jan,\n\nMeer op www.nextgenmedia.be of https://nextgenmedia.be/diensten.\nMail info@nextgenmedia.be of bram@nextgenmedia.be.\n\nGroet,\nBram\nNextGenMedia'
const ngs = wisselMerkInTekst(tekst, 'nextgenmedia', 'nextgensolutions')
assert.ok(ngs.endsWith('Bram\nNextGenSolutions'))
assert.ok(ngs.includes('www.nextgensolutions.be') && ngs.includes('https://nextgensolutions.be/diensten'))
assert.ok(ngs.includes('info@nextgensolutions.be'))
// Een persoonlijk adres blijft staan: dat bestaat niet vanzelf bij het andere bedrijf.
assert.ok(ngs.includes('bram@nextgenmedia.be') && !ngs.includes('bram@nextgensolutions.be'))
// Heen en terug = hetzelfde.
assert.equal(wisselMerkInTekst(ngs, 'nextgensolutions', 'nextgenmedia'), tekst)
// "NextGen Media" met een spatie wordt ook de nieuwe naam; zelfde merk = niets.
assert.equal(wisselMerkInTekst('Team NextGen Media', 'nextgenmedia', 'nextgensolutions'), 'Team NextGenSolutions')
assert.equal(wisselMerkInTekst(tekst, 'nextgenmedia', 'nextgenmedia'), tekst)
assert.equal(wisselMerkInTekst('', 'nextgenmedia', 'nextgensolutions'), '')

// Meetingmail: ondertekend namens het bedrijf van de meeting.
const meeting = {
  titel: 'Kennismaking', starts_at: '2026-12-15T09:00:00Z', ends_at: '2026-12-15T09:30:00Z', tijdzone: 'Europe/Brussels', beschrijving: 'Automatisatie',
  meet_url: 'https://meet.google.com/abc-defg-hij', organisator_naam: 'Bram Reinquin', organisator_email: 'bram@nextgenmedia.be',
  klant_naam: 'Testklant', klant_ontvangers: [{ naam: 'Jan Peeters', email: 'jan@test.be' }], deelnemers: [],
}
assert.ok(meetingMailVoorstel(meeting).tekst.endsWith('Bram Reinquin\nNextGenMedia'))
assert.ok(meetingMailVoorstel({ ...meeting, bedrijf: 'nextgensolutions' }).tekst.endsWith('Bram Reinquin\nNextGenSolutions'))

// Herinnering: het merk onderaan volgt de meeting.
const h = herinneringsMail({ klant_naam: 'Testklant', titel: 'Kennismaking', starts_at: meeting.starts_at, meet_url: meeting.meet_url, beschrijving: null, organisator_naam: 'Bram Reinquin', ontvangers: meeting.klant_ontvangers, afzender: 'NextGenSolutions' })
assert.ok(h.tekst.includes('Bram Reinquin\nNextGenSolutions'))

console.log('mail-merk-keuze: ok')
