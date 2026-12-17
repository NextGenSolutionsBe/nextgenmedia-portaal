// Uitgaven vennoten: het rekeningoverzicht (stortingen, uitgaven, lopend saldo).
// Het saldo na de laatste regel moet exact het tegoed van standPerVennoot zijn.
// Uitvoeren: npx tsx tests/vennoot-rekening.test.ts
import assert from 'node:assert/strict'
import {
  VENNOTEN, budgetVan, eindeVanMaand, extraTekst, periodeOpties, periodeVan, rekeningIn, rekeningOverzicht, standPerVennoot, terugkerendeUitgaven, vastInMaand, volgendeStorting, wachtendExtra,
  type Budget, type BudgetExtra, type ExtraAkkoord, type Terugkerend, type Uitgave, type Vennoot,
} from '../lib/vennoot-uitgaven'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nUitgaven vennoten: rekeningoverzicht\n')

const u = (vennoot: Vennoot, datum: string, bedrag: number, extra: Partial<Uitgave> = {}): Uitgave => ({
  id: `${vennoot}-${datum}-${bedrag}`, vennoot, datum, omschrijving: 'Broodje', doel: null, bedrag, bewijs_pad: null, bewijs_naam: null,
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null, ...extra,
})
const ex = (extra: Partial<BudgetExtra> = {}): BudgetExtra => ({
  id: 'e1', vennoten: ['marco'], maand: '2026-11', bedrag: 200, reden: 'Klantbezoeken in Antwerpen deze maand',
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null, ...extra,
})
const alleDrie = (e: BudgetExtra): ExtraAkkoord[] => VENNOTEN.map((v) => ({ extra_id: e.id, vennoot: v, naam: v, akkoord_op: '2026-11-20T10:00:00Z', inhoud_tekst: extraTekst(e) }))
const tk = (extra: Partial<Terugkerend> = {}): Terugkerend => ({
  id: 't1', vennoot: 'marco', omschrijving: 'Lease fiets', doel: 'Woon-werk', bedrag: 89, frequentie: 'maand',
  start_datum: '2026-09-15', eind_datum: null, bewijs_pad: null, bewijs_naam: null,
  gearchiveerd_op: null, gearchiveerd_door: null, archief_reden: null, created_at: null, created_by: null, ...extra,
})

/** Het saldo na de laatste regel = het tegoed, per vennoot en samen. */
function klopt(uitgaven: Uitgave[], budget: Budget, huidigeMaand: string, extras: BudgetExtra[] = [], ak: ExtraAkkoord[] = []) {
  const stand = standPerVennoot(uitgaven, budget, periodeVan('maand', huidigeMaand), huidigeMaand, extras, ak)
  for (const s of stand) {
    const r = rekeningOverzicht({ uitgaven, budget, huidigeMaand, extras, extraAkkoorden: ak }, s.vennoot)
    assert.equal(r[0]?.saldo ?? 0, s.tegoed, `saldo ${s.vennoot}`)
    // Het lopende saldo: elke regel = de vorige plus het bedrag.
    for (let i = 0; i < r.length; i++) assert.equal(Math.round(((r[i + 1]?.saldo ?? 0) + r[i].bedrag) * 100), Math.round(r[i].saldo * 100), `lopend saldo ${s.vennoot} regel ${i}`)
    // Bijgekomen en uitgegeven over alles = budgetTotaal en besteedTotaal.
    const alles = rekeningIn(r, null)
    assert.equal(alles.bij, s.budgetTotaal, `bijgekomen ${s.vennoot}`)
    assert.equal(alles.af, s.besteedTotaal, `uitgegeven ${s.vennoot}`)
    assert.equal(alles.einde, s.tegoed)
  }
  const samen = rekeningOverzicht({ uitgaven, budget, huidigeMaand, extras, extraAkkoorden: ak }, null)
  assert.equal(Math.round((samen[0]?.saldo ?? 0) * 100), Math.round(stand.reduce((t, s) => t + s.tegoed, 0) * 100), 'samen')
  return stand
}

