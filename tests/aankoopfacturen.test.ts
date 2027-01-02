import assert from 'node:assert/strict'
import {
  isEigenVerkoopfactuur,
  isFactuurMailbox, isEigenAdres, viaInvoices, mailTelt, isPdfDeel, heeftPdf, lijktPdf, veiligeNaam, factuurSleutel, vervalLabel,
  sorteerTeVerwerken, leesLezing, bewarenUitInfo, bedragTekst, lijktFactuurNaam, downloadNaam,
} from '../lib/aankoopfacturen/model'

// Welke mailboxen en mails.
assert.equal(isFactuurMailbox('INFO@nextgenmedia.be'), true)
assert.equal(isFactuurMailbox('invoices@nextgenmedia.be'), true)
// Sinds 10 dec 2026 (op vraag) leest de app ook info@nextgensolutions.be voor facturen.
assert.equal(isFactuurMailbox('info@nextgensolutions.be'), true)
assert.equal(isFactuurMailbox('marco@nextgensolutions.be'), false)
assert.equal(isEigenAdres('bram@nextgenmedia.be'), true)
assert.equal(isEigenAdres('facturen@level27.be'), false)
assert.equal(viaInvoices('invoices@nextgenmedia.be', [], ''), true)
assert.equal(viaInvoices('info@nextgenmedia.be', ['Invoices@NextGenMedia.be'], ''), true)
assert.equal(viaInvoices('info@nextgenmedia.be', [], 'Delivered-To: invoices@nextgenmedia.be\r\n'), true)
assert.equal(viaInvoices('info@nextgenmedia.be', ['info@nextgenmedia.be'], 'Delivered-To: info@nextgenmedia.be'), false)
// Info@: niet van ons eigen domein; invoices@: ook een doorgestuurde mail van Bram.
assert.equal(mailTelt({ via_invoices: false, van: 'billing@adobe.com' }), true)
assert.equal(mailTelt({ via_invoices: false, van: 'info@nextgenmedia.be' }), false)
assert.equal(mailTelt({ via_invoices: true, van: 'bram@nextgenmedia.be' }), true)

// Pdf-bijlagen herkennen.
assert.equal(isPdfDeel({ type: 'application/pdf', filename: null }), true)
assert.equal(isPdfDeel({ type: 'application/octet-stream', filename: 'Factuur 123.PDF' }), true)
assert.equal(isPdfDeel({ type: 'image/png', filename: 'logo.png' }), false)
assert.equal(isPdfDeel({ type: 'text/html', filename: 'x.pdf' }), false)
assert.equal(heeftPdf({ type: 'multipart/mixed', childNodes: [{ type: 'text/plain' }, { type: 'application/octet-stream', dispositionParameters: { filename: 'INV-2026-01.pdf' } }] }), true)
assert.equal(heeftPdf({ type: 'multipart/alternative', childNodes: [{ type: 'text/plain' }, { type: 'text/html' }] }), false)
assert.equal(lijktPdf(new TextEncoder().encode('%PDF-1.7\n...')), true)
assert.equal(lijktPdf(new TextEncoder().encode('<html>')), false)

// Namen.
assert.equal(veiligeNaam('../../etc/Factuur Été 12.pdf'), 'Factuur-Ete-12.pdf')
assert.equal(veiligeNaam(''), 'factuur.pdf')
assert.equal(downloadNaam({ bestandsnaam: 'x.pdf', leverancier: 'Level27 BV', factuurnummer: 'F2026/123' }), 'Level27 BV - F2026 123.pdf')
assert.equal(downloadNaam({ bestandsnaam: 'scan.pdf', leverancier: null, factuurnummer: '1' }), 'scan.pdf')
assert.equal(factuurSleutel('Level27 BV', 'F-2026-123'), factuurSleutel('level27', 'F2026123'))
assert.equal(factuurSleutel('Level27', null), null)

