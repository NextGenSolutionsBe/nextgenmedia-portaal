/**
 * Tijd en rendabiliteit per project (4 dec 2026): lib/uitvoering/tijd.ts.
 * Draaien: npx tsx tests/projecten-tijd.test.ts
 */
import assert from 'node:assert/strict'
import {
  duurTekst, urenVan, maandNaam, volgendeMaand, lopendeMinuten, minutenBijStoppen, klokTekst, controleerHandUren, leesBedrag, staatOpProject,
  kostOp, rendabiliteit, projectwaardeVan, factuurStand, urenPlan, urenSleutel, urenRegelTekst, factuurDatumVoor, dagInBrussel,
  klokFijn, timerGeld, bedragNa, leesNotitie, dagStand, NOTITIE_MAX,
  type Uurkost, type UrenRij,
} from '../lib/uitvoering/tijd'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('tekst: duur, uren, maand', () => {
  assert.equal(duurTekst(45), '45 min')
  assert.equal(duurTekst(60), '1u')
  assert.equal(duurTekst(95), '1u 35')
  assert.equal(duurTekst(605), '10u 05')
  assert.equal(urenVan(90), 1.5)
  assert.equal(urenVan(20), 0.33)
  assert.equal(maandNaam('2026-11'), 'november 2026')
  assert.equal(volgendeMaand('2026-11'), '2026-12')
  assert.equal(volgendeMaand('2026-12'), '2027-01')
  // Sinds 21 dec 2026: de laatste dag van die maand (was de 1ste van de maand erna).
  assert.equal(factuurDatumVoor('2026-12'), '2026-12-31')
  assert.equal(factuurDatumVoor('2027-02'), '2027-02-28')
  assert.equal(dagInBrussel('2026-12-04T23:30:00Z'), '2026-12-05')
})

test('timer: lopen, stoppen (minstens 1 minuut, hoogstens een etmaal), klok', () => {
  const start = '2026-12-04T09:00:00.000Z'
  assert.equal(lopendeMinuten(start, Date.parse('2026-12-04T10:30:30Z')), 90)
  assert.equal(minutenBijStoppen(start, Date.parse('2026-12-04T09:00:10Z')), 1)
  assert.equal(minutenBijStoppen(start, Date.parse('2026-12-04T10:15:29Z')), 75)
  assert.equal(minutenBijStoppen(start, Date.parse('2026-12-07T09:00:00Z')), 1440)
  assert.equal(klokTekst(start, Date.parse('2026-12-04T10:05:09Z')), '1:05:09')
})

test('uren met de hand: zoals mensen typen, niet in de toekomst, hoogstens 24 uur', () => {
  const v = '2026-12-04'
  const ok = controleerHandUren({ datum: '2026-12-03', duur: '1u30', notitie: '  API gekoppeld ' }, v)
  assert.deepEqual(ok, { ok: true, datum: '2026-12-03', minuten: 90, notitie: 'API gekoppeld', factureerbaar: true })
  const kom = controleerHandUren({ datum: v, duur: '1,5', factureerbaar: false }, v)
  assert.ok(kom.ok && kom.minuten === 90 && kom.factureerbaar === false)
  assert.equal((controleerHandUren({ datum: v, duur: '45 min' }, v) as { minuten: number }).minuten, 45)
  assert.equal(controleerHandUren({ datum: '2026-12-05', duur: '1u' }, v).ok, false)
  assert.equal(controleerHandUren({ datum: v, duur: 'veel' }, v).ok, false)
  assert.equal(controleerHandUren({ datum: v, duur: '25u' }, v).ok, false)
  assert.equal(controleerHandUren({ duur: '1u' }, v).ok, false)
})

test('bedragen lezen: komma, punt als duizendtal, euroteken; leeg = null, fout = undefined', () => {
  assert.equal(leesBedrag('85'), 85)
  assert.equal(leesBedrag('85,50'), 85.5)
  assert.equal(leesBedrag('€ 1.250'), 1250)
  assert.equal(leesBedrag('1.250,75'), 1250.75)
  assert.equal(leesBedrag(42.123), 42.12)
  assert.equal(leesBedrag(''), null)
  assert.equal(leesBedrag(null), null)
  assert.equal(leesBedrag('-5'), undefined)
  assert.equal(leesBedrag('abc'), undefined)
})

