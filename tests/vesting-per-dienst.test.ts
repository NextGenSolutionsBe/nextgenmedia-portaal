// Vesting: één contract opsplitsen per dienst, met een andere rol van Marco per dienst.
// Uitvoeren: npx tsx tests/vesting-per-dienst.test.ts
import assert from 'node:assert/strict'
import {
  STANDAARD_INSTELLINGEN as I, berekenVesting, controleerVerdeling, dienstFactor, leesVerdeling, toerekeningsfactor, verdelingFactor,
  type Contract, type DienstDeel,
} from '../lib/vesting'
import { beschrijfAkkoord, certificaatRegels, contractAkkoord, inhoudTekst, wijzigingen } from '../lib/vesting-akkoord'
import { naarContract } from '../lib/vesting-rijen'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }

const contract = (over: Partial<Contract> = {}): Contract => ({
  id: 'c25', nr: 'C-025', klant: 'Metaalwerken Bartels', ondertekend_op: '2026-12-07', start_dienst: null, einde_dienst: null, dienst: 'Social media management',
  facturatiemodel: 'eenmalig', maandbedrag: null, duur_maanden: null, handmatige_totaalwaarde: 20148, uitgesloten_kosten: 0,
  status: 'actief', betalingen_op_schema: true, appointment_door_marco: true, closed_door_marco: false,
  laatste_betaalde_maand: null, reden_stop: null, notitie: null, contract_id: null, lead_soort: null, ...over,
})
const bartels: DienstDeel[] = [
  { dienst: 'Social media management', bedrag: 11748, afspraak: true, closing: false, pct: null },
  { dienst: 'Advertising', bedrag: 8400, afspraak: true, closing: true, pct: null },
]

console.log('\nVesting — opsplitsen per dienst\n')

test('Bartels: sociale media enkel afspraak (50%), advertising afspraak en closing (100%) = € 14.274', () => {
  const c = berekenVesting([contract({ verdeling: bartels })], [], [], I).contracten[0]
  assert.equal(Math.round(c.meetellend * 100) / 100, 14274)
  assert.equal(Math.round(c.factor * 10000) / 100, 70.85)
})

test('Zonder opsplitsing blijft alles zoals vroeger (enkel afspraak = 50% van alles)', () => {
  const c = berekenVesting([contract()], [], [], I).contracten[0]
  assert.equal(c.meetellend, 10074)
  assert.equal(c.factor, 0.5)
})

test('Opgesplitst gaat voor op een eigen percentage en de soort lead', () => {
  assert.equal(Math.round(toerekeningsfactor({ appointment_door_marco: false, closed_door_marco: false, toerekening_pct: 10, lead_soort: 'inbound_ngm', verdeling: bartels }) * 10000), 7085)
})

test('Per dienst een eigen percentage (bv. 25%) gaat voor op afspraak en closing', () => {
  assert.equal(dienstFactor({ afspraak: true, closing: true, pct: 25 }), 0.25)
  assert.equal(dienstFactor({ afspraak: false, closing: true, pct: null }), 0.5)
  assert.equal(dienstFactor({ afspraak: false, closing: false, pct: null }), 0)
})

test('Drie diensten: 100%, 50% en 0% gewogen op hun bedrag', () => {
  const v: DienstDeel[] = [
    { dienst: 'Website', bedrag: 3000, afspraak: true, closing: true, pct: null },
    { dienst: 'Hosting', bedrag: 1000, afspraak: true, closing: false, pct: null },
    { dienst: 'Social media', bedrag: 6000, afspraak: false, closing: false, pct: null },
  ]
  assert.equal(verdelingFactor(v), 0.35)
})

test('Kosten gaan naar verhouding af: (waarde − kosten) × het gewogen deel', () => {
  const c = berekenVesting([contract({ verdeling: bartels, uitgesloten_kosten: 1000 })], [], [], I).contracten[0]
  assert.equal(Math.round(c.meetellend * 100) / 100, Math.round(19148 * (14274 / 20148) * 100) / 100)
})

test('Gestopt met betaald bedrag: betaald × het gewogen deel', () => {
  const c = berekenVesting([contract({ verdeling: bartels, status: 'stopgezet', betaald_bij_stop: 2000 })], [], [], I).contracten[0]
  assert.equal(Math.round(c.meetellend * 100) / 100, Math.round(2000 * (14274 / 20148) * 100) / 100)
})

