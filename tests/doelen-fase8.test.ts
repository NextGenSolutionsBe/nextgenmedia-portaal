import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hoogsteRang, trechterSolutions, doelCalculator, jaardoelVoor, capaciteit } from '../lib/ritme/doelen'
import { STANDAARD_WERKING, leesWerking } from '../lib/werking/instellingen'

const D = STANDAARD_WERKING.doelen

test('instellingen: de getallen uit de opdracht, aannames als schatting (versie 3)', () => {
  assert.equal(D.belletjes_start, '2026-12-07')
  assert.deepEqual(D.jaardoelen, [{ jaar: 2027, bedrag: 1_000_000 }, { jaar: 2028, bedrag: 5_000_000 }])
  assert.deepEqual(D.trechter_doel, { belletje_afspraak: 7, afspraak_voorstel: 100 })
  assert.deepEqual(D.aannames, { voorstel_audit: 15, voorstel_audit_goed: 35, audit_implementatie: 70, workflows_per_klant: null, prijs_per_workflow: null, omzet_per_klant: 7500 })
  assert.deepEqual(STANDAARD_WERKING.capaciteit, [{ naam: 'Jonathan', dagen: null, tegelijk: null }])
  const x = leesWerking({ doelen: { aannames: { prijs_per_workflow: '5000' }, jaardoelen: [{ jaar: 2029, bedrag: 9 }] }, capaciteit: [{ naam: 'Jonathan', dagen: 4, tegelijk: 2 }] })
  assert.equal(x.doelen.aannames.prijs_per_workflow, 5000)
  assert.deepEqual(x.doelen.jaardoelen, [{ jaar: 2029, bedrag: 9 }])
  assert.deepEqual(x.capaciteit, [{ naam: 'Jonathan', dagen: 4, tegelijk: 2 }])
})

test('trechter: hoe ver een deal raakte, ook als hij later verloren ging', () => {
  assert.equal(hoogsteRang(['afspraak', 'voorstel', 'lost']), 1)
  assert.equal(hoogsteRang(['lost']), -1)
  const t = trechterSolutions(100, [{ rang: 3 }, { rang: 2 }, { rang: 1 }, { rang: 1 }, { rang: 0 }, { rang: 0 }, { rang: 0 }],
    [{ deal_id: 'a', prijs: 5000 }, { deal_id: 'a', prijs: 7000 }, { deal_id: 'b', prijs: null }], D.trechter_doel)
  assert.deepEqual([t.afspraken, t.voorstellen, t.audits, t.implementaties], [7, 4, 2, 1])
  assert.deepEqual(t.stappen.map((s) => s.pct), [7, 57.1, 50, 50])
  assert.equal(t.stappen[0].doel, 7)
  assert.equal(t.workflowsPerKlant, 1.5)
  assert.equal(t.prijsPerWorkflow, 6000)
})

test('calculator: zonder genoeg gegevens zegt hij wat ontbreekt', () => {
  const t = trechterSolutions(3, [{ rang: 0 }], [], D.trechter_doel)
  const leeg = { ...D, aannames: { voorstel_audit: null, voorstel_audit_goed: null, audit_implementatie: null, workflows_per_klant: null, prijs_per_workflow: null, omzet_per_klant: null } }
  const c = doelCalculator({ jaar: 2027, jaardoel: 1_000_000, terugkerendPerJaar: 200_000, trechter: t, belletjesPerWeek: 20, doelBelletjes: 150, inst: leeg })
  assert.equal(c.nieuwNodig, 800_000)
  assert.equal(c.conversies.belletje_afspraak?.bron, 'doel')
  assert.equal(c.nodig, null)
  assert.equal(c.volstaat, null)
  assert.deepEqual(c.ontbreekt, ['conversie voorstel → audit', 'conversie audit → implementatie', 'workflows per klant', 'prijs per workflow'])
})

test('calculator: volstaan 150 belletjes per week voor het jaardoel?', () => {
  const inst = { ...D, aannames: { voorstel_audit: 50, voorstel_audit_goed: null, audit_implementatie: 50, workflows_per_klant: 2, prijs_per_workflow: 5000, omzet_per_klant: null } }
  const t = trechterSolutions(0, [], [], D.trechter_doel)
  // 1 000 000 − 220 000 = 780 000 nieuw; per klant 10 000 → 78 klanten per jaar = 1,5 per week
  const c = doelCalculator({ jaar: 2027, jaardoel: 1_000_000, terugkerendPerJaar: 220_000, trechter: t, belletjesPerWeek: 150, doelBelletjes: 150, inst })
  assert.ok(c.nodig)
  assert.equal(c.nodig!.klanten, 1.5)
  assert.equal(c.nodig!.belletjes, 86)  // 1,5 / 0,5 / 0,5 / 1 / 0,07 = 85,7
  assert.equal(c.nodig!.workflows, 3)
  assert.equal(c.volstaat, true)
  assert.equal(c.ritme.verwacht, Math.round(220_000 + 150 * 0.07 * 1 * 0.5 * 0.5 * 10_000 * 52))
  const zwaar = doelCalculator({ jaar: 2028, jaardoel: 5_000_000, terugkerendPerJaar: 220_000, trechter: t, belletjesPerWeek: 150, doelBelletjes: 150, inst })
  assert.equal(zwaar.volstaat, false)
  assert.ok(zwaar.nodig!.belletjes > 150)
})

test('jaardoel: het eerste jaar vanaf vandaag', () => {
  assert.equal(jaardoelVoor(D.jaardoelen, '2026-11-28')?.jaar, 2027)
  assert.equal(jaardoelVoor(D.jaardoelen, '2027-06-01')?.jaar, 2027)
  assert.equal(jaardoelVoor(D.jaardoelen, '2026-11-28', 2028)?.bedrag, 5_000_000)
})

test('capaciteit: rood als er meer gepland staat dan Jonathan aankan', () => {
  const wf = [
    { naam: 'Offertes', verantwoordelijke: 'Jonathan', fase: 'bouw' },
    { naam: 'Planning', verantwoordelijke: null, fase: 'gepland' },
    { naam: 'Facturen', verantwoordelijke: 'jonathan', fase: 'gepland' },
    { naam: 'Oud', verantwoordelijke: 'Jonathan', fase: 'klaar' },
  ]
  const leeg = capaciteit([{ naam: 'Jonathan', dagen: null, tegelijk: null }], wf, 'Jonathan')
  assert.deepEqual(leeg.map((r) => [r.naam, r.gepland, r.capaciteit, r.rood]), [['Jonathan', 3, null, false]])
  const vol = capaciteit([{ naam: 'Jonathan', dagen: 5, tegelijk: 2 }], wf, 'Jonathan')
  assert.deepEqual(vol.map((r) => [r.gepland, r.capaciteit, r.rood]), [[3, 2, true]])
  const deeltijds = capaciteit([{ naam: 'Jonathan', dagen: 4, tegelijk: 4 }], wf, 'Jonathan')
  assert.deepEqual(deeltijds.map((r) => [r.capaciteit, r.rood]), [[3.2, false]])
})