test('wie staat op het project: volledige naam of voornaam', () => {
  assert.ok(staatOpProject(['Marco', 'Jonathan De Prest'], 'Marco Castermans'))
  assert.ok(staatOpProject(['Marco', 'Jonathan De Prest'], 'Jonathan De Prest'))
  assert.ok(staatOpProject(['Jonathan De Prest'], 'Jonathan'))
  assert.ok(!staatOpProject(['Jonathan De Prest'], 'Jonathan Peeters'))
  assert.ok(!staatOpProject(['Marco'], 'Bram Reinquin'))
  assert.ok(!staatOpProject([], 'Marco'))
  assert.ok(!staatOpProject(['Marco'], ''))
})

test('kost per uur op een dag: de laatste die begon, anders de eerste', () => {
  const k: Uurkost[] = [
    { personeel_id: 'j', kost_per_uur: 18, vanaf: null },
    { personeel_id: 'j', kost_per_uur: 22, vanaf: '2027-01-01' },
  ]
  assert.equal(kostOp(k, '2026-12-04'), 18)
  assert.equal(kostOp(k, '2027-01-01'), 22)
  assert.equal(kostOp(k, '2027-03-15'), 22)
  // Werk van vóór de eerste ingestelde kost telt tegen die eerste kost.
  assert.equal(kostOp([{ personeel_id: 'j', kost_per_uur: 20, vanaf: '2026-12-01' }], '2026-11-20'), 20)
  assert.equal(kostOp([], '2026-12-04'), null)
})

const kosten = new Map<string, Uurkost[]>([['jonathan', [{ personeel_id: 'jonathan', kost_per_uur: 20, vanaf: null }]], ['marco', [{ personeel_id: 'marco', kost_per_uur: 0, vanaf: null }]]])
const uren: UrenRij[] = [
  { personeel_id: 'jonathan', wie_naam: 'Jonathan De Prest', datum: '2026-12-01', minuten: 600, factureerbaar: true },
  { personeel_id: 'jonathan', wie_naam: 'Jonathan De Prest', datum: '2026-12-02', minuten: 300, factureerbaar: true },
  { personeel_id: 'marco', wie_naam: 'Marco', datum: '2026-12-02', minuten: 120, factureerbaar: false },
  { personeel_id: 'jonathan', wie_naam: 'Jonathan De Prest', datum: '2026-12-04', minuten: null, factureerbaar: true }, // loopt nog
]

test('vaste projectwaarde: kost uit de uren, winst, marge, facturen en break-even', () => {
  const r = rendabiliteit({ soort: 'vast', projectwaarde: 1529, uurtarief: null, uren, kosten, extraKosten: 29, facturen: [{ bedrag: 764.5, stand: 'gefactureerd' }, { bedrag: 400, stand: 'te_factureren' }] })
  assert.equal(r.minuten, 1020)
  assert.equal(r.kostUren, 300) // 15 u × € 20, Marco € 0
  assert.equal(r.kosten, 329)
  assert.equal(r.opbrengst, 1529)
  assert.equal(r.winst, 1200)
  assert.equal(r.margePct, 78.5)
  assert.equal(r.gefactureerd, 764.5)
  assert.equal(r.teFactureren, 400)
  assert.equal(r.nogNietGepland, 364.5)
  assert.equal(r.oordeel, 'rendabel')
  assert.equal(r.waarom, null)
  assert.equal(r.effectiefUurtarief, 89.94) // 1529 / 17 u
  assert.equal(r.kostPerUur, 17.65) // 300 / 17 u
  assert.equal(r.urenTotBreakEven, 67.9)
  assert.deepEqual(r.perPersoon.map((p) => [p.naam, p.minuten, p.kost]), [['Jonathan De Prest', 900, 300], ['Marco', 120, 0]])
})

test('niet rendabel als de kosten hoger zijn dan de waarde', () => {
  const r = rendabiliteit({ soort: 'vast', projectwaarde: 250, uurtarief: null, uren, kosten, facturen: [] })
  assert.equal(r.winst, -50)
  assert.equal(r.oordeel, 'niet_rendabel')
  assert.equal(r.urenTotBreakEven, 0)
})

