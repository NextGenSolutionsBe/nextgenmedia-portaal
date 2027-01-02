/**
 * Wat je aan het typen bent, blijft staan als je intussen op een andere knop in hetzelfde venster drukt.
 * Draaien: npx tsx --test tests/zijactie-wist-niets.test.ts
 */
import './hulp-nepdatabank'
import { open, server, vragen, meldingen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { ProjectVenster } from '../app/admin/nextgensolutions/levering/project-venster'
import { ClientCms } from '../app/admin/clients/[id]/client-cms'
import { BRIEFING_VELDEN, type Briefing } from '../lib/ngs/levering'

const leeg = Object.fromEntries(BRIEFING_VELDEN.map((v) => [v.key, ''])) as Briefing
const [een, twee] = BRIEFING_VELDEN
const posts = () => vragen.filter((v) => v.body)

beforeEach(() => { vragen.length = 0; meldingen.length = 0 })

test('briefing: de fase veranderen wist niet wat je typte, en bewaren stuurt enkel jouw veld', async () => {
  const project = { id: 'p1', deal_id: 'd1', client_id: null, titel: 'Proefproject', fase: 'briefing', fase_sinds: null, verantwoordelijke: null, briefing: { ...leeg, [twee.key]: 'van een collega' }, briefing_bevestigd_op: null, briefing_bevestigd_door: null, acties: [], review_dag: null, review_uur: null, review_reeks_id: null }
  let faal = false
  server.antwoord = (v) => {
    if (v.body?.actie === 'project.fase') { project.fase = v.body.naar; return {} }
    if (v.body?.actie === 'project.wijzig') { project.briefing = { ...project.briefing, ...v.body.briefing, [een.key]: v.body.briefing[een.key].trim() }; return {} }
    if (faal) return new Error('De databank reageert even niet.')
    if (v.url.includes('workflows=')) return new Error('geen workflows')
    return { project: { ...project, briefing: { ...project.briefing } }, stories: [], care: [], bedrijf: null, rapport: null, contracten: [], opleveringen: [] }
  }
  let dicht = 0
  const s = await open(createElement(ProjectVenster, { id: 'p1', onSluit: () => { dicht++ }, onVernieuw: () => {} }))
  const veld = `${een.label}${een.verplicht ? ' *' : ''}`
  await s.typ(veld, 'Offertes automatisch opmaken ')
  await s.klik('User stories')
  assert.equal(project.fase, 'user_stories')
  assert.equal(s.waarde(veld), 'Offertes automatisch opmaken ')
  // Verversen lukt even niet: het venster blijft open en de tekst staat er nog.
  faal = true
  await s.klik('Briefing')
  assert.equal(dicht, 0)
  assert.equal(s.waarde(veld), 'Offertes automatisch opmaken ')
  faal = false
  vragen.length = 0
  await s.klik('Bewaren')
  assert.deepEqual(posts()[0].body.briefing, { [een.key]: 'Offertes automatisch opmaken ' })
  assert.equal(s.waarde(veld), 'Offertes automatisch opmaken')
  assert.equal(project.briefing[twee.key], 'van een collega')
})

const cms = { platform: 'framer', adminUrl: '', projectUrl: 'https://framer.test/p', hasApiKey: true, cmsEnabled: true, configured: true, maintenance: { included: true, startDate: '2026-01-01', months: 12, status: { active: true, endDate: null, daysLeft: null, expired: false, expiringSoon: false, label: '' }, pakketten: [] }, collections: [] }

test('website: de CMS ophalen wist niet wat je aan het invullen was', async () => {
  server.antwoord = (v) => (v.url.endsWith('/analyze') ? { summary: { collections: 1, items: 2 } } : cms)
  const s = await open(createElement(ClientCms, { clientId: 'k1' }))
  await s.typ('Projectlink of project-ID', 'https://framer.test/nieuw')
  await s.klik(s.knoppen().find((k) => /ophalen|vernieuwen/i.test(String(k))) as string)
  assert.ok(vragen.some((v) => v.url.endsWith('/analyze')), 'de CMS werd niet opgehaald')
  assert.equal(s.waarde('Projectlink of project-ID'), 'https://framer.test/nieuw')
})

test('website: niet geladen toont nooit een leeg formulier dat alles kan wissen', async () => {
  server.antwoord = () => new Error('De databank reageert even niet.')
  const s = await open(createElement(ClientCms, { clientId: 'k1' }))
  assert.match(s.tekst(), /kon niet geladen worden/)
  assert.ok(!s.knoppen().some((k) => /opslaan|bewaren/i.test(String(k))))
  server.antwoord = () => cms
  await s.klik('Opnieuw proberen')
  assert.equal(s.waarde('Projectlink of project-ID'), 'https://framer.test/p')
})
