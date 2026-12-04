// Werking versie 3, fase 9: capaciteit en aanwerven.
// Uitvoeren: npx tsx --test tests/werking-v3-fase9.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bouwStand, wekenOpRijRood, maandag, vorigeWeken, dagenVanWeek, weekdagenTekst } from '../lib/werk/capaciteit-v3'
import { leesWerking } from '../lib/werking/instellingen'

const bouwer = [{ naam: 'Jonathan', dagen: 2, tegelijk: 1, weekdagen: [4, 5] }]

test('één workflow tegelijk in bouw; nazorg telt niet', () => {
  const wf = (fase: string, naam = fase) => ({ naam, verantwoordelijke: 'Jonathan', fase })
  // Eén in bouw, de vorige in nazorg, één in de wachtrij: in orde.
  const ok = bouwStand(bouwer, [wf('bouw'), wf('nazorg'), wf('gepland')], 'Jonathan')
  assert.deepEqual(ok.map((r) => [r.inBouw, r.wachtrij, r.rood]), [[1, 1, false]])
  // Twee tegelijk in bouw: rood.
  assert.equal(bouwStand(bouwer, [wf('bouw', 'a'), wf('bouw', 'b')], 'Jonathan')[0].rood, true)
  // Meer dan een volle ronde in de wachtrij: rood.
  assert.equal(bouwStand(bouwer, [wf('bouw'), wf('gepland', 'a'), wf('gepland', 'b')], 'Jonathan')[0].rood, true)
  // Zonder ingestelde capaciteit: geen oordeel.
  assert.equal(bouwStand([{ naam: 'Jonathan', dagen: null, tegelijk: null }], [wf('bouw', 'a'), wf('bouw', 'b')], 'Jonathan')[0].rood, false)
  // Zonder naam op de workflow telt de standaardbouwer.
  assert.equal(bouwStand(bouwer, [{ naam: 'x', verantwoordelijke: null, fase: 'bouw' }], 'Jonathan')[0].inBouw, 1)
})

test('weken op rij rood, vanaf de laatste week', () => {
  assert.equal(wekenOpRijRood([{ week: '2026-11-23', rood: true }, { week: '2026-11-16', rood: true }, { week: '2026-11-09', rood: false }, { week: '2026-11-02', rood: true }]), 2)
  assert.equal(wekenOpRijRood([{ week: '2026-11-23', rood: false }, { week: '2026-11-16', rood: true }]), 0)
  assert.equal(wekenOpRijRood([]), 0)
})

test('weken rekenen', () => {
  assert.equal(maandag('2026-11-28'), '2026-11-23')
  assert.equal(maandag('2026-11-23'), '2026-11-23')
  assert.deepEqual(vorigeWeken('2026-11-28', 3), ['2026-11-23', '2026-11-16', '2026-11-09'])
  assert.equal(dagenVanWeek('2026-11-23')[6], '2026-11-29')
  assert.equal(weekdagenTekst([5, 4]), 'do en vr')
  assert.equal(weekdagenTekst([1, 2, 3]), 'ma, di en wo')
})

test('instellingen: weekdagen van de bouwer en de drempel voor aanwerven', () => {
  const w = leesWerking({ capaciteit: [{ naam: 'Jonathan', dagen: 2, tegelijk: 1, weekdagen: [5, 4, 9] }], aanwerven: { rode_weken: 4 } })
  assert.deepEqual(w.capaciteit, [{ naam: 'Jonathan', dagen: 2, tegelijk: 1, weekdagen: [4, 5] }])
  assert.equal(w.aanwerven.rode_weken, 4)
  assert.equal(leesWerking({ aanwerven: { rode_weken: 0 } }).aanwerven.rode_weken, 4)
})