test('onbekend zonder projectwaarde of zonder kost per uur, en zegt waarom', () => {
  const zonderWaarde = rendabiliteit({ soort: 'vast', projectwaarde: null, uurtarief: null, uren, kosten, facturen: [] })
  assert.equal(zonderWaarde.oordeel, 'onbekend')
  assert.equal(zonderWaarde.winst, null)
  assert.match(zonderWaarde.waarom ?? '', /projectwaarde/)
  const zonderKost = rendabiliteit({ soort: 'vast', projectwaarde: 5000, uurtarief: null, uren, kosten: new Map(), facturen: [] })
  assert.equal(zonderKost.oordeel, 'onbekend')
  assert.deepEqual(zonderKost.zonderKost.sort(), ['Jonathan De Prest', 'Marco'])
  assert.match(zonderKost.waarom ?? '', /kost per uur van/)
  assert.equal(zonderKost.minutenZonderKost, 1020)
})

test('per uur: opbrengst = factureerbare uren × uurtarief, niet-factureerbare uren kosten wel', () => {
  const r = rendabiliteit({ soort: 'uren', projectwaarde: 99999, uurtarief: 85, uren, kosten, facturen: [] })
  assert.equal(r.factureerbareMinuten, 900)
  assert.equal(r.opbrengst, 1275) // 15 u × € 85
  assert.equal(r.winst, 975)
  assert.equal(r.nogNietGepland, null)
  assert.equal(r.urenTotBreakEven, null)
  const zonderTarief = rendabiliteit({ soort: 'uren', projectwaarde: null, uurtarief: null, uren, kosten, facturen: [] })
  assert.match(zonderTarief.waarom ?? '', /uurtarief/)
})

test('projectwaarde: eerst de kaart, dan het contract, dan de Pipeline', () => {
  assert.deepEqual(projectwaardeVan({ projectwaarde: 2000 }, 1529, 1945), { waarde: 2000, bron: 'kaart' })
  assert.deepEqual(projectwaardeVan({ projectwaarde: null }, '1529', 1945), { waarde: 1529, bron: 'contract' })
  assert.deepEqual(projectwaardeVan({}, null, '1945.00'), { waarde: 1945, bron: 'pipeline' })
  assert.deepEqual(projectwaardeVan({}, 0, null), { waarde: null, bron: null })
})

test('factuurstand: enkel Te factureren of Gefactureerd; geannuleerd telt niet', () => {
  assert.equal(factuurStand('te_versturen'), 'te_factureren')
  assert.equal(factuurStand('verstuurd'), 'gefactureerd')
  assert.equal(factuurStand('betaald'), 'gefactureerd')
  assert.equal(factuurStand('geannuleerd'), null)
  assert.equal(factuurStand(null), null)
})

test('maanditems: uren per maand, één item per maand, bedrag = uren × tarief', () => {
  const p = urenPlan({
    uurtarief: 85, huidigeMaand: '2026-12', facturen: [],
    uren: [
      { id: 'a', datum: '2026-11-28', minuten: 90, factuur_id: null },
      { id: 'b', datum: '2026-12-01', minuten: 120, factuur_id: null },
      { id: 'c', datum: '2026-12-03', minuten: 20, factuur_id: null },
    ],
  })
  assert.deepEqual(p.items.map((i) => [i.maand, i.minuten, i.bedrag, i.urenIds]), [['2026-11', 90, 127.5, ['a']], ['2026-12', 140, 198.05, ['b', 'c']]])
  assert.deepEqual(p.items[1].regels, [{ bronMaand: '2026-12', minuten: 140, uren: 2.33, bedrag: 198.05 }])
  assert.deepEqual(p.zonderItem, [])
  assert.equal(urenSleutel('k1', '2026-12'), 'uren:k1:2026-12')
})

test('maanditems: verstuurd item blijft staan, nagekomen uren gaan naar het eerste open item', () => {
  const p = urenPlan({
    uurtarief: 100, huidigeMaand: '2026-12',
    facturen: [{ id: 'f-nov', maand: '2026-11', open: false }, { id: 'f-dec', maand: '2026-12', open: true }],
    uren: [
      { id: 'a', datum: '2026-11-10', minuten: 60, factuur_id: 'f-nov' }, // al gefactureerd: blijft
      { id: 'b', datum: '2026-11-29', minuten: 30, factuur_id: null },   // nagekomen
      { id: 'c', datum: '2026-12-02', minuten: 60, factuur_id: 'f-dec' },
    ],
  })
  assert.deepEqual(p.items.map((i) => i.maand), ['2026-12'])
  assert.deepEqual(p.items[0].regels.map((r) => [r.bronMaand, r.minuten, r.bedrag]), [['2026-11', 30, 50], ['2026-12', 60, 100]])
  assert.equal(p.items[0].bedrag, 150)
  assert.deepEqual(p.items[0].urenIds.sort(), ['b', 'c'])
  const t = urenRegelTekst('Democo', '2026-12', '2026-11')
  assert.equal(t.artikel, 'Nagekomen uren november 2026')
  assert.match(t.omschrijving, /^Democo: gewerkte uren in november 2026 \(na de vorige factuur\)$/)
  assert.equal(urenRegelTekst('Democo', '2026-12', '2026-12').artikel, 'Uren december 2026')
})