test('Nakijken: lege rijen vallen weg, komma als decimaal, fouten in gewone woorden', () => {
  const r = controleerVerdeling([{ dienst: ' Advertising ', bedrag: '8400,50', afspraak: true, closing: true, pct: '' }, { dienst: '', bedrag: '' }])
  assert.equal(r.fout, undefined)
  assert.deepEqual(r.verdeling, [{ dienst: 'Advertising', bedrag: 8400.5, afspraak: true, closing: true, pct: null }])
  assert.equal(controleerVerdeling([{ dienst: 'X', bedrag: 100, pct: 120 }]).fout, 'Het percentage voor X ligt tussen 0 en 100.')
  assert.equal(controleerVerdeling([{ dienst: '', bedrag: 100 }]).fout, 'Geef elke dienst een naam.')
  assert.equal(controleerVerdeling([{ dienst: 'X', bedrag: -5 }]).fout, 'Geef een bedrag voor X.')
  assert.equal(controleerVerdeling(null).verdeling, null)
  assert.equal(controleerVerdeling([]).verdeling, null)
  assert.equal(controleerVerdeling('rommel').fout, 'Ongeldige opsplitsing.')
})

test('Uit de databank: rommel telt als niet opgesplitst', () => {
  assert.equal(leesVerdeling('rommel'), null)
  assert.equal(naarContract({ id: 'x', verdeling: [{ dienst: 'A', bedrag: 'veel' }] }).verdeling, null)
  assert.deepEqual(naarContract({ id: 'x', verdeling: bartels }).verdeling, bartels)
})

test('Akkoord: zonder opsplitsing exact dezelfde tekst als vroeger (handtekeningen blijven geldig)', () => {
  const c = berekenVesting([contract()], [], [], I).contracten[0]
  const a = contractAkkoord(c, [], 'Social media & meta ads contract 2027')
  assert.equal('diensten' in a, false)
  assert.equal(inhoudTekst(a).includes('diensten'), false)
})

test('Akkoord: opgesplitst staat elke dienst in de getekende tekst, telt mee € 14.274', () => {
  const c = berekenVesting([contract({ verdeling: bartels })], [], [], I).contracten[0]
  const a = contractAkkoord(c, [], 'Social media & meta ads contract 2027')
  assert.equal(a.telt_mee, 14274)
  assert.equal(a.deel_pct, 70.85)
  assert.deepEqual(a.diensten, [
    { dienst: 'Social media management', bedrag: 11748, afspraak: true, closing: false, deel_pct: 50 },
    { dienst: 'Advertising', bedrag: 8400, afspraak: true, closing: true, deel_pct: 100 },
  ])
  assert.match(beschrijfAkkoord(a), /per dienst: Social media management €11\.748 × 50% \(afspraak\); Advertising €8\.400 × 100% \(afspraak \+ closing\)/)
  const regels = certificaatRegels({ nummer: 'X', inhoud: a, inhoud_sha256: 'x', handtekeningen: [], aandeel: null, stand: null, volledig_op: '2026-12-14T10:00:00Z' })
  assert.ok(regels.some(([l, w]) => l === 'Dienst: Advertising' && w.includes('100%')))
})

test('Wijzigingen: opsplitsen toevoegen, aanpassen en weghalen staat in gewone woorden', () => {
  const zonder = contractAkkoord(berekenVesting([contract()], [], [], I).contracten[0], [])
  const met = contractAkkoord(berekenVesting([contract({ verdeling: bartels })], [], [], I).contracten[0], [])
  assert.ok(wijzigingen(inhoudTekst(zonder), met).some((w) => w.startsWith('Opgesplitst per dienst: Social media management')))
  assert.ok(wijzigingen(inhoudTekst(zonder), met).includes('Deel van Marco 50% → 70.85%'))
  const anders = contractAkkoord(berekenVesting([contract({ verdeling: [bartels[0], { ...bartels[1], closing: false }] })], [], [], I).contracten[0], [])
  assert.ok(wijzigingen(inhoudTekst(met), anders).some((w) => w.startsWith('Opsplitsing per dienst aangepast')))
  assert.ok(wijzigingen(inhoudTekst(met), zonder).includes('Niet meer opgesplitst per dienst'))
})

console.log(`\n${n} tests geslaagd\n`)
