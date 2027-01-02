// Invulvelden voor ons bij klantcontracten.
// Uitvoeren: npx tsx --test tests/ons-velden.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import {
  isOnsVeld, klantVelden, onsVelden, saneerVelden, voorstelOnsWaarde, controleerOnsWaarden, metOnsVelden, onsLabels, datumKort,
} from '../lib/contracten/ons-velden'
import { stempelTegenhandtekening } from '../lib/contracten/tegenhandtekening-pdf'

const v = (label: string, extra: Record<string, unknown> = {}) => ({ label, type: 'text', page_number: 1, x: 10, y: 50, width: 160, height: 16, required: false, ...extra })

test('de klant ziet enkel haar eigen velden', () => {
  const velden = [v('Naam klant'), v('Datum', { wie: 'ons', type: 'date' }), v('Handtekening', { type: 'signature' })]
  assert.deepEqual(klantVelden(velden).map((f) => f.label), ['Naam klant', 'Handtekening'])
  assert.deepEqual(onsVelden(velden).map((f) => f.label), ['Datum'])
  assert.equal(isOnsVeld({ wie: 'klant' }), false)
  // Onze handtekening is het gele blok, geen veld.
  assert.deepEqual(onsVelden([v('Handtekening', { type: 'signature', wie: 'ons' })]), [])
})

test('saneren houdt bij wie invult en laat het label staan', () => {
  const s = saneerVelden([v(' Naam ', { wie: 'ons' }), v(''), v('Btw', { wie: 'iemand', type: 'raar', x: 500 })])
  assert.equal(s.length, 2)
  assert.equal(s[0].label, ' Naam ')
  assert.equal(s[0].wie, 'ons')
  assert.equal(s[1].wie, undefined)
  assert.equal(s[1].type, 'text')
  assert.equal(s[1].x, 100)
  assert.deepEqual(saneerVelden('nee'), [])
})

test('voorstellen voor datum, naam, btw-nummer en meer', () => {
  const ctx = { naam: 'Bram Reinquin', email: 'bram@voorbeeld.be', op: new Date('2026-11-29T23:30:00Z') }
  assert.equal(voorstelOnsWaarde({ label: 'Datum', type: 'date' }, ctx), '30/11/2026')
  assert.equal(datumKort(new Date('2026-03-05T10:00:00Z')), '05/03/2026')
  assert.equal(voorstelOnsWaarde({ label: 'Naam', type: 'text' }, ctx), 'Bram Reinquin')
  assert.equal(voorstelOnsWaarde({ label: 'Btw-nummer', type: 'text' }, ctx), 'BE1044.961.303')
  assert.equal(voorstelOnsWaarde({ label: 'Ondernemingsnummer', type: 'text' }, ctx), '1044.961.303')
  assert.equal(voorstelOnsWaarde({ label: 'Bedrijfsnaam', type: 'text' }, ctx), 'NextGen Agency BV')
  assert.equal(voorstelOnsWaarde({ label: 'Functie', type: 'text' }, ctx), 'Zaakvoerder')
  assert.equal(voorstelOnsWaarde({ label: 'Opgemaakt te', type: 'text' }, ctx), 'Hasselt')
  assert.equal(voorstelOnsWaarde({ label: 'E-mail', type: 'email' }, ctx), 'bram@voorbeeld.be')
  assert.equal(voorstelOnsWaarde({ label: 'Opmerking', type: 'text' }, ctx), '')
})

test('nakijken wat we invulden', () => {
  const velden = [v('Datum', { wie: 'ons', required: true }), v('Datum', { wie: 'ons', page_number: 2 }), v('Akkoord', { wie: 'ons', type: 'checkbox', required: true }), v('Naam klant', { required: true })]
  assert.deepEqual(onsLabels(velden).map((l) => l.label), ['Datum', 'Akkoord'])
  assert.deepEqual(controleerOnsWaarden(velden, {}), { ok: false, fout: 'Vul nog in: Datum.' })
  const r = controleerOnsWaarden(velden, { Datum: '  29/11/2026 ', Akkoord: true, 'Naam klant': 'hack' })
  assert.deepEqual(r, { ok: true, waarden: { Datum: '29/11/2026', Akkoord: 'X' } })
  assert.deepEqual(controleerOnsWaarden([], 'x'), { ok: true, waarden: {} })
})

test('onze velden aanpassen laat die van de klant ongemoeid', () => {
  const bestaand = [v('Naam klant'), v('Datum', { wie: 'ons' })]
  const uit = metOnsVelden(bestaand, [v('Datum', { y: 70 }), v('Btw-nummer'), v('Handtekening', { type: 'signature' })])
  assert.deepEqual(uit.map((f) => `${f.label}:${f.wie ?? 'klant'}`), ['Naam klant:klant', 'Datum:ons', 'Btw-nummer:ons'])
  assert.equal(uit[1].y, 70)
})

test('onze velden komen op de pdf naast onze handtekening', async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([595, 842])
  const bron = await pdf.save()
  // 1x1 png
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  const zonder = await stempelTegenhandtekening(bron, png, { page: 1, x: 55, y: 80, w: 180, h: 60 }, '29 november 2026, 14:00')
  const met = await stempelTegenhandtekening(bron, png, { page: 1, x: 55, y: 80, w: 180, h: 60 }, '29 november 2026, 14:00', {
    velden: [v('Datum', { wie: 'ons' }), v('Naam klant')], waarden: { Datum: '29/11/2026', 'Naam klant': 'mag niet' },
  })
  assert.ok(met.bytes.length > zonder.bytes.length)
  assert.equal(met.zone.page, 1)
})