test('maanditems: een open item zonder uren meer krijgt bedrag 0 (nooit weg); alles dicht = zonder item', () => {
  const leeg = urenPlan({ uurtarief: 100, huidigeMaand: '2026-12', facturen: [{ id: 'f', maand: '2026-12', open: true }], uren: [] })
  assert.deepEqual(leeg.items.map((i) => [i.maand, i.bedrag, i.regels.length]), [['2026-12', 0, 0]])
  const dicht = urenPlan({
    uurtarief: 100, huidigeMaand: '2026-12',
    facturen: ['2026-12', '2027-01', '2027-02', '2027-03'].map((m) => ({ id: m, maand: m, open: false })),
    uren: [{ id: 'x', datum: '2026-12-01', minuten: 60, factuur_id: null }],
  })
  assert.deepEqual(dicht.zonderItem, ['x'])
  assert.deepEqual(dicht.items, [])
})

test('losse timer: klok met honderdsten en het bedrag dat oploopt', () => {
  assert.equal(klokFijn(0), '0:00:00,00')
  assert.equal(klokFijn(3_723_456), '1:02:03,45')
  assert.equal(klokFijn(-5), '0:00:00,00')
  // Per uur met een uurtarief: opbrengst aan dat tarief, de kost erbij als die gekend is.
  assert.deepEqual(timerGeld({ facturatie_soort: 'uren', uurtarief: 95 }, 42.5), { soort: 'opbrengst', per_uur: 95, ook_kost: 42.5 })
  // Vaste prijs: de kost van wie werkt (tarief in Personeel).
  assert.deepEqual(timerGeld({ facturatie_soort: 'vast', uurtarief: 95 }, 42.5), { soort: 'kost', per_uur: 42.5, ook_kost: null })
  // Per uur zonder tarief: terug naar de kost; niets gekend = geen bedrag.
  assert.deepEqual(timerGeld({ facturatie_soort: 'uren', uurtarief: null }, 40), { soort: 'kost', per_uur: 40, ook_kost: null })
  assert.equal(timerGeld({ facturatie_soort: 'vast', uurtarief: null }, null), null)
  assert.equal(timerGeld({ facturatie_soort: 'vast', uurtarief: null }, 0), null)
  // Een uur aan € 90 = € 90; een milliseconde = € 0,000025.
  assert.equal(bedragNa(90, 3_600_000), 90)
  assert.ok(Math.abs(bedragNa(90, 1) - 0.000025) < 1e-12)
  assert.equal(bedragNa(90, -10), 0)
})

test('dag afsluiten: wat je deed per regel en de stand van je dag', () => {
  assert.equal(leesNotitie('  offerteflow gebouwd  '), 'offerteflow gebouwd')
  assert.equal(leesNotitie('   '), null)
  assert.equal(leesNotitie(42), null)
  assert.equal(leesNotitie('x'.repeat(NOTITIE_MAX + 50))?.length, NOTITIE_MAX)
  // Met de hand ook: de notitie wordt op dezelfde manier gelezen.
  const h = controleerHandUren({ datum: '2026-12-04', duur: '1u30', notitie: '  testen bij de klant ' }, '2026-12-04')
  assert.ok(h.ok && h.notitie === 'testen bij de klant')
  // Een lopende timer telt mee tot nu; lege of witte notities tellen niet als beschreven.
  const nu = Date.parse('2026-12-04T15:00:00Z')
  const stand = dagStand([
    { minuten: 90, notitie: 'flow gebouwd', start_op: '2026-12-04T08:00:00Z', lopend: false },
    { minuten: 30, notitie: '  ', start_op: null, lopend: false },
    { minuten: null, notitie: null, start_op: '2026-12-04T14:15:00Z', lopend: true },
  ], nu)
  assert.deepEqual(stand, { minuten: 90 + 30 + 45, regels: 3, beschreven: 1 })
  assert.deepEqual(dagStand([]), { minuten: 0, regels: 0, beschreven: 0 })
})

console.log(`\n${n} tests geslaagd`)
