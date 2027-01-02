/**
 * Verkoopfactuur als pdf in de huisstijl van NextGenMedia of NextGenSolutions (16 dec 2026):
 * wettelijke gegevens van de BV, btw-regime uit de klant, controles die blokkeren.
 * Draaien: npx tsx tests/factuur-pdf.test.ts   (FACTUUR_PDF_UIT=<map> schrijft voorbeeld-pdf's)
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import {
  FACTUUR_AFZENDER, bouwFactuur, btwOpFactuur, epcQrTekst, gestructureerdeMededeling, isGeldigeMededeling, landCodeVan,
  merkVanBedrijf, factuurBestandsnaam, periodeOpFactuur, VERMELDING,
} from '../lib/facturen/factuur-document'
import { isGeldigIban } from '../lib/instellingen/valideer'
import { nieuweRegel } from '../lib/facturen/regels'
import type { ItemDetail } from '../lib/facturatie/item-model'
import { maakFactuurPdf } from '../lib/facturen/factuur-pdf'
import { factuurTotalen, periodeDatums } from '../lib/facturen/factuur-document'
import { decimaal, peppolAdres, peppolRegel, recommandFactuur, recommandFouten, verzendSleutel, waaromGeenPeppol } from '../lib/facturen/peppol'

const klantBe = { id: 'k1', naam: 'Bakkerij Peeters BV', contact: 'Jan Peeters', email: 'jan@peeters.be', facturatie_email: null, telefoon: null, btw: 'BE0403.170.701', straat: 'Kerkstraat 1', postcode: '3500', gemeente: 'Hasselt', land: null }
const item = (deel: Partial<ItemDetail> = {}): ItemDetail => ({
  klant: klantBe, project: null, titel: 'Sociale media management (januari 2027)', type: 'terugkerend', datum: '2027-01-01',
  prestatie_van: null, prestatie_tot: null, periode: '2027-01', betaaltermijn: 30, klant_referentie: null,
  regels: [nieuweRegel({ artikel: 'Sociale media management', omschrijving: 'Socialmediadiensten conform de overeenkomst voor de periode januari 2027.', aantal: 1, prijs_excl: 1195 }, 21)],
  mededeling: null, notitie: 'intern: niet tonen', extern_factuurnummer: null, ...deel,
})

test('vaste gegevens van de BV kloppen (IBAN en btw-nummer)', () => {
  assert.equal(isGeldigIban(FACTUUR_AFZENDER.iban), true)
  assert.equal(btwOpFactuur(FACTUUR_AFZENDER.btwRuw), 'BE 1044.961.303')
  assert.equal(merkVanBedrijf('nextgenmedia'), 'nextgenmedia')
  assert.equal(merkVanBedrijf('algemeen'), null)
  assert.equal(merkVanBedrijf(null), null)
})

test('gestructureerde mededeling uit het factuurnummer, met kloppend controlegetal', () => {
  const m = gestructureerdeMededeling('2027-0017')!
  assert.match(m, /^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/)
  assert.equal(isGeldigeMededeling(m), true)
  assert.equal(isGeldigeMededeling('+++857/3980/01654+++'), true)
  assert.notEqual(gestructureerdeMededeling('2027-0017'), gestructureerdeMededeling('2027-0018'))
  assert.equal(gestructureerdeMededeling(''), null)
})

test('EPC-QR: bedrag, IBAN zonder spaties, mededeling; nooit voor € 0', () => {
  const q = epcQrTekst({ naam: 'NextGen Agency BV', iban: 'BE19 7310 8094 0512', bic: 'KREDBEBB', bedrag: 1445.95, mededeling: '+++002/0270/01769+++' })!
  const l = q.split('\n')
  assert.deepEqual(l.slice(0, 4), ['BCD', '002', '1', 'SCT'])
  assert.equal(l[6], 'BE19731080940512')
  assert.equal(l[7], 'EUR1445.95')
  assert.equal(epcQrTekst({ naam: 'x', iban: 'BE19', bic: 'x', bedrag: 0, mededeling: null }), null)
})

test('land van de klant: ingevuld land, anders het btw-nummer', () => {
  assert.equal(landCodeVan({ land: 'België', btw: null }), 'BE')
  assert.equal(landCodeVan({ land: 'Belgie', btw: null }), 'BE')
  assert.equal(landCodeVan({ land: null, btw: 'NL 857398957B01' }), 'NL')
  assert.equal(landCodeVan({ land: 'Nederland', btw: 'BE0403170701' }), 'NL')
  assert.equal(landCodeVan({ land: null, btw: null }), null)
  assert.equal(periodeOpFactuur({ prestatie_van: null, prestatie_tot: null, periode: '2027-01' }), 'januari 2027')
})

test('Belgische klant aan 21%: document, geen vermelding, interne notitie nergens', () => {
  const u = bouwFactuur(item(), { merk: 'nextgenmedia', nummer: '2027-0017', datum: '2027-01-02' })
  assert.deepEqual(u.fouten, [])
  assert.ok(u.doc)
  assert.equal(u.doc!.regime, 'binnenland')
  assert.equal(u.doc!.vervaldatum, '2027-02-01')
  assert.equal(u.doc!.totalen.incl, 1445.95)
  assert.deepEqual(u.doc!.vermeldingen, [])
  assert.equal(JSON.stringify(u.doc).includes('intern: niet tonen'), false)
  assert.equal(u.doc!.klant.btw, 'BE 0403.170.701')
  assert.equal(u.doc!.klant.land, 'België')
  assert.equal(factuurBestandsnaam(u.doc!), 'Factuur 2027-0017 NextGenMedia Bakkerij Peeters BV.pdf')
})

test('blokkeert: geen nummer, geen adres, fout btw-nummer, verlaagd tarief, onbestaand tarief', () => {
  assert.ok(bouwFactuur(item(), { merk: 'nextgenmedia', nummer: ' ', datum: '2027-01-02' }).fouten.some((f) => f.includes('factuurnummer')))
  assert.ok(bouwFactuur(item({ klant: { ...klantBe, straat: null } }), { merk: 'nextgenmedia', nummer: '1', datum: '2027-01-02' }).fouten.some((f) => f.includes('facturatieadres')))
  assert.ok(bouwFactuur(item({ klant: { ...klantBe, btw: 'BE0403170702' } }), { merk: 'nextgenmedia', nummer: '1', datum: '2027-01-02' }).fouten.some((f) => f.includes('klopt niet')))
  const zes = item({ regels: [nieuweRegel({ artikel: 'Boek', aantal: 1, prijs_excl: 20 }, 6)] })
  assert.ok(bouwFactuur(zes, { merk: 'nextgenmedia', nummer: '1', datum: '2027-01-02' }).fouten.some((f) => f.includes('verlaagd tarief')))
  const twintig = item({ regels: [nieuweRegel({ artikel: 'X', aantal: 1, prijs_excl: 20 }, 20)] })
  assert.ok(bouwFactuur(twintig, { merk: 'nextgenmedia', nummer: '1', datum: '2027-01-02' }).fouten.some((f) => f.includes('bestaat niet')))
  assert.equal(bouwFactuur(zes, { merk: 'nextgenmedia', nummer: '1', datum: '2027-01-02' }).doc, null)
})

test('0% btw: Belgische klant blokkeert, EU met btw-nummer = verlegd, EU zonder = blokkeert, buiten EU = niet onderworpen', () => {
  const nul = [nieuweRegel({ artikel: 'Kostenbijdrage project', aantal: 1, prijs_excl: 2000 }, 0)]
  const o = { merk: 'nextgenmedia' as const, nummer: '20270016', datum: '2026-12-05' }
  assert.ok(bouwFactuur(item({ regels: nul }), o).fouten.some((f) => f.includes('Belgische klant')))
  const nl = { ...klantBe, naam: 'Kristof Cuppens Holding B.V.', btw: 'NL857398957B01', straat: 'Swalmerstraat 61', postcode: '6041', gemeente: 'Roermond', land: null }
  const v = bouwFactuur(item({ klant: nl, regels: nul }), o)
  assert.deepEqual(v.fouten, [])
  assert.equal(v.doc!.regime, 'eu_verlegd')
  assert.deepEqual(v.doc!.vermeldingen, [VERMELDING.eu_verlegd])
  assert.equal(v.doc!.klant.land, 'Nederland')
  assert.ok(bouwFactuur(item({ klant: { ...nl, btw: null, land: 'Nederland' }, regels: nul }), o).fouten.some((f) => f.includes('btw-nummer uit de EU')))
  const us = bouwFactuur(item({ klant: { ...nl, btw: null, land: 'Verenigde Staten' }, regels: nul }), o)
  assert.deepEqual(us.fouten, [])
  assert.deepEqual(us.doc!.vermeldingen, [VERMELDING.buiten_eu])
  assert.ok(us.waarschuwingen.some((w) => w.includes('onderneming')))
  assert.ok(bouwFactuur(item({ klant: { ...nl, btw: null, land: null }, regels: nul }), o).fouten.some((f) => f.includes('welk land')))
  // 21% aan een onderneming in de EU: geen blokkade, wel een waarschuwing.
  const eu21 = bouwFactuur(item({ klant: nl }), o)
  assert.deepEqual(eu21.fouten, [])
  assert.ok(eu21.waarschuwingen.some((w) => w.includes('btw verlegd')))
})

test('pdf in beide huisstijlen: geldig, één pagina, metadata; veel regels = meer pagina’s', async () => {
  const uit = process.env.FACTUUR_PDF_UIT
  const nl = { ...klantBe, naam: 'Kristof Cuppens Holding B.V.', contact: null, btw: 'NL857398957B01', straat: 'Swalmerstraat 61', postcode: '6041', gemeente: 'Roermond', land: null }
  const media = bouwFactuur(item({
    regels: [
      nieuweRegel({ artikel: 'Sociale media management', omschrijving: 'Socialmediadiensten conform de overeenkomst voor de periode januari 2027, inclusief contentplanning, creatie en publicatie van berichten.', aantal: 1, prijs_excl: 1195 }, 21),
      nieuweRegel({ artikel: 'Kilometervergoeding contentshoot', omschrijving: 'Verplaatsing Corda Campus → Antwerpen en terug op 13/01: 160 km × € 0,43/km', aantal: 160, eenheid: 'km', prijs_excl: 0.43 }, 21),
    ],
    klant_referentie: 'PO-4512', mededeling: 'Bedankt voor de fijne samenwerking.',
  }), { merk: 'nextgenmedia', nummer: '2027-0017', datum: '2027-01-02' })
  const sol = bouwFactuur(item({ klant: nl, titel: 'AI-chatbot: oplevering workflow', periode: null, regels: [
    nieuweRegel({ artikel: 'Workflow offerteaanvragen', omschrijving: 'Bouw en oplevering van de workflow conform het auditrapport.', aantal: 1, prijs_excl: 4200 }, 0),
    nieuweRegel({ artikel: 'Uren december 2026', omschrijving: 'Ontwikkeling per uur', aantal: 6.5, eenheid: 'uur', prijs_excl: 95, korting_pct: 10 }, 0),
  ] }), { merk: 'nextgensolutions', nummer: '2027-0018', datum: '2027-01-02' })
  const lang = bouwFactuur(item({ regels: Array.from({ length: 40 }, (_, i) => nieuweRegel({ artikel: `Regel ${i + 1}`, omschrijving: 'Een omschrijving die over twee regels kan lopen als ze lang genoeg is, zoals deze hier die echt wat langer is dan normaal.', aantal: 1, prijs_excl: 10 }, 21)) }), { merk: 'nextgenmedia', nummer: '2027-0019', datum: '2027-01-02' })
  for (const [naam, u, paginas] of [['media', media, 1], ['solutions', sol, 1], ['lang', lang, 0]] as const) {
    assert.deepEqual(u.fouten, [], naam)
    const bytes = await maakFactuurPdf(u.doc!)
    const pdf = await PDFDocument.load(bytes)
    if (paginas) assert.equal(pdf.getPageCount(), paginas, naam)
    else assert.ok(pdf.getPageCount() > 1, naam)
    assert.equal(pdf.getTitle(), `Factuur ${u.doc!.nummer}`)
    if (uit) await writeFile(path.join(uit, `factuur-${naam}.pdf`), bytes)
  }
})

test('btw per tarief op het totaal van het tarief (zoals Peppol), periode als datums', () => {
  // Drie regels van € 0,05 aan 21%: per regel afgerond € 0,03, op het totaal € 0,15 × 21% = € 0,03.
  const r = Array.from({ length: 3 }, () => nieuweRegel({ artikel: 'x', aantal: 1, prijs_excl: 0.05 }, 21))
  const t = factuurTotalen(r)
  assert.equal(t.excl, 0.15)
  assert.equal(t.btw, 0.03)
  assert.equal(t.incl, 0.18)
  assert.deepEqual(periodeDatums({ prestatie_van: null, prestatie_tot: null, periode: '2027-02' }), { periodeVan: '2027-02-01', periodeTot: '2027-02-28' })
  assert.deepEqual(periodeDatums({ prestatie_van: '2027-01-05', prestatie_tot: '2027-01-20', periode: null }), { periodeVan: '2027-01-05', periodeTot: '2027-01-20' })
  assert.deepEqual(periodeDatums({ prestatie_van: null, prestatie_tot: null, periode: null }), { periodeVan: null, periodeTot: null })
})

test('Peppol: enkel Belgische onderneming met geldig btw-nummer, adres 0208 + ondernemingsnummer', () => {
  assert.equal(peppolAdres('BE 0403.170.701'), '0208:0403170701')
  assert.equal(peppolAdres('BE0403170702'), null)
  assert.equal(peppolAdres('NL857398957B01'), null)
  assert.equal(waaromGeenPeppol({ klant: { landCode: 'BE', btwRuw: 'BE0403170701' }, regime: 'binnenland' }), null)
  assert.match(waaromGeenPeppol({ klant: { landCode: 'BE', btwRuw: null }, regime: 'binnenland' })!, /geen btw-nummer/)
  assert.match(waaromGeenPeppol({ klant: { landCode: 'NL', btwRuw: 'NL857398957B01' }, regime: 'eu_verlegd' })!, /Belgische/)
})

test('Recommand: body met klant, regels, korting, betaling, periode en onze pdf als bijlage', () => {
  const u = bouwFactuur(item({ klant_referentie: 'PO-4512', regels: [
    nieuweRegel({ artikel: 'Sociale media management', omschrijving: 'Januari 2027', aantal: 1, prijs_excl: 1195 }, 21),
    nieuweRegel({ artikel: 'Uren', aantal: 6.5, eenheid: 'uur', prijs_excl: 95, korting_pct: 10 }, 21),
    nieuweRegel({ artikel: 'Kilometers', aantal: 160, eenheid: 'km', prijs_excl: 0.43 }, 21),
  ] }), { merk: 'nextgenmedia', nummer: '2027-0017', datum: '2027-01-02' })
  const b = recommandFactuur(u.doc!, { base64: 'JVBERi0=', bestandsnaam: 'Factuur 2027-0017 NextGenMedia Bakkerij Peeters BV.pdf' })
  assert.equal(b.recipient, '0208:0403170701')
  assert.equal(b.documentType, 'invoice')
  const d = b.document
  assert.equal(d.invoiceNumber, '2027-0017')
  assert.equal(d.issueDate, '2027-01-02')
  assert.equal(d.dueDate, '2027-02-01')
  assert.equal(d.purchaseOrderReference, 'PO-4512')
  assert.deepEqual(d.billingPeriod, { startDate: '2027-01-01', endDate: '2027-01-31' })
  assert.deepEqual(d.buyer, { name: 'Bakkerij Peeters BV', street: 'Kerkstraat 1', city: 'Hasselt', postalZone: '3500', country: 'BE', vatNumber: 'BE0403170701', enterpriseNumberScheme: '0208', enterpriseNumber: '0403170701' })
  assert.equal(d.paymentMeans[0].iban, 'BE19731080940512')
  assert.equal(d.paymentMeans[0].reference, u.doc!.mededeling)
  assert.equal(d.lines.length, 3)
  const uren = d.lines[1]
  assert.equal(uren.unitCode, 'HUR')
  assert.equal(uren.quantity, '6.50')
  assert.deepEqual(uren.discounts, [{ reasonCode: '95', reason: 'Korting', amount: '61.75' }])
  assert.equal(uren.netAmount, '555.75')
  assert.equal(d.lines[2].unitCode, 'KMT')
  assert.equal(d.lines[2].netAmount, '68.80')
  assert.equal(d.lines[0].description, 'Januari 2027')
  // De som van de regels = het totaal excl. btw van de pdf.
  assert.equal(d.lines.reduce((n, l) => n + Number(l.netAmount), 0).toFixed(2), u.doc!.totalen.excl.toFixed(2))
  assert.equal(d.attachments[0].mimeCode, 'application/pdf')
  assert.equal(d.attachments[0].embeddedDocument, 'JVBERi0=')
  assert.equal(JSON.stringify(b).includes('intern: niet tonen'), false)
  assert.equal(peppolRegel(nieuweRegel({ artikel: 'x', aantal: 1, prijs_excl: 10 }, 21), 0).discounts, undefined)
})

test('Peppol: vaste sleutel per item en nummer, decimalen, foutmeldingen van Recommand', () => {
  assert.equal(verzendSleutel('inv:abc', '2027-0017'), verzendSleutel('inv:abc', '2027-0017'))
  assert.notEqual(verzendSleutel('inv:abc', '2027-0017'), verzendSleutel('inv:abc', '2027-0018'))
  assert.ok(verzendSleutel('inv:abc', '2027 0017').length <= 255)
  assert.equal(decimaal(1), '1.00')
  assert.equal(decimaal(0.125), '0.125')
  assert.equal(decimaal(6.5), '6.50')
  assert.deepEqual(recommandFouten({ success: false, errors: { 'document.buyer.name': ['document.buyer.name: Required'] } }), ['document.buyer.name: Required'])
  assert.deepEqual(recommandFouten({ deliveries: [{ failure: { message: 'Recipient not found' } }] }), ['Recipient not found'])
})
