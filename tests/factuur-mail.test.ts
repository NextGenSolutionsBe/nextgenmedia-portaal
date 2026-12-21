import assert from 'node:assert/strict'
import { FACTUUR_BCC, VERKOOPFACTUUR_KOP, betaalBlokHtml, betaalTekst, clearfactsNaMail, factuurBlokHtml, factuurMailVoorstel, voornaamVan, type FactuurMailInfo } from '../lib/facturen/factuur-mail'
import { VOORWAARDEN_URL } from '../lib/facturen/voorwaarden'

// De factuur per mail (21 dec 2026): voorstel, blokken en de algemene voorwaarden.
const info: FactuurMailInfo = {
  nummer: '2027-0018', datum: '2026-12-31', vervaldatum: '2027-01-30', bedrag: 1210, merk: 'nextgenmedia',
  klant: 'Bakkerij <Peeters>', titel: 'Social media december', mededeling: '+++090/9337/55493+++', qr: 'BCD\n002\n1\nSCT',
  iban: 'BE00 0000 0000 0000', bic: 'GEBABEBB', viaPeppol: false,
}

assert.equal(voornaamVan('Philippe Mellemans'), 'Philippe')
assert.equal(voornaamVan('t.a.v. Sarah Peeters'), 'Sarah')
assert.equal(voornaamVan(''), '')
assert.equal(voornaamVan('info@bakkerij.be'), '')

const v = factuurMailVoorstel(info, { contact: 'Sarah Peeters', afzender: 'Bram' })
assert.equal(v.onderwerp, 'Factuur 2027-0018 van NextGenMedia')
assert.equal(v.knop, 'Bekijk factuur')
assert.ok(v.tekst.startsWith('Beste Sarah,'))
assert.ok(v.tekst.includes('Social media december'))
assert.ok(v.tekst.includes('QR-code'))
assert.ok(!v.tekst.includes('Peppol'))
assert.ok(v.tekst.trimEnd().endsWith('Bram\nNextGenMedia'))

// Via Peppol: dat staat erbij; zonder QR geen belofte van een QR-code.
const p = factuurMailVoorstel({ ...info, viaPeppol: true, qr: null, merk: 'nextgensolutions' }, { contact: null })
assert.ok(p.tekst.startsWith('Beste,'))
assert.ok(p.tekst.includes('Peppol'))
assert.ok(!p.tekst.includes('QR-code'))
assert.equal(p.onderwerp, 'Factuur 2027-0018 van NextGenSolutions')

// Blokken: alles ge-escaped, de voorwaarden altijd erbij.
const blok = factuurBlokHtml(info)
assert.ok(blok.includes('2027-0018'))
const betaal = betaalBlokHtml(info, { qrUrl: 'https://app.nextgenmedia.be/factuur/abc/qr', voorwaarden: VOORWAARDEN_URL })
assert.ok(betaal.includes('Algemene voorwaarden'))
assert.ok(betaal.includes(VOORWAARDEN_URL))
assert.ok(betaal.includes('/factuur/abc/qr'))
assert.ok(betaal.includes('+++090/9337/55493+++'))
const zonderQr = betaalBlokHtml({ ...info, qr: null }, { qrUrl: null, voorwaarden: VOORWAARDEN_URL })
assert.ok(!zonderQr.includes('<img'))
assert.ok(zonderQr.includes('Algemene voorwaarden'))
assert.ok(!betaalBlokHtml({ ...info, mededeling: '<script>' }, { qrUrl: null, voorwaarden: VOORWAARDEN_URL }).includes('<script>'))
assert.ok(betaalTekst(info, VOORWAARDEN_URL).includes(`Algemene voorwaarden: ${VOORWAARDEN_URL}`))
assert.ok(VOORWAARDEN_URL.startsWith('https://app.nextgenmedia.be/documenten/'))
// Bevestiging na Peppol (21 dec 2026): zonder xml belooft de tekst geen xml.
const zonderXml = factuurMailVoorstel({ ...info, viaPeppol: true }, { contact: null, xml: false })
assert.ok(zonderXml.tekst.includes('De pdf zit voor de volledigheid'))
assert.ok(!zonderXml.tekst.includes('xml'))
const metXml = factuurMailVoorstel({ ...info, viaPeppol: true }, { contact: null, xml: true })
assert.ok(metXml.tekst.includes('De pdf en de xml zitten'))
// Zonder xml-vlag zoals vroeger.
assert.equal(factuurMailVoorstel({ ...info, viaPeppol: true }, { contact: null }).tekst, metXml.tekst)

// Altijd invoices@ in bcc, met een eigen kop.
assert.equal(FACTUUR_BCC, 'invoices@nextgenmedia.be')
assert.equal(VERKOOPFACTUUR_KOP, 'X-NGM-Verkoopfactuur')
// Clearfacts: enkel een factuur die niet via Peppol ging (via Peppol staat ze er al; 2027-0018 stond er dubbel).
assert.equal(clearfactsNaMail({ viaPeppol: false, gefactureerd: false }), true)
assert.equal(clearfactsNaMail({ viaPeppol: true, gefactureerd: false }), false)
// Een al gefactureerde factuur nog eens mailen (herinnering): niet nog eens naar Clearfacts.
assert.equal(clearfactsNaMail({ viaPeppol: false, gefactureerd: true }), false)
console.log('factuur-mail: ok')
