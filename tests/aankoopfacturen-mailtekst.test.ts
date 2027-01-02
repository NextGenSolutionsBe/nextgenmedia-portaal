// Aankoopfacturen: een factuur in de tekst van een mail (Apple, App Store …) wordt een pdf.
//   npx tsx tests/aankoopfacturen-mailtekst.test.ts
import assert from 'node:assert/strict'
import {
  MAILTEKST_INDEX, MAILTEKST_MAX, MAX_PDFS_PER_MAIL, beslisMailtekst, leesLezing, mailtekstNaam, mailtekstVoorPdf, tekstKandidaat,
} from '../lib/aankoopfacturen/model'

// ── Welke mails zonder pdf lezen we? ──
assert.equal(tekstKandidaat({ via_invoices: false, onderwerp: 'Je factuur van Apple' }), true, 'info@ of Gmail: onderwerp met factuur')
assert.equal(tekstKandidaat({ via_invoices: false, onderwerp: 'Your receipt from Apple.' }), true, 'Engels: receipt')
assert.equal(tekstKandidaat({ via_invoices: false, onderwerp: 'Je abonnement is bevestigd' }), false, 'info@: zonder factuur in het onderwerp niet')
assert.equal(tekstKandidaat({ via_invoices: true, onderwerp: 'Je abonnement is bevestigd' }), true, 'invoices@: elke mail (de AI beslist)')
assert.equal(tekstKandidaat({ via_invoices: true, onderwerp: 'Dexxter - Nieuwe Peppol factuur ontvangen' }), false, 'nooit een Peppol-melding, ook niet via invoices@')
assert.equal(tekstKandidaat({ via_invoices: false, onderwerp: 'PEPPOL: nieuwe creditnota' }), false, 'Peppol in hoofdletters ook niet')
assert.equal(tekstKandidaat({ via_invoices: false, onderwerp: null }), false, 'zonder onderwerp buiten invoices@ niet')

// ── Beslissen na de lezing ──
const lezing = (is: boolean, z: number) => leesLezing(JSON.stringify(is ? { is_factuur: true, leverancier: 'Apple', bedrag_incl: 1.99, zekerheid: z } : { is_factuur: false, zekerheid: z }))
assert.equal(beslisMailtekst(lezing(true, 0.95)).soort, 'factuur')
assert.equal(beslisMailtekst(lezing(true, 0.5)).soort, 'twijfel')
assert.match(beslisMailtekst(lezing(true, 0.5)).reden, /50%/)
assert.equal(beslisMailtekst(lezing(true, 0.2)).soort, 'overslaan')
assert.equal(beslisMailtekst(lezing(false, 0.9)).soort, 'overslaan', 'geen factuur')
assert.equal(beslisMailtekst(lezing(false, 0.3)).soort, 'overslaan', 'ook onzeker geen factuur: nooit vanzelf in de lijst')
assert.equal(beslisMailtekst(null).soort, 'overslaan')
assert.match(beslisMailtekst(lezing(false, 0.9)).reden, /^Mailtekst:/, 'bij Overgeslagen staat dat het om de mailtekst ging')

// ── Naam en plaats ──
assert.equal(mailtekstNaam('Je factuur van Apple'), 'Mail-Je-factuur-van-Apple.pdf')
assert.equal(mailtekstNaam(null), 'Mail-factuur.pdf')
assert.ok(mailtekstNaam('a/b\\c: <factuur>?').endsWith('.pdf') && !/[\\/:<>?]/.test(mailtekstNaam('a/b\\c: <factuur>?')), 'veilige bestandsnaam')
assert.ok(MAILTEKST_INDEX >= MAX_PDFS_PER_MAIL, 'botst nooit met een pdf-bijlage van dezelfde mail (unieke index op message_id en bijlage_index)')

// ── De tekst netjes voor de pdf ──
assert.equal(mailtekstVoorPdf('Factuur\r\n\r\n\r\n\r\nVolgnummer: 1-151\r\n'), 'Factuur\n\nVolgnummer: 1-151', 'regeleinden gelijk, hoogstens één lege regel')
assert.equal(mailtekstVoorPdf('\n\n  \nBegin'), 'Begin', 'geen lege regels vooraan')
assert.equal(mailtekstVoorPdf('Sub​totaal € 1,65'), 'Subtotaal € 1,65', 'onzichtbare tekens weg, harde spatie wordt een spatie')
assert.equal(mailtekstVoorPdf('Subtotaal\t\t\t€ 1,65'), 'Subtotaal    € 1,65', 'tabs worden hoogstens vier spaties')
assert.equal(mailtekstVoorPdf('a\u0007b'), 'ab', 'stuurtekens weg')
assert.equal(mailtekstVoorPdf(null), '')
const lang = mailtekstVoorPdf('x'.repeat(MAILTEKST_MAX + 500))
assert.ok(lang.length <= MAILTEKST_MAX + 2 && lang.endsWith('…'), 'nooit eindeloos lang')

console.log('aankoopfacturen-mailtekst: alle tests geslaagd')
