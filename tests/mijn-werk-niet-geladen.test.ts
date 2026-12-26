// Mijn werk (planning en beschikbaarheid): blader je naar een week of dag die even niet te laden is, dan staat dat er met een
// knop om het opnieuw te proberen. Nooit "Niets gepland op deze dag." of een week zonder wat je doorgaf.
// Uitvoeren: npx tsx --test tests/mijn-werk-niet-geladen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const niets = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  setInterval: () => 0,
  window: { ...niets, innerWidth: 1400, location: { search: '', pathname: '/team', href: '' }, matchMedia: () => ({ matches: false, ...niets }) },
  document: { ...niets, body: { style: {} }, visibilityState: 'visible' },
})
const { TeamPlanning } = require('../app/team/planning/team-planning') as typeof import('../app/team/planning/team-planning')
const Beschikbaarheid = (require('../app/team/beschikbaarheid/page') as { default: React.FC }).default
const { vandaagBE } = require('../components/personeel/ui') as typeof import('../components/personeel/ui')

const STORING = 'Er ging iets mis. Probeer het opnieuw of neem contact op als het blijft gebeuren.', OPNIEUW = 'Opnieuw proberen'
const plus = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const blok = (d: string) => ({ id: `b-${d}`, datum: d, start_tijd: '09:00:00', eind_tijd: '12:00:00', project: null, taak: `Montage ${d}`, klant: null, opdracht: null, briefing: null, deliverables: null, links: [], deadline: null, prioriteit: null, verwachte_duur_min: null, locatie: null, thuiswerk: false, status: 'gepland', werkstatus: 'te_doen', voortgang: null, bevestiging: 'bevestigd', bevestiging_reden: null })
const vrij = (d: string) => ({ id: `v-${d}`, datum: d, start_tijd: '09:00:00', eind_tijd: '12:00:00', status: 'ingediend' })
/** Elke dag een blok en een doorgegeven dag; `stuk` zegt welke periodes de server niet kan lezen. */
let stuk: (van: string) => boolean = () => false
beforeEach(() => {
  vragen.length = 0; meldingen.length = 0; stuk = () => false
  server.antwoord = (v) => {
    const q = new URL(v.url, 'http://app.test').searchParams, van = q.get('van')!, tot = q.get('tot')!
    if (stuk(van)) return new Error(STORING)
    const dagen: string[] = []
    for (let d = van; d <= tot; d = plus(d, 1)) dagen.push(d)
    return { van, tot, planning: dagen.map(blok), beschikbaarheid: dagen.map(vrij) }
  }
})
const aantal = (s: { tekst: () => string }, re: RegExp) => (s.tekst().match(re) ?? []).length
const opnieuw = (s: { knoppen: () => unknown[] }) => s.knoppen().filter((k) => k === OPNIEUW).length

test('planning: een andere week die niet te laden is, zegt dat; opnieuw proberen toont ze', async () => {
  const s = await open(React.createElement(TeamPlanning))
  assert.ok(aantal(s, /Montage/g) > 0)
  const nu = vandaagBE()
  stuk = (van) => van > nu
  await s.klik('Volgende')
  assert.equal(opnieuw(s), 1)
  assert.equal(aantal(s, /Niets gepland|Montage/g), 0)
  stuk = () => false
  await s.klik(OPNIEUW)
  assert.equal(opnieuw(s), 0)
  assert.ok(aantal(s, /Montage/g) > 0)
})

test('planning per dag: niet geladen is nooit "Niets gepland op deze dag."', async () => {
  const s = await open(React.createElement(TeamPlanning))
  await s.klik('Dag')
  assert.ok(aantal(s, /Montage/g) > 0)
  const nu = vandaagBE()
  stuk = (van) => van > nu
  // Naar een dag van volgende week.
  for (let i = 0; i < 8; i++) await s.klik('Volgende')
  assert.doesNotMatch(s.tekst(), /Niets gepland/)
  assert.equal(opnieuw(s), 1)
  stuk = () => false
  await s.klik(OPNIEUW)
  assert.ok(aantal(s, /Montage/g) > 0)
})

test('planning: mislukt enkel het verversen van wat er al staat, dan blijft het staan', async () => {
  const s = await open(React.createElement(TeamPlanning))
  const stond = aantal(s, /Montage/g)
  const nu = vandaagBE()
  stuk = (van) => van > nu
  await s.klik('Volgende')
  await s.klik('Vorige')
  assert.equal(opnieuw(s), 0)
  assert.equal(aantal(s, /Montage/g), stond)
})

test('beschikbaarheid: een week die niet te laden is, staat er niet als "niets doorgegeven"', async () => {
  const s = await open(React.createElement(Beschikbaarheid))
  const volgende = String(s.knoppen().find((k) => /volgende/i.test(String(k))))
  const vakjes = () => s.velden().filter((v) => v.type === 'button' && /bg-green/.test(String(v.props.className))).length
  const stond = vakjes(), tekst = s.tekst()
  assert.ok(stond > 0 || /09:00/.test(tekst), 'de doorgegeven week staat er')
  const nu = vandaagBE()
  stuk = (van) => van > nu
  await s.klik(volgende)
  assert.equal(opnieuw(s), 1)
  stuk = () => false
  await s.klik(OPNIEUW)
  assert.equal(opnieuw(s), 0)
  assert.ok(vakjes() > 0 || /09:00/.test(s.tekst()))
})
