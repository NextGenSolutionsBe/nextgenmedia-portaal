/**
 * Uitgaven vennoten met honderden willekeurige situaties (verdeelde bonnetjes, terugkerende betalingen, extra budget, een vast
 * budget vanaf een maand, geschrapt of nog niet goedgekeurd). Een aparte, simpele rekenmachine moet telkens hetzelfde tegoed
 * vinden als de kaarten, het rekeningoverzicht, de vooruitblik en de kost in de Financiële planning.
 * Draaien: npx tsx --test tests/vennoot-willekeurig.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  VENNOTEN, betaaldata, delenVan, eindeVanMaand, extraTekst, gelijkVerdeeld, periodeVan, rekeningIn, rekeningOverzicht, standPerVennoot, terugkerendeUitgaven, vastInMaand, volgendeStorting, wachtendExtra,
  type Budget, type BudgetExtra, type ExtraAkkoord, type Terugkerend, type Uitgave, type Vennoot,
} from '../lib/vennoot-uitgaven'
import { vennootBudgetKosten } from '../lib/financieel/planning/vennoten'

const dobbel = (zaad: number) => () => { zaad = (zaad + 0x6d2b79f5) | 0; let t = Math.imul(zaad ^ (zaad >>> 15), 1 | zaad); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const c = (n: number) => Math.round(n * 100)
const maandNa = (ym: string, n: number) => { const [j, m] = ym.split('-').map(Number); return new Date(Date.UTC(j, m - 1 + n, 1)).toISOString().slice(0, 7) }
const leeg = { doel: null, bewijs_pad: null, bewijs_naam: null, gearchiveerd_door: null, archief_reden: null, created_by: null }

test('tegoed, rekening, vooruitblik en planning rekenen allemaal hetzelfde', () => {
  for (let zaad = 1; zaad <= 600; zaad++) {
    const r = dobbel(zaad), kies = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)], euro = (tot: number) => Math.round(r() * tot * 100) / 100 + 0.01
    const nu = '2026-12', start = maandNa(nu, -Math.floor(r() * 14)), budget: Budget = { maandbudget: kies([0, 250, 333.33, 1000]), start_maand: start }
    const maand = (van: number, tot: number) => maandNa(nu, van + Math.floor(r() * (tot - van + 1))), dag = (ym: string) => `${ym}-${String(1 + Math.floor(r() * Number(eindeVanMaand(ym).slice(8)))).padStart(2, '0')}`
    const weg = () => (r() < 0.15 ? '2026-12-01T10:00:00Z' : null), wie = () => VENNOTEN.filter(() => r() < 0.6)
    const uitgaven: Uitgave[] = Array.from({ length: Math.floor(r() * 25) }, (_, i) => {
      const w = wie(), bedrag = euro(400), basis = { ...leeg, id: `u${i}`, datum: dag(maand(-14, 0)), omschrijving: `Uitgave ${i}`, bedrag, gearchiveerd_op: weg(), created_at: `2026-01-01T00:00:${String(i).padStart(2, '0')}Z` }
      return w.length > 1 ? { ...basis, vennoot: w[0], verdeling: gelijkVerdeeld(bedrag, w) } : { ...basis, vennoot: w[0] ?? kies(VENNOTEN) }
    })
    const terugkerend: Terugkerend[] = Array.from({ length: Math.floor(r() * 4) }, (_, i) => ({ ...leeg, id: `t${i}`, vennoot: kies(VENNOTEN), omschrijving: `Lease ${i}`, bedrag: euro(150), frequentie: kies(['maand', 'kwartaal', 'jaar'] as const), start_datum: dag(maand(-14, 3)), eind_datum: r() < 0.3 ? dag(maand(-2, 6)) : null, gearchiveerd_op: weg(), created_at: null }))
    const extras: BudgetExtra[] = Array.from({ length: Math.floor(r() * 7) }, (_, i) => ({ ...leeg, id: `e${i}`, vennoten: wie().length ? wie() : ['bram'], maand: maand(-10, 8), bedrag: r() < 0.1 ? 0 : euro(900), reden: 'Zomaar een reden hiervoor', gearchiveerd_op: weg(), created_at: `2026-02-01T00:00:0${i}Z`, ...(r() < 0.4 ? { soort: 'vanaf' as const } : {}) }))
    for (const e of extras) if (!e.vennoten.length) e.vennoten = ['chiara']
    const goedgekeurd = new Set(extras.filter(() => r() < 0.7).map((e) => e.id))
    const akkoorden: ExtraAkkoord[] = extras.flatMap((e) => VENNOTEN.filter((v) => goedgekeurd.has(e.id) || v === 'marco').map((v) => ({ extra_id: e.id, vennoot: v, naam: v, akkoord_op: '2026-11-20T10:00:00Z', inhoud_tekst: extraTekst(e) })))

    // De aparte rekenmachine, in centen: enkel de regels uit de afspraken.
    const telt = (e: BudgetExtra) => goedgekeurd.has(e.id) && !e.gearchiveerd_op
    const basis = (v: Vennoot, m: string) => {
      if (m < start) return 0
      const vast = extras.filter((e) => e.soort === 'vanaf' && telt(e) && e.vennoten.includes(v) && e.maand <= m).sort((a, b) => (a.maand + a.created_at).localeCompare(b.maand + b.created_at)).pop()
      return c(vast ? vast.bedrag : budget.maandbudget)
    }
    const extraIn = (v: Vennoot, m: string) => extras.filter((e) => e.soort !== 'vanaf' && telt(e) && e.vennoten.includes(v) && e.maand === m).reduce((s, e) => s + c(e.bedrag), 0)
    const alle = [...uitgaven, ...terugkerendeUitgaven(terugkerend, eindeVanMaand(nu))]
    const uitIn = (lijst: Uitgave[], v: Vennoot, m: string) => lijst.filter((u) => !u.gearchiveerd_op && u.datum.slice(0, 7) === m).reduce((s, u) => s + delenVan(u).filter((d) => d.vennoot === v).reduce((t, d) => t + c(d.bedrag), 0), 0)
    const maanden = (van: string, tot: string) => { const uit: string[] = []; for (let m = van; m <= tot; m = maandNa(m, 1)) uit.push(m); return uit }
    const vroegst = maandNa(nu, -14), uitleg = `zaad ${zaad}`

    for (const u of uitgaven) assert.equal(delenVan(u).reduce((s, d) => s + c(d.bedrag), 0), c(u.bedrag), `verdeling ${uitleg}`)
    let samen = 0
    for (const v of VENNOTEN) {
      const hoort = (tot: string, lijst: Uitgave[]) => maanden(vroegst, tot).reduce((s, m) => s + (m >= start ? basis(v, m) : 0) + extraIn(v, m) - uitIn(lijst, v, m), 0)
      const tegoed = hoort(nu, alle); samen += tegoed
      const kaart = standPerVennoot(alle, budget, periodeVan('maand', nu), nu, extras, akkoorden).find((s) => s.vennoot === v)!
      assert.equal(c(kaart.tegoed), tegoed, `kaart van ${v}, ${uitleg}`)
      const d = { uitgaven: alle, budget, huidigeMaand: nu, extras, extraAkkoorden: akkoorden }, regels = rekeningOverzicht(d, v)
      assert.equal(c(regels[0]?.saldo ?? 0), tegoed, `rekening van ${v}, ${uitleg}`)
      // Maand per maand: elke maand begint waar de vorige eindigde.
      let vorig = 0
      for (const m of maanden(vroegst, nu)) {
        const p = rekeningIn(regels, periodeVan('maand', m))
        assert.deepEqual([c(p.begin), c(p.einde)], [vorig, vorig + (m >= start ? basis(v, m) : 0) + extraIn(v, m) - uitIn(alle, v, m)], `${m} van ${v}, ${uitleg}`)
        vorig = c(p.einde)
      }
      // Een latere maand: wat er dan vast bijkomt en afgaat.
      const straks = maandNa(nu, 5), later = [...uitgaven, ...terugkerendeUitgaven(terugkerend, eindeVanMaand(straks))]
      assert.equal(c(rekeningOverzicht({ ...d, uitgaven: later, totMaand: straks }, v)[0]?.saldo ?? 0), hoort(straks, later), `vooruitblik van ${v}, ${uitleg}`)
      const eerst = maandNa(nu, 1), storting = volgendeStorting(budget, nu, extras, akkoorden, v)
      if (start <= eerst) assert.deepEqual([storting.maand, c(storting.budget), c(storting.extra)], [eerst, basis(v, eerst), extraIn(v, eerst)], `volgende storting van ${v}, ${uitleg}`)
      assert.equal(c(vastInMaand(terugkerend, eerst, v).totaal), terugkerend.filter((t) => !t.gearchiveerd_op && t.vennoot === v).reduce((s, t) => s + betaaldata(t, eindeVanMaand(eerst)).filter((x) => x.startsWith(eerst)).length * c(t.bedrag), 0), uitleg)
      assert.equal(c(wachtendExtra(extras, akkoorden, v, nu)), extras.filter((e) => e.soort !== 'vanaf' && !e.gearchiveerd_op && !goedgekeurd.has(e.id) && e.maand <= nu && e.vennoten.includes(v)).reduce((s, e) => s + c(e.bedrag), 0), `wacht op akkoord ${v}, ${uitleg}`)

      // De planning: een maand die voorbij is kost wat uitgegeven werd, deze maand en later het hele budget dat er is.
      const plan = vennootBudgetKosten({ maanden: maanden('2026-10', '2027-09'), lopend: nu, budget, uitgaven, terugkerend, extras, extraAkkoorden: akkoorden }).filter((x) => x.vennoot === v)
      const inPlan = [...uitgaven, ...terugkerendeUitgaven(terugkerend, '2027-09-30')]
      let over = 0
      for (const m of maanden(vroegst < start ? vroegst : start, '2027-09')) {
        const er = over + basis(v, m) + extraIn(v, m), uit = uitIn(inPlan, v, m), kost = m < nu ? uit : Math.max(uit, er, 0)
        const p = plan.find((x) => x.maand === m)
        if (p) assert.deepEqual([c(p.kost), c(p.besteed), c(p.over)], [kost, uit, over], `planning ${m} van ${v}, ${uitleg}`)
        over = er - kost
      }
    }
    assert.equal(c(rekeningOverzicht({ uitgaven: alle, budget, huidigeMaand: nu, extras, extraAkkoorden: akkoorden }, null)[0]?.saldo ?? 0), samen, `de drie samen, ${uitleg}`)
  }
})
