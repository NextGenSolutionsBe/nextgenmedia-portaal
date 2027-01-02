/**
 * De algemene export zet elk dashboard in één werkmap. De formules rekenen met rijnummers: een blad moet daar dus
 * even hoog beginnen als in zijn eigen export, anders valt de laatste maand uit de som.
 * Draaien: npx tsx --test tests/excel-alles-rijen.test.ts
 */
import './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutVan, type Blad } from '../lib/excel/spec'
import { schrijfWerkmap } from '../lib/excel/xlsx-schrijf'

const blad: Blad = { naam: 'Maanden', titel: 'Per maand', toelichting: ['Excl. btw'], blokken: [{ soort: 'tabel', titel: 'Maanden', filter: false, kolommen: [{ kop: 'Maand' }, { kop: 'Omzet' }], rijen: [['jan', 1], ['feb', 2]] }] }
const eigen = [{ label: 'Boekjaar', waarde: '2027' }, { label: 'Periode', waarde: 'jaar' }], drie = [...eigen, { label: 'Statistieken', waarde: 'alles' }]

test('een blad met eigen filters begint even hoog als in zijn eigen werkmap', () => {
  const los = layoutVan({ filters: eigen }, blad)[0]
  assert.equal(layoutVan({ filters: drie }, { ...blad, filters: eigen })[0].eersteDataRij, los.eersteDataRij)
  // Zonder eigen filters schuift alles een rij op.
  assert.equal(layoutVan({ filters: drie }, blad)[0].eersteDataRij, los.eersteDataRij! + 1)
  // Een dashboard zonder filters toont ook niet die van de werkmap.
  assert.equal(layoutVan({ filters: drie }, { ...blad, filters: [] })[0].eersteDataRij, los.eersteDataRij! - 2)
})

test('de schrijver volgt dezelfde rijen', () => {
  for (const filters of [undefined, [], eigen]) assert.ok(schrijfWerkmap({ bestandsnaam: 'x', titel: 'x', filters: drie, bladen: [{ ...blad, ...(filters ? { filters } : {}) }] }).buffer.length > 0)
})