// Vervaldatum.
assert.deepEqual(vervalLabel('2026-12-07', '2026-12-10'), { tekst: '3 dagen te laat', toon: 'rood' })
assert.deepEqual(vervalLabel('2026-12-10', '2026-12-10'), { tekst: 'Vervalt vandaag', toon: 'rood' })
assert.deepEqual(vervalLabel('2026-12-11', '2026-12-10'), { tekst: 'Vervalt morgen', toon: 'geel' })
assert.deepEqual(vervalLabel('2026-12-14', '2026-12-10'), { tekst: 'Vervalt over 4 dagen', toon: 'geel' })
assert.deepEqual(vervalLabel('2027-01-09', '2026-12-10'), { tekst: 'Vervalt over 30 dagen', toon: 'grijs' })
assert.deepEqual(vervalLabel('2026-12-07', '2026-12-10', true), { tekst: 'Al betaald', toon: 'groen' })
assert.equal(vervalLabel(null, '2026-12-10'), null)
// Vervalt op de factuurdatum (abonnement met de kaart): grijs, niet "te laat".
assert.deepEqual(vervalLabel('2026-11-15', '2026-12-10', false, '2026-11-15'), { tekst: 'Te betalen bij ontvangst', toon: 'grijs' })
assert.deepEqual(vervalLabel('2026-12-01', '2026-12-10', false, '2026-11-16'), { tekst: '9 dagen te laat', toon: 'rood' })
const sorteer = sorteerTeVerwerken([
  { id: 'a', vervaldatum: null, ontvangen_op: '2026-12-09T10:00:00Z' },
  { id: 'b', vervaldatum: '2026-12-20', ontvangen_op: '2026-12-01T10:00:00Z' },
  { id: 'c', vervaldatum: '2026-12-05', ontvangen_op: '2026-12-02T10:00:00Z' },
  { id: 'd', vervaldatum: null, ontvangen_op: '2026-12-10T10:00:00Z' },
])
assert.deepEqual(sorteer.map((x) => x.id), ['c', 'b', 'd', 'a'])

// Het antwoord van de AI.
const l = leesLezing('Hier: {"is_factuur": true, "leverancier": "Level27", "omschrijving": "Hosting december", "factuurnummer": "F1", "factuurdatum": "2026-12-01", "vervaldatum": "2026-12-15", "bedrag_incl": "121,00", "bedrag_excl": 100, "munt": "eur", "creditnota": false, "al_betaald": false, "zekerheid": 0.95}')!
assert.equal(l.is_factuur, true)
assert.equal(l.bedrag_incl, 121)
assert.equal(l.munt, 'EUR')
assert.equal(l.vervaldatum, '2026-12-15')
assert.equal(bewarenUitInfo(l), true)
// Een factuur die wij uitschreven is geen aankoopfactuur.
const eigen = leesLezing('{"is_factuur": true, "leverancier": "NextGen Media", "zekerheid": 0.9}')!
assert.equal(eigen.is_factuur, false)
assert.equal(eigen.leverancier, null)
// Onzin in de velden valt weg, vervaldatum voor de factuurdatum ook.
const raar = leesLezing('{"is_factuur": true, "factuurdatum": "2026-02-31", "vervaldatum": "2026-01-01", "bedrag_incl": "veel", "zekerheid": 0.4}')!
assert.equal(raar.factuurdatum, null)
assert.equal(raar.bedrag_incl, null)
assert.equal(bewarenUitInfo(raar), false)
const r2 = leesLezing('{"is_factuur": true, "factuurdatum": "2026-12-10", "vervaldatum": "2026-12-01", "zekerheid": 0.9}')!
assert.equal(r2.vervaldatum, null)
assert.equal(leesLezing('geen json'), null)
assert.equal(bewarenUitInfo(leesLezing('{"is_factuur": false, "zekerheid": 0.9}')), false)
assert.equal(bewarenUitInfo(null), false)

assert.match(bedragTekst(1234.5, 'EUR') ?? '', /1\.234,50/)
assert.match(bedragTekst(20, 'USD') ?? '', /20,00/)
assert.equal(bedragTekst(null, 'EUR'), null)
assert.equal(lijktFactuurNaam('Uw factuur van december', null), true)
assert.equal(lijktFactuurNaam(null, 'INV-00123.pdf'), true)
assert.equal(lijktFactuurNaam('Offerte website', 'voorstel.pdf'), false)
// Onze eigen verkoopfactuur in bcc naar invoices@: overslaan (eigen adres én onze kop), al de rest niet.
assert.equal(isEigenVerkoopfactuur('info@nextgenmedia.be', 'Delivered-To: invoices@nextgenmedia.be\r\nX-NGM-Verkoopfactuur: 2027-0019\r\n'), true)
assert.equal(isEigenVerkoopfactuur('info@nextgensolutions.be', 'x-ngm-verkoopfactuur: 2027-0020'), true)
assert.equal(isEigenVerkoopfactuur('factuur@leverancier.be', 'X-NGM-Verkoopfactuur: 2027-0019'), false)
assert.equal(isEigenVerkoopfactuur('info@nextgenmedia.be', 'Delivered-To: invoices@nextgenmedia.be'), false)
assert.equal(isEigenVerkoopfactuur(null, 'X-NGM-Verkoopfactuur: 1'), false)
console.log('aankoopfacturen: ok')