test('Saldo = tegoed: budget sinds de start, uitgaven eraf, gearchiveerd telt niet', () => {
  const lijst = [
    u('bram', '2026-09-05', 600),
    u('marco', '2026-10-12', 12.5),
    u('marco', '2026-11-03', 40),
    u('chiara', '2026-11-04', 80, { gearchiveerd_op: '2026-11-05T10:00:00Z', archief_reden: 'Verworpen uitgave' }),
  ]
  const s = klopt(lijst, { maandbudget: 250, start_maand: '2026-09' }, '2026-11')
  assert.equal(s.find((x) => x.vennoot === 'marco')!.tegoed, 697.5)
  const chiara = rekeningOverzicht({ uitgaven: lijst, budget: { maandbudget: 250, start_maand: '2026-09' }, huidigeMaand: '2026-11' }, 'chiara')
  assert.ok(chiara.every((r) => r.soort === 'budget'), 'de gearchiveerde uitgave staat er niet in')
})

test('Regels: nieuwste eerst, storting op de 1e vóór een uitgave dezelfde dag, met een duidelijke titel', () => {
  const lijst = [u('bram', '2026-11-01', 30, { omschrijving: 'Broodje klantbezoek', doel: 'Lunch bij Era Nobis' }), u('bram', '2026-10-20', 20)]
  const r = rekeningOverzicht({ uitgaven: lijst, budget: { maandbudget: 250, start_maand: '2026-10' }, huidigeMaand: '2026-11' }, 'bram')
  assert.deepEqual(r.map((x) => `${x.datum}|${x.soort}|${x.titel}|${x.bedrag}|${x.saldo}`), [
    '2026-11-01|uitgave|Broodje klantbezoek|-30|450',
    '2026-11-01|budget|Maandbudget november 2026|250|480',
    '2026-10-20|uitgave|Broodje|-20|230',
    '2026-10-01|budget|Maandbudget oktober 2026|250|250',
  ])
  assert.equal(r[0].uitleg, 'Lunch bij Era Nobis')
  assert.equal(r[0].uitgave?.id, lijst[0].id, 'een uitgave opent het bestaande venster')
})

