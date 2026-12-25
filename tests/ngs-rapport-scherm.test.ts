// Het auditrapport laadt na elke stap opnieuw. Wat je in een ander veld typte en nog niet bewaarde, blijft staan (25 dec 2026).
// Uitvoeren: npx tsx --test tests/ngs-rapport-scherm.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

nep['@/components/admin/ter-controle'] = { naControleJson: async () => false }
Object.assign(globalThis, { confirm: () => true })
const { RapportVenster } = require('../app/admin/nextgensolutions/rapport') as typeof import('../app/admin/nextgensolutions/rapport')

let deal: any, processen: any[], workflows: any[]
beforeEach(() => {
  vragen.length = 0
  deal = { id: 'd1', bedrijf: 'Voorbeeld', audit_notities: 'Oud', briefing_notities: '', rapport_afgerond_op: null }
  processen = [['p1', 'Offertes', 'w1'], ['p2', 'Facturen', null]].map(([id, naam, workflow_id]) => ({ id, naam, betrokkenen: [{ naam: 'Bediende', uren: 4 }], uren_per_week: 4, workflow_id }))
  workflows = [{ id: 'w1', soort: 'tijd', naam: 'Offertes opmaken', oplossing: null, maat: 'klein', prijs: 3000, prijs_reden: null, interface_of_logboek: false, geschatte_uren: null, marktcheck: null }]
})
server.antwoord = ({ url, body: b }) => {
  if (url.includes('?deal=')) return structuredClone({ deal, processen, workflows, prijzen: STANDAARD_WERKING.prijzen })
  if (b.actie === 'notities') Object.assign(deal, { audit_notities: b.audit_notities, briefing_notities: b.briefing_notities })
  if (b.actie === 'proces.wijzig') { const p = processen.find((x) => x.id === b.id); Object.assign(p, { naam: b.naam ?? p.naam, betrokkenen: b.betrokkenen ?? p.betrokkenen }); workflows[0].prijs = 3600 }
  if (b.actie === 'afronden') deal.rapport_afgerond_op = '2026-12-25T10:00:00Z'
  if (b.actie === 'workflow.wijzig') Object.assign(workflows[0], 'oplossing' in b ? { oplossing: b.oplossing, prijs: Number(b.prijs) } : { prijs: 3000 })
  return { ok: true }
}
const scherm = () => open(React.createElement(RapportVenster, { dealId: 'd1', onSluit: () => {} }))

test('een rij bewaren laat staan wat je in de notities en een andere rij typte', async () => {
  const s = await scherm()
  await s.typ('Oplossing', 'Een generator')
  // De notities bewaren zichzelf bij het verlaten van het veld en laden het rapport opnieuw.
  await s.typ('Notities van de auditdag', 'Nieuwe notities')
  assert.deepEqual([deal.audit_notities, s.waarde('Oplossing'), s.waarde('Notities van de auditdag')], ['Nieuwe notities', 'Een generator', 'Nieuwe notities'])
  await s.typ('Naam van het proces', 'Offertes en bestekken')
  await s.typ('Briefing aan de bouwer', 'Kort')
  assert.equal(s.waarde('Naam van het proces'), 'Offertes en bestekken')
  await s.klik('Bewaren')
  assert.deepEqual([processen[0].naam, s.waarde('Naam van het proces'), s.waarde('Oplossing')], ['Offertes en bestekken', 'Offertes en bestekken', 'Een generator'])
  // De prijs die de app intussen opnieuw uitrekende staat er wel: enkel wat je zelf typte blijft.
  assert.equal(s.waarde('Vaste prijs (excl. btw)'), '3600')
})

test('na Rapport afronden toont het scherm wat er echt in het rapport staat, niet wat je nog niet bewaarde', async () => {
  workflows[0].interface_of_logboek = true; workflows[0].oplossing = 'Koppeling'; processen = processen.slice(0, 1)
  const s = await scherm()
  await s.typ('Vaste prijs (excl. btw)', '3.500')
  await s.typ('Oplossing', 'Portaal met logboek')
  await s.klik('Rapport afronden')
  assert.ok(deal.rapport_afgerond_op)
  assert.deepEqual([s.waarde('Vaste prijs (excl. btw)'), s.waarde('Oplossing')], ['3000', 'Koppeling'])
})
