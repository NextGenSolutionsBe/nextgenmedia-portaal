// De echte agenda zonder browser: een periode, lijst of mappenboom die niet te laden is, zegt dat en laat het opnieuw proberen.
// Nooit een lege week of "Niets gepland". En een balk over meerdere dagen schuift evenveel dagen op als je ze sleept.
// Uitvoeren: npx tsx --test tests/agenda-niet-geladen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const leeg = () => null
Object.assign(nep, {
  sonner: { toast: Object.assign((t: string) => meldingen.push(t), { success: (t: string) => meldingen.push(t), error: (t: string) => meldingen.push(`fout: ${t}`), warning: (t: string) => meldingen.push(`let op: ${t}`) }) },
  'next/dynamic': { __esModule: true, default: () => leeg }, 'react-dom': { createPortal: (kind: unknown) => kind },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg },
  '@/app/admin/meetings/meetings-client': { PlanVenster: leeg, DetailVenster: leeg, AnnuleerVenster: leeg, api: async () => ({}) }, '@/app/admin/materiaal/dialogen': { Modal: leeg },
  './veeg-spoor': { VeegSpoor: (p: any) => p.render(p.datum, true, 0) },
  './team': { TeamDag: leeg, TeamWeek: leeg }, './reeks': { ReeksFormulier: leeg, ReeksVenster: leeg, teamActie: async () => ({}) }, './week-plannen': { WeekPlannen: leeg }, './boom': { Boom: leeg },
  './item-venster': { ItemVenster: leeg, KlantLijst: leeg, voorladen: async () => null }, './doc': { DocWeergave: leeg },
  './extra': { NieuwVenster: leeg, AfgevinktPaneel: leeg, PrullenbakPaneel: leeg, MailPaneel: leeg, InstellingenPaneel: leeg }, './lijst-kiezer': { LijstKiezer: leeg }, './inspreken': { InspreekVenster: leeg },
  './dag-afsluiten': { DagAfsluiten: leeg }, './naar-vandaag': { NaarVandaag: leeg }, './controle-balk': { ControleBalk: leeg }, './shoot-venster': { ShootVenster: leeg }, './omzetten-client': {}, './pipeline-keuze': {},
  './bestanden': { BestandenVenster: leeg, bestandenVan: () => [] },
})
const opslag: Record<string, string> = {}, doek = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  setInterval: () => 0, requestAnimationFrame: () => 0, cancelAnimationFrame: () => undefined,
  window: { ...doek, innerWidth: 1700, location: { search: '', pathname: '/admin/agenda' }, history: { replaceState() {} }, matchMedia: () => ({ matches: false, ...doek }) },
  document: { ...doek, body: { style: {} }, visibilityState: 'visible' }, localStorage: { getItem: (k: string) => opslag[k] ?? null, setItem: (k: string, v: string) => { opslag[k] = v } },
})
const { AgendaApp } = require('../app/admin/agenda/agenda-app') as typeof import('../app/admin/agenda/agenda-app')
const { Kalender } = require('../app/admin/agenda/kalender') as typeof import('../app/admin/agenda/kalender')
type Weergave = import('../lib/agenda/model').Weergave
const { vandaag, bereikVan, dagenVan, zoneNaarIso, plusDagen } = require('../lib/agenda/model') as typeof import('../lib/agenda/model')

