// Uren als Excel: dag, week of maand (5 dec 2026).
//   npx tsx tests/uren-excel.test.ts
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  return origineel.call(this, req, parent, isMain)
}
/* eslint-disable @typescript-eslint/no-require-imports */
const { periodeVan, weekNummer, urenWerkmap } = require('../lib/uitvoering/uren-export') as typeof import('../lib/uitvoering/uren-export')
const { schrijfWerkmap } = require('../lib/excel/xlsx-schrijf') as typeof import('../lib/excel/xlsx-schrijf')
/* eslint-enable @typescript-eslint/no-require-imports */

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('dag: enkel die dag; een ongeldige datum = vandaag', () => {
  const p = periodeVan('dag', '2026-12-05', '2026-12-05')
  assert.equal(p.van, '2026-12-05'); assert.equal(p.tot, '2026-12-05')
  assert.match(p.label, /zaterdag 5 december 2026/)
  assert.equal(periodeVan('dag', 'onzin', '2026-12-04').van, '2026-12-04')
})

test('week: maandag tot zondag, met het weeknummer', () => {
  const p = periodeVan('week', '2026-12-05', '2026-12-05') // zaterdag
  assert.equal(p.van, '2026-11-30'); assert.equal(p.tot, '2026-12-06')
  assert.equal(weekNummer('2026-11-30').week, 49)
  assert.match(p.label, /^Week 49: 30 november tot 6 december 2026$/)
  // Een zondag hoort bij de week ervoor.
  assert.equal(periodeVan('week', '2026-12-06', '2026-12-06').van, '2026-11-30')
  // Over de jaarwissel: 1 jan 2027 is een vrijdag, week 53 van 2026.
  const w = periodeVan('week', '2027-01-01', '2027-01-01')
  assert.equal(w.van, '2026-12-28'); assert.equal(w.tot, '2027-01-03')
  assert.equal(weekNummer('2026-12-28').week, 53)
})

test('maand: eerste tot laatste dag, ook februari', () => {
  const p = periodeVan('maand', '2026-12-17', '2026-12-17')
  assert.equal(p.van, '2026-12-01'); assert.equal(p.tot, '2026-12-31'); assert.equal(p.label, 'December 2026')
  assert.equal(periodeVan('maand', '2027-02-10', '2027-02-10').tot, '2027-02-28')
  assert.equal(periodeVan('maand', '2028-02-10', '2028-02-10').tot, '2028-02-29')
})

const regel = (o: Partial<import('../lib/uitvoering/uren-export').ExportRegel>) => ({
  datum: '2026-12-01', wie: 'Bram Reinquin', klant: 'Falcomotive', project: 'AI-chatbot', bedrijf: 'nextgensolutions',
  start_op: '2026-12-01T08:00:00Z', eind_op: '2026-12-01T09:30:00Z', minuten: 90, notitie: 'Flow gebouwd', factureerbaar: true,
  bron: 'timer' as const, lopend: false, opFactuur: false, ...o,
})

test('werkmap: blad Uren met elke regel en de som, blad Overzicht per project en per dag', () => {
  const p = periodeVan('week', '2026-12-01', '2026-12-05')
  const w = urenWerkmap({ periode: p, iedereen: false, wie: 'Bram Reinquin', regels: [
    regel({}),
    regel({ datum: '2026-12-02', start_op: null, eind_op: null, minuten: 45, notitie: null, bron: 'hand' }),
  ] })
  assert.equal(w.bladen.length, 2)
  const uren = w.bladen[0].blokken[0]
  assert.equal(uren.soort, 'tabel')
  if (uren.soort !== 'tabel') return
  assert.equal(uren.rijen.length, 2)
  assert.ok(!uren.kolommen.some((k) => k.kop === 'Wie'), 'eigen uren: geen kolom Wie')
  const totaal = uren.totaal!.find((c) => typeof c === 'object' && c !== null && 'f' in c) as { f: string; v: number }
  assert.equal(totaal.v, 2.25)
  assert.match(totaal.f, /^SUM\([A-Z]\{R1\}:[A-Z]\{R2\}\)$/)
  const rij = uren.rijen[1] as unknown[]
  assert.ok(rij.includes('Met de hand'))
  const titels = w.bladen[1].blokken.map((b) => b.titel)
  assert.deepEqual(titels, ['Samen', 'Per project', 'Per dag'])
  assert.match(w.bestandsnaam, /^Uren_Bram_2026-week-49$/)
})

test('iedereen (zaakvoerder): kolom Wie en Per persoon; een lopende timer staat erbij', () => {
  const p = periodeVan('dag', '2026-12-01', '2026-12-05')
  const w = urenWerkmap({ periode: p, iedereen: true, wie: 'Bram Reinquin', regels: [
    regel({}), regel({ wie: 'Jonathan De Prest', lopend: true, eind_op: null, minuten: 20 }),
  ] })
  const uren = w.bladen[0].blokken[0]
  if (uren.soort !== 'tabel') throw new Error('tabel verwacht')
  assert.equal(uren.kolommen[1].kop, 'Wie')
  assert.ok((uren.rijen[1] as unknown[]).includes('Timer (loopt nog)'))
  assert.ok(w.bladen[1].blokken.some((b) => b.titel === 'Per persoon'))
  assert.ok(!w.bladen[1].blokken.some((b) => b.titel === 'Per dag'), 'een dag: geen Per dag')
})

test('een echt .xlsx-bestand, ook zonder uren', () => {
  const p = periodeVan('maand', '2026-12-01', '2026-12-05')
  for (const regels of [[regel({})], []]) {
    const x = schrijfWerkmap(urenWerkmap({ periode: p, iedereen: false, wie: 'Bram', regels }), new Date('2026-12-05T10:00:00Z'))
    assert.equal(x.buffer.subarray(0, 2).toString(), 'PK')
    assert.match(x.bestandsnaam, /^Uren_Bram_maand-2026-12_2026-12-05\.xlsx$/)
  }
})

console.log(`\n${n} tests geslaagd`)
