// Projecten per uur en klanten van NextGenSolutions (13 dec 2026).
//   npx tsx tests/klant-solutions.test.ts
import assert from 'node:assert/strict'
import { leesNgsDiensten, heeftAiSoftware, klantUren, maandStand } from '../lib/klanten/solutions'
import { urenMaandVan, urenTekst } from '../lib/facturatie/planner-model'
import { urenWerkmap, periodeVan, type ExportRegel } from '../lib/uitvoering/uren-export'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
const KAART = '948727cb-5076-4afe-b392-3d7f029df2c9'

test('wat de klant afneemt: enkel AI software op maat en Opleiding, elk één keer, vaste volgorde', () => {
  assert.deepEqual(leesNgsDiensten(['opleiding', 'ai_software', 'opleiding', 'iets']), ['ai_software', 'opleiding'])
  assert.deepEqual(leesNgsDiensten(null), [])
  assert.deepEqual(leesNgsDiensten('ai_software'), [])
  assert.equal(heeftAiSoftware(['opleiding']), false)
  assert.equal(heeftAiSoftware(['ai_software']), true)
  assert.equal(heeftAiSoftware(null), false)
})

test('maanditem met uren: telt op tot de laatste dag en wordt dan gefactureerd', () => {
  const u = urenMaandVan(`uren:${KAART}:2026-12`, '2026-12-13')!
  assert.deepEqual(u, { maand: '2026-12', laatsteDag: '2026-12-31', loopt: true })
  assert.equal(urenTekst(u, '2026-12-31'), 'Uren december 2026 · telt op tot 31 dec · factureren op 31 dec')
  // Op de laatste dag telt het nog op; de dag erna is de maand voorbij.
  assert.equal(urenMaandVan(`uren:${KAART}:2026-12`, '2026-12-31')!.loopt, true)
  const klaar = urenMaandVan(`uren:${KAART}:2026-12`, '2027-01-01')!
  assert.equal(klaar.loopt, false)
  assert.equal(urenTekst(klaar, '2027-01-01'), 'Uren december 2026 · maand voorbij, klaar om te factureren')
  assert.equal(urenMaandVan(`uren:${KAART}:2027-02`, '2027-02-10')!.laatsteDag, '2027-02-28')
  assert.equal(urenMaandVan('ngs-audit:x', '2026-12-13'), null)
  assert.equal(urenMaandVan(null, '2026-12-13'), null)
  assert.equal(urenMaandVan(`uren:${KAART}:2026-13`, '2026-12-13'), null)
})

test('stand van een maand: loopt, te factureren, gefactureerd', () => {
  assert.equal(maandStand('2026-12', '2026-12-13', ['a'], []), 'loopt')
  assert.equal(maandStand('2026-11', '2026-12-13', ['a'], [{ kaart_id: 'a', maand: '2026-11', gefactureerd: false }]), 'te_factureren')
  assert.equal(maandStand('2026-11', '2026-12-13', ['a', 'b'], [{ kaart_id: 'a', maand: '2026-11', gefactureerd: true }]), 'te_factureren')
  assert.equal(maandStand('2026-11', '2026-12-13', ['a'], [{ kaart_id: 'a', maand: '2026-11', gefactureerd: true }]), 'gefactureerd')
})