const IK = 'p-ik', STORING = 'Er ging iets mis. Probeer het opnieuw of neem contact op als het blijft gebeuren.', OPNIEUW = 'Opnieuw proberen'
const BOOM: any = { ik: IK, isAdmin: true, spaces: [{ id: 'sp', naam: 'Werk', kleur: null, prive: false }], mappen: [], lijsten: [{ id: 'l1', naam: 'Te doen', space_id: 'sp', map_id: null, kleur: null, prive: false }], docs: [], bestanden: [], leden: {}, personen: [{ id: IK, naam: 'Ann', actief: true, user_id: 'u' }], zaakvoerders: [IK], labels: [], klanten: [], klantKleuren: {}, deelIkMet: [], zieIkVan: [], mailVoorstellen: 0, meetings: false, rechten: { toevoegen: true, aanpassen: true }, klantBedrijf: {} }
const taak = (id: string, van: string, tot: string, x: object = {}): any => ({
  id, bron: 'ag', soort: 'taak', titel: `Taak ${id}`, beschrijving: null, status: 'open', urgent: false, start_op: van, eind_op: tot, heel_dag: false, deadline_op: null, lijst_id: null, parent_id: null, client_id: null,
  labels: [], kleur: null, locatie: null, meet_url: null, prive: false, eigenaar_id: IK, toegewezen: [IK], afgerond_op: null, updated_at: '', ...x,
})
/** Een taak op de eerste dag die je ziet (welke dag het vandaag ook is). */
const eerste = (modus: Weergave) => { const d = dagenVan(modus, vandaag())[0]; return taak('A', zoneNaarIso(d, '10:00'), zoneNaarIso(d, '11:00'), { lijst_id: 'l1' }) }
beforeEach(() => { vragen.length = 0; meldingen.length = 0; for (const k of Object.keys(opslag)) delete opslag[k] })
const agenda = () => open(React.createElement(AgendaApp, {} as any))
const telt = (s: { knoppen: () => unknown[] }) => s.knoppen().filter((k) => k === OPNIEUW).length

for (const modus of ['planning', 'week', 'werkweek', 'dag', 'maand'] as const) {
  test(`${modus}: een periode die niet te laden is, staat er nooit als leeg; opnieuw proberen toont wat er staat`, async () => {
    opslag['ngm-agenda-voorkeur'] = JSON.stringify({ modus, boom: false })
    const b = bereikVan(modus, vandaag())
    let stuk = true
    server.antwoord = (v) => {
      if (v.url.includes('boom=1')) return BOOM
      if (v.url.includes('van=')) return stuk && v.url.includes(encodeURIComponent(b.van)) && v.url.includes(encodeURIComponent(b.tot)) ? new Error(STORING) : { items: [eerste(modus)] }
      return {}
    }
    const s = await agenda()
    assert.match(s.tekst(), /Deze periode kon even niet geladen worden/)
    assert.doesNotMatch(s.tekst(), /Niets gepland/)
    assert.equal(telt(s), 1)
    // Nog altijd stuk: de knop blijft staan.
    await s.klik(OPNIEUW)
    assert.equal(telt(s), 1)
    stuk = false
    await s.klik(OPNIEUW)
    assert.equal(telt(s), 0)
    assert.doesNotMatch(s.tekst(), /kon even niet geladen/)
    assert.match(s.tekst(), /Taak A/)
  })
}

test('een echt lege week zegt gewoon "Niets gepland"', async () => {
  opslag['ngm-agenda-voorkeur'] = JSON.stringify({ modus: 'planning', boom: false })
  server.antwoord = (v) => (v.url.includes('boom=1') ? BOOM : { items: [] })
  const s = await agenda()
  assert.match(s.tekst(), /Niets gepland deze week/)
  assert.equal(telt(s), 0)
})

test('mislukt enkel het verversen, dan blijft staan wat er al stond', async () => {
  opslag['ngm-agenda-voorkeur'] = JSON.stringify({ modus: 'planning', boom: false })
  const b = bereikVan('planning', vandaag())
  let stuk = false
  // Enkel deze week is te lezen, en straks zelfs die niet meer.
  server.antwoord = (v) => (v.url.includes('boom=1') ? BOOM : stuk || !v.url.includes(encodeURIComponent(b.van)) ? new Error(STORING) : { items: [eerste('planning')] })
  const s = await agenda()
  assert.match(s.tekst(), /Taak A/)
  stuk = true
  await s.klik('Volgende')
  assert.doesNotMatch(s.tekst(), /Niets gepland|Taak A/)
  assert.equal(telt(s), 1)
  // Terug naar deze week: wat we al wisten, blijft staan.
  await s.klik('Vorige')
  assert.match(s.tekst(), /Taak A/)
  assert.equal(telt(s), 0)
})

test('de mappen niet te laden: de reden met een knop, geen lege pagina', async () => {
  server.antwoord = () => new Error(STORING)
  const s = await agenda()
  assert.equal(telt(s), 1)
  server.antwoord = (v) => (v.url.includes('boom=1') ? BOOM : { items: [eerste('week')] })
  await s.klik(OPNIEUW)
  assert.equal(telt(s), 0)
  assert.match(s.tekst(), /Taak A/)
})

