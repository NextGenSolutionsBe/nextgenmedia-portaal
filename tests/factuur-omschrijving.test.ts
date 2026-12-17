// Omschrijvingen op de factuur uit het contract: meerdere zinnen, de periode op de juiste plek (6 dec 2026).
// Uitvoeren: npx tsx tests/factuur-omschrijving.test.ts
import assert from 'node:assert/strict'
import { maakPlan, type PlanPost } from '../lib/facturatie/contract-plan'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nOmschrijvingen op de factuur\n')

const post = (x: Partial<PlanPost>): PlanPost => ({ naam: 'Sociale media management', soort: 'terugkerend', frequentie: 'maandelijks', bedrag: 1195, perioden: 3, start: '2027-01-01', inbegrepen: [], ...x })
const plan = (posten: PlanPost[]) => maakPlan({ contractTitel: 'Overeenkomst', getekendOp: '2026-12-01', posten, btwPct: 21, moment: 'eerste' })

test('[periode] in een tekst van meerdere zinnen: elke maand dezelfde tekst, enkel de maand verschilt', () => {
  const tekst = 'Beheer van de sociale media voor de periode [periode], conform de overeenkomst van 12 november 2026. Inbegrepen: 12 posts en 4 reels per maand op Instagram en Facebook en het community management.'
  const p = plan([post({ omschrijving: tekst })])
  assert.equal(p.facturen[0].omschrijving, 'Beheer van de sociale media voor de periode januari 2027, conform de overeenkomst van 12 november 2026. Inbegrepen: 12 posts en 4 reels per maand op Instagram en Facebook en het community management.')
  assert.equal(p.facturen[2].omschrijving, p.facturen[0].omschrijving.replace('januari', 'maart'))
})

test('Zonder [periode]: na "conform de overeenkomst van <datum>", niet midden in de datum', () => {
  const p = plan([post({ perioden: 1, omschrijving: 'Hosting van de website conform de overeenkomst van 12 november 2026. Inbegrepen: SSL en back-ups.' })])
  assert.equal(p.facturen[0].omschrijving, 'Hosting van de website conform de overeenkomst van 12 november 2026 voor de periode januari 2027. Inbegrepen: SSL en back-ups.')
})

test('Zonder [periode] en zonder "conform": de periode komt bij de eerste zin', () => {
  const p = plan([post({ perioden: 1, omschrijving: 'Onderhoud van de website. Omvat updates en een maandelijkse controle.' })])
  assert.equal(p.facturen[0].omschrijving, 'Onderhoud van de website voor de periode januari 2027. Omvat updates en een maandelijkse controle.')
})

test('Eenmalig: [periode] valt weg, de rest blijft staan', () => {
  const p = plan([post({ naam: 'Voorschot website (50%)', soort: 'eenmalig', frequentie: 'eenmalig', bedrag: 1500, perioden: 1, start: '2026-12-01', omschrijving: 'Voorschot van 50% op het ontwerp en de bouw van de website voor de periode [periode], conform de overeenkomst. Het saldo van 50% volgt bij de oplevering.' })])
  assert.equal(p.facturen[0].omschrijving, 'Voorschot van 50% op het ontwerp en de bouw van de website, conform de overeenkomst. Het saldo van 50% volgt bij de oplevering.')
})

console.log(`\n${n} tests geslaagd\n`)
