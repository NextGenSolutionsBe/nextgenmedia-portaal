import assert from 'node:assert/strict'
import { extraTekst, extraRedenUitBon } from '../lib/vennoot-uitgaven'

// Zonder document: exact de tekst van vroeger, dus elk bestaand akkoord blijft geldig.
const zonder = { id: 'x1', vennoten: ['bram' as const], maand: '2026-12', bedrag: 215.62, reden: 'Factuur privé betaald.' }
assert.equal(extraTekst(zonder), 'Extra budget x1\nVoor: bram\nMaand: 2026-12\nBedrag per vennoot: 215.62\nWaarom: Factuur privé betaald.')
assert.equal(extraTekst({ ...zonder, bewijs_pad: null, bewijs_naam: null }), extraTekst(zonder))
// Met document: een regel erbij, dus een nieuw document = opnieuw akkoord.
assert.equal(extraTekst({ ...zonder, bewijs_pad: 'bonnen/abc/factuur.pdf', bewijs_naam: 'factuur.pdf' }), `${extraTekst(zonder)}\nDocument: factuur.pdf (bonnen/abc/factuur.pdf)`)

// Reden uit de gelezen factuur.
const r = extraRedenUitBon({ winkel: 'Coolblue', omschrijving: 'Laptoptas en muis.', datum: '2026-12-03', bedrag: 215.62 })!
assert.match(r, /^Factuur van Coolblue van 3 december 2026 \(€\s?215,62\) privé betaald: Laptoptas en muis\.$/)
assert.match(extraRedenUitBon({ winkel: null, omschrijving: null, datum: null, bedrag: 40 })!, /^Factuur \(€\s?40,00\) privé betaald\.$/)
assert.equal(extraRedenUitBon({ winkel: null, omschrijving: null, datum: '2026-12-03', bedrag: null }), null)
console.log('vennoot-extra-document: ok')
