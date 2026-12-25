// Schermen van de agenda die telkens de hele lijst bewaren of vervangen (Mijn agenda delen, Beschikbaarheid, Abonnement):
// kon die niet geladen worden, dan valt er niets te bewaren en zegt het scherm waarom. Ook het veld Pipeline bij een taak.
// Uitvoeren: npx tsx --test tests/agenda-schermen-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const leeg = () => null
Object.assign(nep, {
  '@/app/admin/materiaal/dialogen': { Modal: (p: { children: React.ReactNode }) => React.createElement('div', null, p.children) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg },
  './pipeline-keuze': { PipelineVeld: leeg }, './bijlagen': {}, './herhaal-keuze': { HerhaalKeuze: leeg }, '@/components/admin/adres-invoer': {},
  'next/dynamic': { __esModule: true, default: () => leeg }, '@/app/admin/bellijsten/verstuurde-mails': {}, '@/components/admin/deadline-verschuiven': { DeadlineVerschuiven: leeg },
})
const venster = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { window: { ...venster, matchMedia: () => ({ matches: false, ...venster }) }, document: { ...venster, body: { style: {} } } })
const { ItemVenster } = require('../app/admin/agenda/item-venster') as typeof import('../app/admin/agenda/item-venster')
const { InstellingenPaneel } = require('../app/admin/agenda/extra') as typeof import('../app/admin/agenda/extra')

const IK = 'p-ik', persoon = (id: string, naam: string) => ({ id, naam, actief: true, user_id: `u-${id}` })
const boom = (x: object = {}): any => ({ ik: IK, isAdmin: false, personen: [persoon(IK, 'Ann'), persoon('p-bas', 'Bas'), persoon('p-cis', 'Cis')], zaakvoerders: [], zieIkVan: [], deelIkMet: ['p-bas'], rechten: {}, labels: [], klanten: [], klantKleuren: {}, ...x })
const paneel = (b: any, startTab?: 'beschikbaarheid' | 'abonnement') => open(React.createElement(InstellingenPaneel, { boom: b, startTab, onSluit() {}, onVernieuw() {} } as any))
beforeEach(() => { vragen.length = 0; server.antwoord = () => ({ ok: true }) })

test('mijn agenda delen: iemand erbij houdt wie er al was; niet geladen = niets om aan te tikken', async () => {
  const s = await paneel(boom())
  await s.klik('Cis')
  assert.deepEqual(vragen.map((v) => v.body), [{ actie: 'delen', kijkers: ['p-bas', 'p-cis'] }])
  const stuk = await paneel(boom({ deelIkMet: null }))
  assert.match(stuk.tekst(), /kon niet geladen worden/)
  assert.ok(!stuk.knoppen().some((k) => k === 'Bas' || k === 'Cis'))
})

test('beschikbaarheid: niet geladen = de reden en geen leeg formulier om te bewaren', async () => {
  server.antwoord = () => new Error('De beschikbaarheid kon niet gelezen worden. Probeer het opnieuw.')
  const stuk = await paneel(boom(), 'beschikbaarheid')
  assert.match(stuk.tekst(), /kon niet gelezen worden/)
  assert.ok(!stuk.knoppen().includes('Bewaren'))
  server.antwoord = () => ({ beschikbaarheid: [{ persoon_id: IK, weekdag: 1, van: '09:00', tot: '17:00' }] })
  const s = await paneel(boom(), 'beschikbaarheid')
  assert.deepEqual([s.waarde('ma van'), s.waarde('ma tot'), s.waarde('di van')], ['09:00', '17:00', ''])
  assert.ok(s.knoppen().includes('Bewaren'))
})

test('abonnement: niet geladen = geen "Link maken" (die maakt de link die je al had ongeldig)', async () => {
  server.antwoord = () => new Error('Je links konden niet gelezen worden. Probeer het opnieuw.')
  const stuk = await paneel(boom(), 'abonnement')
  assert.match(stuk.tekst(), /konden niet gelezen worden/)
  assert.ok(!stuk.knoppen().includes('Link maken'))
  server.antwoord = () => ({ links: [{ team: false, created_at: '2026-12-01T10:00:00Z', laatst_gebruikt_op: null }] })
  assert.deepEqual((await paneel(boom(), 'abonnement')).knoppen().slice(-3), ['Nieuwe link', 'Intrekken', 'Link maken'])
})

test('taakvenster: niet gelezen bij welke kaart de taak hoort = geen veld Pipeline (dat bood een tweede kaart aan)', async () => {
  for (const [id, antwoord, staat] of [['t-1', { pipeline: null }, true], ['t-2', {}, false]] as const) {
    server.antwoord = () => ({ item: { id, bron: 'ag', titel: 'Bellen', soort: 'taak', status: 'open', toegewezen: [IK], labels: [], lijst_id: null, client_id: null }, subtaken: [], ouder: null, gemaakt_door: 'Ann', gemaakt_op: '2026-12-20T10:00:00Z', bijlagen: [], docs: [], ...antwoord })
    const s = await open(React.createElement(ItemVenster, { id, boom: boom({ spaces: [], mappen: [], lijsten: [], pipeline: { nieuw: true } }), onSluit() {}, onDoc() {}, onGewijzigd() {}, onVerwijderd() {}, onOpen() {} } as any))
    assert.match(s.tekst(), /Bellen|Deadline/)
    assert.equal(s.tekst().includes('Pipeline'), staat, id)
  }
})
