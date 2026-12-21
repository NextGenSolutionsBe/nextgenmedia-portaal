/**
 * Facturen (21 dec 2026): bundelen, bestelbon altijd op de factuur, bijlagen
 * mee via Peppol en het verkoopadres van Clearfacts.
 * Draaien: npx tsx tests/facturen-bundel-clearfacts.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bundelFout, bundelTitel, bundelTotalen, isOpen, standaardMee, waaromNietBundelen, type BundelFactuur } from '../lib/facturen/bundel'
import { nieuweRegel } from '../lib/facturen/regels'
import { bouwFactuur, referenties } from '../lib/facturen/factuur-document'
import { kiesPeppolBijlagen, peppolMime, recommandFactuur, PEPPOL_BIJLAGEN_MAX } from '../lib/facturen/peppol'
import { valideerFacturatie } from '../lib/instellingen/valideer'
import { STANDAARD_FACTURATIE } from '../lib/instellingen/model'
import type { ItemDetail } from '../lib/facturatie/item-model'

const f = (deel: Partial<BundelFactuur> = {}): BundelFactuur => ({
  id: 'a', client_id: 'k1', contract_id: 'c1', bedrijf: 'nextgenmedia', status: 'te_versturen', gebundeld_in: null, wacht_op: null,
  invoice_date: '2026-12-31', description: 'Pagina’s', amount_excl: 700, ...deel,
})

test('bundelen: enkel dezelfde klant, hetzelfde contract en bedrijf, en open', () => {
  const h = f({ id: 'h' })
  assert.equal(waaromNietBundelen(h, f({ id: 'x' })), null)
  assert.equal(waaromNietBundelen(h, f({ id: 'h' })), 'Dat is de factuur zelf.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', client_id: 'k2' })), 'Andere klant.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', contract_id: 'c2' })), 'Ander contract.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', contract_id: null })), 'Ander contract.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', bedrijf: 'nextgensolutions' })), 'Ander bedrijf.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', gebundeld_in: 'z' })), 'Zit al in een andere factuur.')
  assert.equal(waaromNietBundelen(h, f({ id: 'x', wacht_op: 'branding_oplevering' })), 'Wacht nog op een oplevering.')
  for (const status of ['verstuurd', 'gefactureerd', 'betaald', 'geannuleerd', 'gecrediteerd']) {
    assert.equal(waaromNietBundelen(h, f({ id: 'x', status })), 'Al gefactureerd of geannuleerd.', status)
  }
  assert.equal(waaromNietBundelen(h, f({ id: 'x', heeft_bundel: true })), 'Daar zitten zelf al andere facturen in.')
  // Zonder contract en zonder bedrijf: twee losse facturen van dezelfde klant mogen samen.
  assert.equal(waaromNietBundelen(f({ id: 'h', contract_id: null, bedrijf: null }), f({ id: 'x', contract_id: null, bedrijf: null })), null)
})

test('bundelen: open, voorgevinkt in dezelfde maand, titel en foutmeldingen', () => {
  assert.equal(isOpen(f()), true)
  assert.equal(isOpen(f({ status: 'Verstuurd' })), false)
  assert.equal(isOpen(f({ gebundeld_in: 'z' })), false)
  assert.equal(standaardMee(f(), f({ invoice_date: '2026-12-01' })), true)
  assert.equal(standaardMee(f(), f({ invoice_date: '2027-01-31' })), false)
  assert.equal(standaardMee(f({ invoice_date: null }), f()), false)
  assert.equal(bundelTitel('Nieuwe website', 'Pagina’s'), 'Nieuwe website')
  assert.equal(bundelTitel('  ', 'Pagina’s'), 'Pagina’s')
  assert.match(bundelFout('ERROR: regels_gewijzigd'), /veranderde intussen/)
  assert.match(bundelFout('andere_niet_open'), /intussen gefactureerd/)
  assert.match(bundelFout('iets anders'), /niets veranderd/)
})

test('bundelen: totalen zoals de editor (excl., incl., contractwaarde, één btw-tarief)', () => {
  const regels = [
    nieuweRegel({ artikel: 'Juridische pagina’s', aantal: 1, prijs_excl: 150 }, 21),
    nieuweRegel({ artikel: 'Duitse teksten', aantal: 1, prijs_excl: 200 }, 21),
    nieuweRegel({ artikel: 'Kilometers', aantal: 100, prijs_excl: 0.43, is_extra: true }, 21),
  ]
  const t = bundelTotalen(regels)
  assert.equal(t.excl, 393)
  assert.equal(t.contract, 350)
  assert.equal(t.incl, 475.53)
  assert.equal(t.vat, 21)
  assert.equal(bundelTotalen([...regels, nieuweRegel({ artikel: 'Boek', prijs_excl: 10 }, 6)]).vat, null)
})

test('bestelbon staat altijd op de factuur, de referentie enkel als ze iets anders zegt', () => {
  assert.deepEqual(referenties(null, 'PO-77'), { bestelbon: 'PO-77', referentie: null })
  assert.deepEqual(referenties('PO-77', 'PO-77'), { bestelbon: 'PO-77', referentie: null })
  assert.deepEqual(referenties('po 77', 'PO-77'), { bestelbon: 'PO-77', referentie: null })
  assert.deepEqual(referenties('Bestelbon PO-77', 'PO-77'), { bestelbon: 'PO-77', referentie: null })
  assert.deepEqual(referenties('Project Zuid', 'PO-77'), { bestelbon: 'PO-77', referentie: 'Project Zuid' })
  assert.deepEqual(referenties('Project Zuid', null), { bestelbon: null, referentie: 'Project Zuid' })
  assert.deepEqual(referenties('  ', ' '), { bestelbon: null, referentie: null })
})

const klant = { id: 'k1', naam: 'Bakkerij Peeters BV', contact: null, email: null, facturatie_email: null, telefoon: null, btw: 'BE0403.170.701', straat: 'Kerkstraat 1', postcode: '3500', gemeente: 'Hasselt', land: null }
const item = (deel: Partial<ItemDetail> = {}): ItemDetail => ({
  klant, project: null, titel: 'Website', type: 'eenmalig', datum: '2027-01-05', prestatie_van: null, prestatie_tot: null, periode: null,
  betaaltermijn: 30, klant_referentie: null, regels: [nieuweRegel({ artikel: 'Website', aantal: 1, prijs_excl: 1995 }, 21)],
  mededeling: null, notitie: null, extern_factuurnummer: null, ...deel,
})

test('de bestelbon van het contract gaat via Peppol als bestelreferentie, ook met een andere referentie', () => {
  const u = bouwFactuur(item({ bestelbon: 'PO-77', klant_referentie: 'Project Zuid' }), { merk: 'nextgenmedia', nummer: '2027-0017', datum: '2027-01-05' })
  assert.ok(u.doc)
  assert.equal(u.doc!.bestelbon, 'PO-77')
  assert.equal(u.doc!.referentie, 'Project Zuid')
  const body = recommandFactuur(u.doc!, { base64: 'AAAA', bestandsnaam: 'Factuur 2027-0017.pdf' })
  assert.equal(body.document.purchaseOrderReference, 'PO-77')
  assert.match(String(body.document.note ?? ''), /Uw referentie: Project Zuid/)
  const zonder = bouwFactuur(item({ klant_referentie: 'PO-4512' }), { merk: 'nextgenmedia', nummer: '2027-0018', datum: '2027-01-05' })
  assert.equal(recommandFactuur(zonder.doc!, { base64: 'AAAA', bestandsnaam: 'x.pdf' }).document.purchaseOrderReference, 'PO-4512')
})

test('Peppol-bijlagen: enkel toegelaten soorten, samen hoogstens 15 MB, in volgorde', () => {
  assert.equal(peppolMime('bestelbon.PDF'), 'application/pdf')
  assert.equal(peppolMime('foto.jpeg'), 'image/jpeg')
  assert.equal(peppolMime('uren.xlsx'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.equal(peppolMime('offerte.docx'), null)
  assert.equal(peppolMime('zonder-extensie'), null)
  const k = kiesPeppolBijlagen([
    { id: '1', naam: 'bestelbon.pdf', grootte: 200_000 },
    { id: '2', naam: 'brief.docx', grootte: 10_000 },
    { id: '3', naam: 'groot.pdf', grootte: PEPPOL_BIJLAGEN_MAX },
    { id: '4', naam: 'uren.csv', grootte: 1_000 },
  ])
  assert.deepEqual(k.mee.map((b) => b.id), ['1', '4'])
  assert.deepEqual(k.niet.map((b) => b.naam), ['brief.docx', 'groot.pdf'])
  const u = bouwFactuur(item(), { merk: 'nextgenmedia', nummer: '2027-0019', datum: '2027-01-05' })
  const body = recommandFactuur(u.doc!, { base64: 'AAAA', bestandsnaam: 'Factuur.pdf' }, [{ naam: 'bestelbon é.pdf', mime: 'application/pdf', base64: 'BBBB' }])
  assert.equal(body.document.attachments.length, 2)
  assert.equal(body.document.attachments[0].embeddedDocument, 'AAAA')
  assert.equal(body.document.attachments[1].id, 'BIJLAGE-1')
  assert.equal(body.document.attachments[1].filename, 'bestelbon _.pdf')
  assert.equal(body.document.attachments[1].embeddedDocument, 'BBBB')
})

test('verkoopadres van Clearfacts: standaard dat van de BV, leeg = uit, enkel clearfacts.be', () => {
  const basis = { ...STANDAARD_FACTURATIE } as Record<string, unknown>
  delete basis.clearfacts_verkoop
  const zonder = valideerFacturatie(basis)
  assert.ok(zonder.ok && zonder.waarde.clearfacts_verkoop === 'verkoop-1044961303@carmansaccountants.clearfacts.be')
  const leeg = valideerFacturatie({ ...basis, clearfacts_verkoop: '' })
  assert.ok(leeg.ok && leeg.waarde.clearfacts_verkoop === '')
  const hoofd = valideerFacturatie({ ...basis, clearfacts_verkoop: ' Verkoop-1@Kantoor.ClearFacts.be ' })
  assert.ok(hoofd.ok && hoofd.waarde.clearfacts_verkoop === 'verkoop-1@kantoor.clearfacts.be')
  assert.equal(valideerFacturatie({ ...basis, clearfacts_verkoop: 'boekhouding@gmail.com' }).ok, false)
})