test('klantapp: uren per maand, het bedrag zoals de factuur, elke dag wat we deden', () => {
  const r = klantUren({
    vandaag: '2026-12-13',
    projecten: [{ id: 'a', titel: 'Software op maat', uurtarief: 95 }, { id: 'b', titel: 'Zonder tarief', uurtarief: null }],
    uren: [
      { kaart_id: 'a', datum: '2026-12-08', minuten: 95, wie: 'Marco Castermans', notitie: 'Koppeling met de boekhouding', start_op: '2026-12-08T08:00:00Z' },
      { kaart_id: 'a', datum: '2026-12-08', minuten: 33, wie: 'Marco Castermans', notitie: null, start_op: '2026-12-08T13:00:00Z' },
      { kaart_id: 'a', datum: '2026-12-10', minuten: 60, wie: 'Jonathan De Prest', notitie: '  Tests  ', start_op: null },
      { kaart_id: 'b', datum: '2026-12-10', minuten: 30, wie: 'Bram', notitie: 'Overleg', start_op: null },
      { kaart_id: 'a', datum: '2026-11-20', minuten: 120, wie: 'Marco Castermans', notitie: 'Analyse', start_op: null },
      { kaart_id: 'x', datum: '2026-12-10', minuten: 600, wie: 'Iemand', notitie: 'Ander project', start_op: null },
    ],
    facturen: [{ kaart_id: 'a', maand: '2026-11', gefactureerd: true }],
  })
  // Maanden: nieuwste eerst, enkel tot nu.
  assert.deepEqual(r.maanden.map((m) => m.maand), ['2026-12', '2026-11'])
  assert.equal(r.maand.maand, '2026-12')
  assert.equal(r.maand.stand, 'loopt')
  assert.equal(r.maand.factuurDatum, '2026-12-31') // sinds 21 dec 2026 de laatste dag van de maand
  // 128 + 60 + 30 minuten; een project van een andere klant telt nooit mee.
  assert.equal(r.maand.minuten, 218)
  // Zoals de factuur: per dag per persoon 2,13 u + 1 u, maal 95 = 202,35 + 95. Zonder tarief: niet in het bedrag.
  assert.equal(r.maand.bedrag, 297.35)
  assert.deepEqual(r.projecten.map((p) => [p.titel, p.minuten, p.bedrag]), [['Software op maat', 188, 297.35], ['Zonder tarief', 30, null]])
  // Nieuwste dag bovenaan, voornaam, notitie getrimd, zonder notitie = null.
  assert.deepEqual(r.dagen.map((d) => [d.datum, d.minuten]), [['2026-12-10', 90], ['2026-12-08', 128]])
  assert.deepEqual(r.dagen[1].regels, [{ wie: 'Marco', minuten: 95, notitie: 'Koppeling met de boekhouding' }, { wie: 'Marco', minuten: 33, notitie: null }])
  assert.equal(r.dagen[0].regels[0].notitie, 'Tests')
  // Een vorige maand: gefactureerd.
  assert.equal(r.maanden[1].stand, 'gefactureerd')
  assert.equal(r.maanden[1].bedrag, 190)
})

test('klantapp: een andere maand kiezen, een onbekende maand = de huidige, zonder uren een lege maand', () => {
  const basis = { vandaag: '2026-12-13', projecten: [{ id: 'a', titel: 'P', uurtarief: 100 }], facturen: [] }
  const uren = [{ kaart_id: 'a', datum: '2026-10-02', minuten: 60, wie: 'Marco', notitie: 'x', start_op: null }]
  assert.equal(klantUren({ ...basis, uren, maand: '2026-10' }).maand.maand, '2026-10')
  assert.equal(klantUren({ ...basis, uren, maand: '2026-10' }).maand.stand, 'te_factureren')
  assert.equal(klantUren({ ...basis, uren, maand: '2030-01' }).maand.maand, '2026-12')
  assert.equal(klantUren({ ...basis, uren, maand: 'kapot' }).maand.maand, '2026-12')
  const leeg = klantUren({ ...basis, projecten: [], uren: [] })
  assert.deepEqual(leeg.maanden.map((m) => [m.maand, m.minuten, m.bedrag]), [['2026-12', 0, null]])
  assert.deepEqual(leeg.dagen, [])
})

const regel = (o: Partial<ExportRegel>): ExportRegel => ({
  datum: '2026-12-01', wie: 'Bram Reinquin', klant: 'Steegmans', project: 'Software op maat', bedrijf: 'nextgensolutions',
  start_op: null, eind_op: null, minuten: 60, notitie: 'x', factureerbaar: true, bron: 'hand', lopend: false, opFactuur: false, ...o,
})

test('Excel: kolom per uur of vaste prijs en een overzicht daarvan', () => {
  const p = periodeVan('maand', '2026-12-01', '2026-12-13')
  const w = urenWerkmap({ periode: p, iedereen: true, wie: 'Bram', regels: [regel({ facturatie: 'uren' }), regel({ facturatie: 'vast', minuten: 30, project: 'Chatbot' }), regel({ bedrijf: 'nextgenmedia', facturatie: null })] })
  const uren = w.bladen[0].blokken[0]
  if (uren.soort !== 'tabel') throw new Error('tabel verwacht')
  const kol = uren.kolommen.findIndex((k) => k.kop === 'Per uur of vaste prijs')
  assert.ok(kol > 0)
  assert.deepEqual(uren.rijen.map((r) => (r as unknown[])[kol]), ['Per uur', 'Vaste prijs', ''])
  const groep = w.bladen[1].blokken.find((b) => b.titel === 'Per uur of vaste prijs')
  assert.ok(groep && groep.soort === 'tabel')
  if (groep?.soort === 'tabel') assert.deepEqual(groep.rijen.map((r) => r[0]), ['Per uur', 'Vaste prijs'])
  // Zonder facturatie (bv. enkel Media): geen extra kolom.
  const media = urenWerkmap({ periode: p, iedereen: false, wie: 'Bram', regels: [regel({ bedrijf: 'nextgenmedia' })] }).bladen[0].blokken[0]
  if (media.soort === 'tabel') assert.ok(!media.kolommen.some((k) => k.kop === 'Per uur of vaste prijs'))
})

console.log(`\n${n} tests geslaagd`)