test('Extra budget: enkel goedgekeurd, op de 1e van zijn maand, niet vóór die maand', () => {
  const nov = ex({ id: 'nov', vennoten: ['marco', 'bram'], maand: '2026-11', bedrag: 200 })
  const wacht = ex({ id: 'wacht', vennoten: ['marco'], maand: '2026-11', bedrag: 999 })
  const jan = ex({ id: 'jan', vennoten: ['marco'], maand: '2027-01', bedrag: 150 })
  const weg = ex({ id: 'weg', vennoten: ['marco'], maand: '2026-10', bedrag: 50, gearchiveerd_op: '2026-11-02T00:00:00Z' })
  const extras = [nov, wacht, jan, weg]
  const ak = [...alleDrie(nov), ...alleDrie(jan), ...alleDrie(weg), ...alleDrie(wacht).slice(0, 2)]
  const budget = { maandbudget: 250, start_maand: '2026-10' }
  klopt([u('marco', '2026-11-10', 100)], budget, '2026-11', extras, ak)
  const r = rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-11', extras, extraAkkoorden: ak }, 'marco')
  assert.deepEqual(r.filter((x) => x.soort === 'extra').map((x) => `${x.datum}|${x.bedrag}|${x.uitleg}`), ['2026-11-01|200|Klantbezoeken in Antwerpen deze maand'])
  assert.equal(r[0].saldo, 700)
  // Samen: het extra budget voor twee telt twee keer.
  const samen = rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-11', extras, extraAkkoorden: ak }, null)
  assert.equal(samen.find((x) => x.soort === 'extra')!.bedrag, 400)
  assert.equal(samen.find((x) => x.sleutel === 'budget:2026-11')!.bedrag, 750)
  assert.equal(rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-11', extras, extraAkkoorden: ak }, 'chiara').some((x) => x.soort === 'extra'), false)
})

test('Een verdeeld bonnetje: elke vennoot enkel zijn deel, wie niet meebetaalt ziet het niet', () => {
  const gedeeld = u('bram', '2026-11-20', 10, { id: 'g1', verdeling: { marco: 3.34, bram: 3.33, chiara: 3.33 } })
  const tweeën = u('bram', '2026-11-21', 50, { id: 'g2', verdeling: { bram: 30, chiara: 20 } })
  const budget = { maandbudget: 250, start_maand: '2026-11' }
  klopt([gedeeld, tweeën], budget, '2026-11')
  const chiara = rekeningOverzicht({ uitgaven: [gedeeld, tweeën], budget, huidigeMaand: '2026-11' }, 'chiara')
  assert.deepEqual(chiara.filter((x) => x.soort === 'uitgave').map((x) => `${x.uitgave!.id}|${x.bedrag}|${x.vennoten.join(',')}`), ['g2|-20|bram,chiara', 'g1|-3.33|marco,bram,chiara'])
  assert.equal(rekeningOverzicht({ uitgaven: [tweeën], budget, huidigeMaand: '2026-11' }, 'marco').some((x) => x.soort === 'uitgave'), false)
  assert.equal(rekeningOverzicht({ uitgaven: [gedeeld], budget, huidigeMaand: '2026-11' }, null).find((x) => x.soort === 'uitgave')!.bedrag, -10, 'samen: het hele bonnetje')
})

test('Terugkerend: elke betaling tot vandaag is een regel; geschrapt en toekomstig niet', () => {
  const lijst = terugkerendeUitgaven([tk(), tk({ id: 't2', gearchiveerd_op: '2026-11-01T00:00:00Z' }), tk({ id: 't3', start_datum: '2026-12-20' })], '2026-12-02')
  const budget = { maandbudget: 250, start_maand: '2026-09' }
  klopt(lijst, budget, '2026-12')
  const r = rekeningOverzicht({ uitgaven: lijst, budget, huidigeMaand: '2026-12' }, 'marco').filter((x) => x.soort === 'uitgave')
  assert.deepEqual(r.map((x) => `${x.datum}|${x.titel}|${x.bedrag}|${x.uitgave!.frequentie}`), [
    '2026-11-15|Lease fiets|-89|maand', '2026-10-15|Lease fiets|-89|maand', '2026-09-15|Lease fiets|-89|maand',
  ])
})

test('Start van het budget: uitgaven vóór de start tellen, een start in de toekomst geeft nog niets', () => {
  klopt([u('bram', '2026-08-15', 100)], { maandbudget: 250, start_maand: '2026-10' }, '2026-11')
  const later = { maandbudget: 300, start_maand: '2027-02' }
  klopt([u('bram', '2026-11-15', 100)], later, '2026-11')
  const r = rekeningOverzicht({ uitgaven: [u('bram', '2026-11-15', 100)], budget: later, huidigeMaand: '2026-11' }, 'bram')
  assert.deepEqual(r.map((x) => x.soort), ['uitgave'])
  assert.equal(r[0].saldo, -100)
  // Zonder regels: € 250 vanaf de eerste uitgave, zoals de pagina het rekent.
  const lijst = [u('chiara', '2026-09-03', 45.5)]
  klopt(lijst, budgetVan(null, lijst, '2026-11'), '2026-11')
  // Maandbudget met centen en een budget van € 0.
  klopt([u('bram', '2026-10-03', 10.01)], { maandbudget: 33.33, start_maand: '2026-01' }, '2026-11')
  const nul = rekeningOverzicht({ uitgaven: [], budget: { maandbudget: 0, start_maand: '2026-01' }, huidigeMaand: '2026-11' }, 'bram')
  assert.deepEqual(nul, [], 'geen regels van € 0')
})

test('Regels met een ander budget: elke maand het budget van de geldende versie, net als het tegoed', () => {
  // De app rekent het tegoed met het budget van de laatste versie van de regels voor alle maanden sinds de start.
  const v2 = budgetVan({ maandbudget: 300, start_maand: '2026-09' }, [], '2026-11')
  const s = klopt([u('marco', '2026-10-01', 50)], v2, '2026-11')
  assert.equal(s.find((x) => x.vennoot === 'marco')!.tegoed, 850)
  const r = rekeningOverzicht({ uitgaven: [], budget: v2, huidigeMaand: '2026-11' }, 'marco')
  assert.deepEqual(r.map((x) => x.bedrag), [300, 300, 300])
})

test('Periode: stand begin, bijgekomen, uitgegeven en stand einde; de maanden sluiten op elkaar aan', () => {
  const budget = { maandbudget: 250, start_maand: '2026-09' }
  const nov = ex({ id: 'nov', vennoten: ['bram'], maand: '2026-11', bedrag: 200 })
  const lijst = [u('bram', '2026-09-05', 600), u('bram', '2026-10-12', 12.5), u('bram', '2026-11-03', 40), u('bram', '2026-11-28', 45)]
  const r = rekeningOverzicht({ uitgaven: lijst, budget, huidigeMaand: '2026-11', extras: [nov], extraAkkoorden: alleDrie(nov) }, 'bram')
  const p = rekeningIn(r, periodeVan('maand', '2026-11'))
  assert.deepEqual({ begin: p.begin, bij: p.bij, af: p.af, einde: p.einde, n: p.regels.length }, { begin: -112.5, bij: 450, af: 85, einde: 252.5, n: 4 })
  assert.equal(p.einde, r[0].saldo, 'de lopende maand eindigt op het saldo van nu')
  const okt = rekeningIn(r, periodeVan('maand', '2026-10'))
  assert.equal(okt.einde, p.begin, 'einde oktober = begin november')
  const sep = rekeningIn(r, periodeVan('maand', '2026-09'))
  assert.deepEqual({ begin: sep.begin, einde: sep.einde }, { begin: 0, einde: -350 })
  assert.equal(sep.einde, okt.begin)
  const q = rekeningIn(r, periodeVan('kwartaal', '2026-11'))
  assert.deepEqual({ begin: q.begin, bij: q.bij, af: q.af, einde: q.einde }, { begin: -350, bij: 700, af: 97.5, einde: 252.5 })
  const leeg = rekeningIn(r, periodeVan('maand', '2026-06'))
  assert.deepEqual({ begin: leeg.begin, einde: leeg.einde, n: leeg.regels.length }, { begin: 0, einde: 0, n: 0 })
})

test('Volgende storting: de volgende 1e, met goedgekeurd extra budget van die maand en wat later komt', () => {
  const budget = { maandbudget: 250, start_maand: '2026-09' }
  const jan = ex({ id: 'jan', vennoten: ['bram', 'chiara'], maand: '2027-01', bedrag: 200 })
  const mrt = ex({ id: 'mrt', vennoten: ['bram'], maand: '2027-03', bedrag: 100, reden: 'Opleiding in maart, afgesproken in het weekoverleg' })
  const wacht = ex({ id: 'wacht', vennoten: ['bram'], maand: '2027-01', bedrag: 500 })
  const ak = [...alleDrie(jan), ...alleDrie(mrt)]
  const b = volgendeStorting(budget, '2026-12', [jan, mrt, wacht], ak, 'bram')
  assert.deepEqual(b, { maand: '2027-01', datum: '2027-01-01', budget: 250, extra: 200, later: [{ maand: '2027-03', bedrag: 100, reden: 'Opleiding in maart, afgesproken in het weekoverleg' }] })
  assert.deepEqual(volgendeStorting(budget, '2026-12', [jan, mrt], ak, 'marco'), { maand: '2027-01', datum: '2027-01-01', budget: 250, extra: 0, later: [] })
  const samen = volgendeStorting(budget, '2026-12', [jan, mrt], ak, null)
  assert.equal(samen.budget, 750); assert.equal(samen.extra, 400); assert.equal(samen.later[0].bedrag, 100)
  // Start van het budget later dan volgende maand: de eerste storting is op de start.
  assert.equal(volgendeStorting({ maandbudget: 300, start_maand: '2027-04' }, '2026-12', [], [], 'bram').datum, '2027-04-01')
})

test('Willekeurige gegevens: het saldo is altijd het tegoed en elke maand sluit aan', () => {
  let zaad = 42
  const kans = () => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return zaad / 2147483648 }
  const kies = <T,>(l: readonly T[]) => l[Math.floor(kans() * l.length)]
  for (let ronde = 0; ronde < 60; ronde++) {
    const huidigeMaand = kies(['2026-11', '2026-12', '2027-03'])
    const budget: Budget = { maandbudget: kies([0, 250, 199.99, 300]), start_maand: kies(['2026-01', '2026-06', '2026-11', '2027-02']) }
    const uitgaven: Uitgave[] = []
    for (let i = 0; i < 25; i++) {
      const maand = `2026-${String(1 + Math.floor(kans() * 11)).padStart(2, '0')}`
      const datum = `${maand}-${String(1 + Math.floor(kans() * 28)).padStart(2, '0')}`
      const bedrag = Math.round(kans() * 40000) / 100 + 0.01
      const v = kies(VENNOTEN)
      const soort = kans()
      const verdeling = soort < 0.2 ? { [v]: Math.round(bedrag * 30) / 100, [v === 'bram' ? 'chiara' : 'bram']: Math.round((bedrag - Math.round(bedrag * 30) / 100) * 100) / 100 } : soort < 0.3 ? { marco: 1.11, bram: 2.22, chiara: 3.33 } : null
      uitgaven.push(u(v, datum, verdeling && soort >= 0.2 ? 6.66 : bedrag, { id: `r${ronde}-${i}`, verdeling: verdeling as Uitgave['verdeling'], gearchiveerd_op: kans() < 0.1 ? 'x' : null, created_at: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z` }))
    }
    const terug = terugkerendeUitgaven([tk({ id: `t${ronde}`, vennoot: kies(VENNOTEN), frequentie: kies(['maand', 'kwartaal', 'jaar'] as const), bedrag: 49.95, gearchiveerd_op: kans() < 0.2 ? 'x' : null })], `${huidigeMaand}-02`)
    const extras: BudgetExtra[] = []
    const ak: ExtraAkkoord[] = []
    for (let i = 0; i < 4; i++) {
      const e = ex({ id: `e${ronde}-${i}`, vennoten: VENNOTEN.filter(() => kans() < 0.6), maand: kies(['2026-03', '2026-10', '2026-12', '2027-05']), bedrag: kies([100, 150.5, 200]), gearchiveerd_op: kans() < 0.15 ? 'x' : null })
      if (!e.vennoten.length) continue
      extras.push(e)
      ak.push(...alleDrie(e).filter(() => kans() < 0.85))
    }
    const alle = [...uitgaven, ...terug]
    klopt(alle, budget, huidigeMaand, extras, ak)
    for (const wie of [...VENNOTEN, null]) {
      const r = rekeningOverzicht({ uitgaven: alle, budget, huidigeMaand, extras, extraAkkoorden: ak }, wie)
      const maanden = periodeOpties('maand', '2025-12', huidigeMaand).reverse()
      let vorige = 0
      for (const p of maanden) {
        const s = rekeningIn(r, p)
        assert.equal(s.begin, vorige, `begin ${p.ref}`)
        assert.equal(Math.round((s.begin + s.bij - s.af) * 100), Math.round(s.einde * 100))
        vorige = s.einde
      }
      assert.equal(vorige, r[0]?.saldo ?? 0, 'de laatste maand eindigt op het saldo van nu')
    }
  }
})

test('vooruitblik: latere maanden in de keuze, budget en extra budget van later tellen enkel als je ernaar vraagt', () => {
  const budget: Budget = { maandbudget: 250, start_maand: '2026-11' }
  const huidigeMaand = '2026-12'
  // Latere maanden staan bovenaan, de huidige blijft, het verleden ook.
  const opties = periodeOpties('maand', '2026-11', huidigeMaand, '2027-02').map((p) => p.ref)
  assert.deepEqual(opties, ['2027-02', '2027-01', '2026-12', '2026-11'])
  assert.deepEqual(periodeOpties('kwartaal', '2026-11', huidigeMaand, '2027-02').map((p) => p.ref), ['2027-01', '2026-10'])
  // Zonder laatsteMaand: zoals vroeger.
  assert.deepEqual(periodeOpties('maand', '2026-11', huidigeMaand).map((p) => p.ref), ['2026-12', '2026-11'])
  const e = ex({ maand: '2027-02', vennoten: ['bram'] })
  const ak = alleDrie(e)
  const uit = [u('bram', '2026-11-10', 100)]
  // Het tegoed van vandaag verandert niet door extra budget van later.
  const nu = rekeningOverzicht({ uitgaven: uit, budget, huidigeMaand, extras: [e], extraAkkoorden: ak }, 'bram')
  assert.equal(nu[0].saldo, 400)
  // Vooruitblik tot februari: 2 x 250 erbij en het extra budget.
  const vooruit = rekeningOverzicht({ uitgaven: [...uit, ...terugkerendeUitgaven([tk({ vennoot: 'bram', start_datum: '2027-01-15' })], '2027-02-28')], budget, huidigeMaand, extras: [e], extraAkkoorden: ak, totMaand: '2027-02' }, 'bram')
  const feb = rekeningIn(vooruit, periodeVan('maand', '2027-02'))
  assert.equal(feb.begin, 400 + 250 - 89)
  assert.equal(feb.bij, 250 + 200)
  assert.equal(feb.af, 89)
  assert.equal(feb.einde, 561 + 450 - 89)
})

test('Extra budget dat op akkoord wacht: staat in zijn maand, telt niet mee in bijgekomen of de stand', () => {
  const budget = { maandbudget: 250, start_maand: '2026-11' }
  const dec = ex({ id: 'dec', vennoten: ['bram'], maand: '2026-12', bedrag: 215.62 })
  const jan = ex({ id: 'jan', vennoten: ['bram'], maand: '2027-01', bedrag: 350.9 })
  const ok = ex({ id: 'ok', vennoten: ['bram'], maand: '2026-12', bedrag: 100 })
  const ak = alleDrie(ok)
  const zonder = rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [dec, jan, ok], extraAkkoorden: ak }, 'bram')
  const met = rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [dec, jan, ok], extraAkkoorden: ak, metWachtend: true }, 'bram')
  // Het saldo verandert niet door wat wacht.
  assert.equal(zonder[0].saldo, 600); assert.equal(met[0].saldo, 600)
  assert.equal(met.filter((r) => r.wacht).length, 1, 'januari valt nog buiten deze maand')
  const d = rekeningIn(met, periodeVan('maand', '2026-12'))
  assert.deepEqual({ bij: d.bij, wacht: d.wacht, einde: d.einde }, { bij: 350, wacht: 215.62, einde: 600 })
  // Vooruit naar januari: het wachtende extra budget van januari staat er, telt niet.
  const vooruit = rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [dec, jan, ok], extraAkkoorden: ak, metWachtend: true, totMaand: '2027-01' }, 'bram')
  const j = rekeningIn(vooruit, periodeVan('maand', '2027-01'))
  assert.deepEqual({ begin: j.begin, bij: j.bij, wacht: j.wacht, einde: j.einde }, { begin: 600, bij: 250, wacht: 350.9, einde: 850 })
  // Februari: niets van december of januari.
  const feb = rekeningIn(rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [dec, jan, ok], extraAkkoorden: ak, metWachtend: true, totMaand: '2027-02' }, 'bram'), periodeVan('maand', '2027-02'))
  assert.equal(feb.wacht, 0); assert.equal(feb.regels.length, 1)
  // Marco staat op geen enkel extra budget.
  assert.equal(rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [dec, jan], extraAkkoorden: [], metWachtend: true }, 'marco').some((r) => r.wacht), false)
  // Geschrapt telt nooit, ook niet als wachtend.
  assert.equal(rekeningOverzicht({ uitgaven: [], budget, huidigeMaand: '2026-12', extras: [{ ...dec, gearchiveerd_op: 'x' }], extraAkkoorden: [], metWachtend: true }, 'bram').some((r) => r.soort === 'extra'), false)
  assert.equal(wachtendExtra([dec, jan, ok], ak, 'bram', '2026-12'), 215.62)
  assert.equal(wachtendExtra([dec, jan, ok], ak, 'bram', '2027-01'), 566.52)
  assert.equal(wachtendExtra([dec, jan, ok], ak, 'chiara', '2027-01'), 0)
})

test('Terugkerend: wat er in een maand vast afgaat, en de laatste dag van een maand', () => {
  assert.equal(eindeVanMaand('2026-12'), '2026-12-31')
  assert.equal(eindeVanMaand('2027-02'), '2027-02-28')
  assert.equal(eindeVanMaand('2028-02'), '2028-02-29')
  const lease = tk({ vennoot: 'bram', omschrijving: 'Lease fiets', bedrag: 89, start_datum: '2026-09-15' })
  const jaar = tk({ id: 't2', vennoot: 'bram', omschrijving: 'Verzekering', bedrag: 120, frequentie: 'jaar', start_datum: '2026-03-01' })
  const gestopt = tk({ id: 't3', vennoot: 'bram', bedrag: 10, start_datum: '2026-01-05', eind_datum: '2026-11-30' })
  const weg = tk({ id: 't4', vennoot: 'bram', bedrag: 999, gearchiveerd_op: 'x' })
  assert.deepEqual(vastInMaand([lease, jaar, gestopt, weg], '2026-12', 'bram'), { totaal: 89, namen: ['Lease fiets'] })
  assert.deepEqual(vastInMaand([lease, jaar, gestopt, weg], '2027-03', 'bram'), { totaal: 209, namen: ['Lease fiets', 'Verzekering'] })
  assert.equal(vastInMaand([lease], '2026-12', 'marco').totaal, 0)
  assert.equal(vastInMaand([lease], '2026-08', null).totaal, 0, 'voor de start')
  // De betaling van deze maand telt al mee in het tegoed van vandaag als je tot het einde van de maand rekent.
  const budget = { maandbudget: 250, start_maand: '2026-12' }
  const s = standPerVennoot(terugkerendeUitgaven([{ ...lease, start_datum: '2026-12-20' }], eindeVanMaand('2026-12')), budget, periodeVan('maand', '2026-12'), '2026-12').find((x) => x.vennoot === 'bram')!
  assert.equal(s.tegoed, 161)
})

console.log(`\n${n} tests geslaagd\n`)
