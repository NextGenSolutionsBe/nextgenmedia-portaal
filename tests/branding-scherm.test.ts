// Het blok Brandingtraject: lukt het laden niet, dan zegt het dat, met Opnieuw proberen. Wat er al stond blijft staan;
// "geen brandingpakket" staat er enkel als er echt geen is.
// Uitvoeren: npx tsx --test tests/branding-scherm.test.ts
import { open, server, vragen } from './hulp-scherm'
import * as React from 'react'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const { BrandingTraject, BrandingKoppelen } = require('../components/admin/branding-traject') as typeof import('../components/admin/branding-traject')

/** Hoe een lezing nu afloopt: gewoon, met deze status, of zonder verbinding. */
let leest: 'gewoon' | 'geen verbinding' | number = 'gewoon'
const gewoon = globalThis.fetch
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (leest === 'gewoon' || init?.body) return gewoon(url, init)
  if (leest === 'geen verbinding') throw new TypeError('fetch failed')
  return Response.json({ error: 'Er ging iets mis. Probeer het opnieuw.' }, { status: leest })
}) as typeof fetch

let betaald = false
const traject = () => ({
  offerte: { id: 'o1', nummer: 'OF-2026-020', titel: 'Branding', clientId: 'k1', klant: 'Garage', aanvaardOp: '2026-12-01' },
  pakket: { key: 'basis', naam: 'Basis', revisies: 2, doorlooptijd: '4 weken', weken_tot: 4 }, bedrag: 1950, schema: '50/50',
  facturen: [{ id: 'f1', factuur_id: 'f1', titel: 'Branding: voorschot', bedrag: 975, moment: 'start', status: 'verstuurd', betaald, betaald_op: betaald ? '2026-12-05' : null, wacht_op: null }],
  stappen: [{ key: 'voorschot', label: 'Voorschot betaald', klaar: betaald, uitleg: betaald ? null : 'Zet het voorschot op ontvangen.' }],
  start: null, opleveringen: [], vertraging: { dagen: 0, rondes: [] }, verwacht: null, intake: { sjabloon: false, verstuurd: false, formulieren: '/x' },
  extraRonde: 100, feedbackWerkdagen: 5, bevestigd: true,
})
beforeEach(() => {
  leest = 'gewoon'; betaald = false; vragen.length = 0
  server.antwoord = ({ body }) => { if (body) { betaald = true; return { ok: true } } return { traject: traject(), mag_betaling: true } }
})
const GEEN_PAKKET = /Geen aanvaard brandingpakket/, OPNIEUW = 'Opnieuw proberen'
const blok = () => open(React.createElement(BrandingTraject, { offerteId: 'o1' }))

test('voorschot aangeduid maar het herladen lukt niet: het traject blijft staan en je kan opnieuw proberen', async () => {
  for (const status of [500, 503, 403, 'geen verbinding'] as const) {
    leest = 'gewoon'; betaald = false
    const s = await blok()
    leest = status
    await s.klik('Voorschot ontvangen')
    assert.equal(betaald, true)
    assert.match(s.tekst(), /Het traject kon niet opnieuw geladen worden.*Branding Basis/, String(status))
    assert.doesNotMatch(s.tekst(), GEEN_PAKKET, String(status))
    leest = 'gewoon'
    await s.klik(OPNIEUW)
    assert.doesNotMatch(s.tekst(), /kon niet/)
    assert.ok(s.knoppen().includes('Aanpassen'), 'nu staat er dat het voorschot binnen is')
  }
})

test('meteen niet te laden: een fout met Opnieuw proberen, geen "geen brandingpakket"', async () => {
  for (const status of [500, 'geen verbinding'] as const) {
    leest = status
    const s = await blok()
    assert.equal(s.tekst(), 'Het traject kon niet geladen worden. Opnieuw proberen', String(status))
    leest = 'gewoon'
    await s.klik(OPNIEUW)
    assert.match(s.tekst(), /^Branding Basis/)
  }
})

test('er is er echt geen: 404 bij Offertes, een leeg traject bij Opleveringen', async () => {
  leest = 404
  assert.match((await blok()).tekst(), GEEN_PAKKET)
  leest = 'gewoon'
  server.antwoord = () => ({ traject: null, mag_betaling: false })
  assert.match((await blok()).tekst(), GEEN_PAKKET)
})

test('een oplevering koppelen: niet te laden zegt het blok, en een laat antwoord van een andere klant telt niet', async () => {
  let klaarA: (v: unknown) => void = () => {}
  const van = (naam: string) => ({ trajecten: [{ offerteId: naam, nummer: null, titel: 'Branding', key: 'basis', naam, revisies: 2, bedrag: 1950, aanvaardOp: '2026-12-01' }] })
  server.antwoord = ({ url }) => (url.endsWith('client=a') ? new Promise((klaar) => { klaarA = klaar }) : van('van B'))
  const Kiezer = () => {
    const [klant, zet] = React.useState('a')
    return React.createElement('div', null, React.createElement('button', { onClick: () => zet('b') }, 'Klant B'), React.createElement(BrandingKoppelen, { clientId: klant, offerteId: null, fase: null, onChange: () => {} }))
  }
  const s = await open(React.createElement(Kiezer))
  await s.klik('Klant B')
  klaarA(van('van A'))
  await s.rust()
  assert.match(s.tekst(), /van B/)
  assert.doesNotMatch(s.tekst(), /van A/)

  const koppelen = () => open(React.createElement(BrandingKoppelen, { clientId: 'b', offerteId: null, fase: null, onChange: () => {} }))
  for (const status of [500, 'geen verbinding'] as const) {
    leest = status
    const k = await koppelen()
    assert.match(k.tekst(), /De brandingtrajecten van deze klant konden niet geladen worden/, String(status))
    leest = 'gewoon'
    await k.klik(OPNIEUW)
    assert.match(k.tekst(), /van B/)
  }
  // Geen toegang, of een klant zonder branding: er staat niets, zoals altijd.
  leest = 403
  assert.equal((await koppelen()).tekst(), '')
  leest = 'gewoon'
  server.antwoord = () => ({ trajecten: [] })
  assert.equal((await koppelen()).tekst(), '')
})