test('een lijst die niet te laden is, blijft niet eindeloos draaien', async () => {
  const w = (globalThis as any).window
  w.location.search = '?alles=1'
  try {
    let stuk = true
    server.antwoord = (v) => (v.url.includes('boom=1') ? BOOM : v.url.includes('container=') && stuk ? new Error(STORING) : { items: [eerste('week')] })
    const s = await agenda()
    if (!vragen.some((v) => v.url.includes('container='))) await s.klik('Lijst')
    assert.ok(vragen.some((v) => v.url.includes('container=')), 'de lijst werd gevraagd')
    assert.equal(telt(s), 1)
    stuk = false
    await s.klik(OPNIEUW)
    assert.equal(telt(s), 0)
    assert.match(s.tekst(), /Taak A/)
  } finally { w.location.search = '' }
})

// ── Een balk over meerdere dagen verslepen met de muis ─────────────────────────────────────────────────────────────

const MA = '2027-01-11'
/** Een taak van maandag tot en met woensdag, met uren. */
const lang = taak('L', zoneNaarIso(MA, '09:00'), zoneNaarIso(plusDagen(MA, 2), '12:00'))
/** De strook van de dagen en de lijst van een week of maand; elke dag is 100 breed, vanaf links. */
async function kalender(weergave: 'week' | 'maand') {
  const gezet: { start: string; eind: string }[] = []
  const s = await open(React.createElement(Kalender as any, {
    weergave, datum: MA, items: [lang], kleur: () => '#888888', personen: new Map(), magAanpassen: true, magToevoegen: true, onOpen() {}, onKlaar() {}, onNieuw() {}, onDag() {},
    onVerplaats: (_: unknown, v: { start_op: string; eind_op: string }) => gezet.push({ start: v.start_op, eind: v.eind_op }),
  }))
  const kaart = { types: ['text/agenda-item'], getData: () => 'L', setData() {}, setDragImage() {} }
  const gebeurtenis = (dag: number) => ({ clientX: dag * 100 + 50, dataTransfer: kaart, preventDefault() {}, stopPropagation() {}, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 700, top: 0, height: 100 }) } })
  /** Vastnemen op de ene dag (0 = maandag 11 januari) en loslaten op de andere. */
  const sleep = async (van: number, naar: number) => {
    const doelen = s.velden().filter((v) => v.props.onDrop && v.props.onDragStart)
    // Week: één strook voor alle dagen. Maand: elke dag een eigen vak (de maand januari 2027 begint op vrijdag).
    const op = (dag: number) => (weergave === 'week' ? doelen[0] : doelen[Math.floor((Date.parse(`${MA}T12:00:00Z`) - Date.parse('2026-12-28T12:00:00Z')) / 86400000) + dag])
    op(van).props.onDragStart(gebeurtenis(van))
    op(naar).props.onDrop(gebeurtenis(naar))
    op(van).props.onDragEnd()
    await s.rust()
  }
  return { s, gezet, sleep }
}
const op = (d: string, uur: string) => zoneNaarIso(d, uur)

for (const weergave of ['week', 'maand'] as const) {
  test(`${weergave}: een balk schuift evenveel dagen op als je hem sleept, met zijn uren en lengte`, async () => {
    const { s, gezet, sleep } = await kalender(weergave)
    assert.match(s.tekst(), /Taak L/)
    // Vastgenomen op woensdag en daar weer losgelaten: niets verschuift.
    await sleep(2, 2)
    assert.deepEqual(gezet, [])
    // Van woensdag naar donderdag: één dag later, ook al begint de balk op maandag.
    await sleep(2, 3)
    assert.deepEqual(gezet.pop(), { start: op(plusDagen(MA, 1), '09:00'), eind: op(plusDagen(MA, 3), '12:00') })
    // Vastgenomen op de eerste dag: zoals altijd.
    await sleep(0, 4)
    assert.deepEqual(gezet.pop(), { start: op(plusDagen(MA, 4), '09:00'), eind: op(plusDagen(MA, 6), '12:00') })
    assert.deepEqual(gezet, [])
  })
}
