// Twee mensen in hetzelfde auditrapport, elk in een venster dat al openstond: wie een rij bewaart, stuurt enkel wat hij
// zelf typte. Het echte scherm met de echte server erachter. Uitvoeren: npx tsx --test tests/ngs-rapport-twee-vensters.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { meldingen, nep, open, server } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

nep['@/lib/instellingen/laden'] = { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }) }
nep['@/components/admin/ter-controle'] = { naControleJson: async () => false }
const { laadRapport, rapportActie } = require('../lib/ngs/audit-server') as typeof import('../lib/ngs/audit-server')
const { RapportVenster } = require('../app/admin/nextgensolutions/rapport') as typeof import('../app/admin/nextgensolutions/rapport')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DEAL = id(1), OPLOSSING = 'Koppeling met het boekhoudpakket, met een logboek per offerte', PRIJS = 'Vaste prijs (excl. btw)'
const uren = (n: number) => ({ betrokkenen: [{ naam: 'Bediende', uren: n }], uren_per_week: n })
let db: any
const proces = () => db.tabellen.ngs_audit_processen[0], workflow = () => db.tabellen.ngs_workflows[0]
beforeEach(() => {
  meldingen.length = 0
  db = nepDatabank({
    ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', fase: 'audit', rapport_afgerond_op: null }],
    ngs_audit_processen: [{ id: id(2), deal_id: DEAL, naam: 'Offertes', ...uren(4), workflow_id: id(3), volgorde: 1 }],
    ngs_workflows: [{ id: id(3), deal_id: DEAL, soort: 'tijd', naam: 'Offertes opmaken', oplossing: null, maat: 'klein', prijs: 3350, prijs_reden: null, interface_of_logboek: false, volgorde: 1 }],
  })
})
server.antwoord = ({ url, body }) => (url.includes('?deal=') ? laadRapport(db, DEAL) : rapportActie(db, body, null)).catch((e: Error) => e)
const venster = () => open(React.createElement(RapportVenster, { dealId: DEAL, onSluit: () => {} }))

test('dezelfde workflow: de oplossing van de ene en de prijs van de andere blijven allebei staan', async () => {
  const jij = await venster(), collega = await venster()
  await jij.typ('Oplossing', OPLOSSING)
  await jij.klik('Bewaren')
  // Buiten de vork: de prijs gaat samen met zijn reden.
  await collega.typ(PRIJS, '2.000')
  await collega.typ('Waarom buiten de vork?', 'Afgesproken op de auditdag')
  await collega.klik('Bewaren')
  assert.equal(workflow().oplossing, OPLOSSING)
  // En omgekeerd: in jouw venster staat nog de vorige prijs.
  assert.equal(jij.waarde(PRIJS), '3350')
  await jij.typ('Naam van de workflow', 'Offertes en bestekken')
  await jij.klik('Bewaren')
  const { naam, oplossing, prijs, prijs_reden } = workflow()
  assert.deepEqual([naam, oplossing, prijs, prijs_reden], ['Offertes en bestekken', OPLOSSING, 2000, 'Afgesproken op de auditdag'])
  assert.deepEqual([jij.waarde(PRIJS), collega.waarde('Oplossing')], ['2000', OPLOSSING], 'en je ziet wat de andere deed')
})

test('hetzelfde proces: de uren van de ene en de naam van de andere blijven allebei staan, met de prijs van die uren', async () => {
  const jij = await venster(), collega = await venster()
  await jij.typ('Uren per week', '8')
  await jij.klik('Bewaren')
  await collega.typ('Naam van het proces', 'Offertes en bestekken')
  await collega.klik('Bewaren')
  assert.deepEqual([proces().naam, proces().uren_per_week, workflow().maat, workflow().prijs], ['Offertes en bestekken', 8, 'middel', 6700])
})

test('project zonder tijdswinst: de gekozen prijs blijft staan tot iemand hem aanpast of leegmaakt', async () => {
  db.tabellen.ngs_audit_processen = []
  Object.assign(workflow(), { soort: 'andere_waarde', maat: null, prijs: null, geschatte_uren: 10 })
  const jij = await venster(), collega = await venster()
  await collega.typ(PRIJS, '4.000')
  await collega.klik('Bewaren')
  await jij.typ('Marktcheck', 'Elders rond de 5.000')
  await jij.typ('Geschatte uren werk', '20')
  await jij.klik('Bewaren')
  assert.deepEqual([workflow().prijs, workflow().marktcheck, workflow().geschatte_uren], [4000, 'Elders rond de 5.000', 20])
  await jij.typ(PRIJS, '')
  await jij.klik('Bewaren')
  assert.equal(workflow().prijs, 20 * STANDAARD_WERKING.prijzen.andere_uurprijs, 'leeg = de formule')
})

test('Bewaren zonder iets te typen: nog geen prijs is de formule, en onder het minimum kan het niet, zoals altijd', async () => {
  Object.assign(workflow(), { maat: null, prijs: null })
  const s = await venster()
  await s.klik('Bewaren')
  assert.deepEqual([workflow().maat, workflow().prijs, s.waarde(PRIJS)], ['klein', 3350, '3350'])
  Object.assign(proces(), uren(2))
  await s.typ('Oplossing', OPLOSSING)
  await s.klik('Bewaren')
  assert.deepEqual([workflow().oplossing, meldingen], [null, ['Bewaard.', 'fout: Minder dan 3 uur per week: bundel met een ander proces.']])
})
