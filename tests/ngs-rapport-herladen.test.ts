// Het auditrapport laadt na elke stap opnieuw. Lukt dat niet of komt het antwoord laat, dan blijft staan wat je typte en gaat
// er nooit oudere tekst naar de server. En wat je niet zelf typte, gaat niet mee: daar kan een collega aan bezig zijn.
// Uitvoeren: npx tsx --test tests/ngs-rapport-herladen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

nep['@/components/admin/ter-controle'] = { naControleJson: async () => false }
const { RapportVenster } = require('../app/admin/nextgensolutions/rapport') as typeof import('../app/admin/nextgensolutions/rapport')

const AUDIT = 'Notities van de auditdag', BRIEFING = 'Briefing aan de bouwer', PROCES = 'Naam van het proces', PRIJS = 'Vaste prijs (excl. btw)'
const GEWEIGERD = () => new Error('Er ging iets mis. Probeer het opnieuw.'), GEEN_VERBINDING = () => { throw new TypeError('fetch failed') }
const gewoon = () => structuredClone({ deal, processen, workflows, prijzen: STANDAARD_WERKING.prijzen })
let deal: any, processen: any[], workflows: any[], lees: () => unknown
const begin = () => {
  vragen.length = 0; meldingen.length = 0; lees = gewoon
  deal = { id: 'd1', bedrijf: 'Voorbeeld', audit_notities: 'Oud', briefing_notities: null, rapport_afgerond_op: null }
  processen = [{ id: 'p1', naam: 'Offertes', betrokkenen: [{ naam: 'Bediende', uren: 4 }], uren_per_week: 4, workflow_id: 'w1' }]
  workflows = [{ id: 'w1', soort: 'tijd', naam: 'Offertes opmaken', oplossing: 'Koppeling', maat: 'klein', prijs: 3000, prijs_reden: null, interface_of_logboek: true, geschatte_uren: null, marktcheck: null }]
}
beforeEach(begin)
server.antwoord = ({ url, body: b }) => {
  if (url.includes('?deal=')) return lees()
  // Zoals de server: enkel wat meekomt, wordt geschreven.
  if (b.actie === 'notities') for (const k of ['audit_notities', 'briefing_notities']) if (b[k] !== undefined) deal[k] = b[k]
  if (b.actie === 'proces.wijzig') Object.assign(processen[0], { naam: b.naam ?? processen[0].naam, betrokkenen: b.betrokkenen ?? processen[0].betrokkenen })
  if (b.actie === 'proces.nieuw') processen.push({ id: `p${processen.length + 1}`, naam: b.naam, betrokkenen: b.betrokkenen, uren_per_week: 0, workflow_id: null })
  if (b.actie === 'workflow.wijzig') {
    if (b.oplossing !== undefined) workflows[0].oplossing = b.oplossing
    if (b.prijs !== undefined) Object.assign(workflows[0], b.prijs === null ? { prijs: 3000, prijs_reden: null } : { prijs: Number(b.prijs), prijs_reden: b.prijs_reden || null })
  }
  if (b.actie === 'voorstel') return { voorstel: [] }
  return { ok: true }
}
const scherm = () => open(React.createElement(RapportVenster, { dealId: 'd1', onSluit: () => {} }))
/** Wat er van de notities naar de server ging. */
const verstuurd = () => vragen.splice(0).filter((v) => v.body).map(({ body: { actie, audit_notities: audit, briefing_notities: briefing } }) => ({ actie, ...(audit === undefined ? {} : { audit }), ...(briefing === undefined ? {} : { briefing }) }))

test('bewaard maar het herladen lukt niet: wat je typte blijft staan, ook na de volgende stap', async () => {
  for (const [hoe, mislukt] of [['geweigerd', GEWEIGERD], ['geen verbinding', GEEN_VERBINDING]] as const) {
    begin()
    const s = await scherm()
    lees = mislukt
    await s.typ(AUDIT, 'Een uur aan notities')
    assert.deepEqual([deal.audit_notities, s.waarde(AUDIT)], ['Een uur aan notities', 'Een uur aan notities'], hoe)
    lees = gewoon
    await s.typ(BRIEFING, 'Kort')
    assert.deepEqual([deal.audit_notities, deal.briefing_notities, s.waarde(AUDIT), s.waarde(BRIEFING)], ['Een uur aan notities', 'Kort', 'Een uur aan notities', 'Kort'], hoe)

    await s.typ(PROCES, 'Offertes en bestekken')
    lees = mislukt
    await s.klik('Bewaren')
    assert.deepEqual([processen[0].naam, s.waarde(PROCES)], ['Offertes en bestekken', 'Offertes en bestekken'], hoe)
    lees = gewoon
    await s.klik('Bewaren')

    await s.typ('Oplossing', 'Portaal met logboek')
    await s.typ(PRIJS, '3600')
    lees = mislukt
    await s.klik('Bewaren')
    assert.deepEqual([workflows[0].oplossing, workflows[0].prijs, s.waarde('Oplossing'), s.waarde(PRIJS)], ['Portaal met logboek', 3600, 'Portaal met logboek', '3600'], hoe)
  }
})

test('terug naar de formule maar het herladen lukt niet: de volgende Bewaren zet de vorige prijs niet terug', async () => {
  Object.assign(workflows[0], { prijs: 2600, prijs_reden: 'Afgesproken op de auditdag' })
  const s = await scherm()
  lees = GEWEIGERD
  await s.klik('Terug naar de formule')
  lees = gewoon
  await s.klik('Bewaren')
  assert.deepEqual([workflows[0].prijs, workflows[0].prijs_reden, s.waarde(PRIJS)], [3000, null, '3000'])
})

test('een nieuw proces dat bewaard is, komt er geen tweede keer bij als het herladen niet lukt', async () => {
  for (const mislukt of [GEWEIGERD, GEEN_VERBINDING]) {
    begin(); processen = []; workflows = []
    const s = await scherm()
    await s.typ(PROCES, 'Facturen')
    lees = mislukt
    await s.klik('Toevoegen')
    assert.deepEqual([processen.length, s.waarde(PROCES)], [1, ''], 'het formulier is leeg: het proces staat op de server')
    assert.deepEqual(meldingen, ['fout: Bewaard, maar het scherm is nog niet vernieuwd.'], 'en er staat dat het bewaard is')
  }
})

test('niet bewaard of het rapport zelf niet te laden: dan staat er wat er misging', async () => {
  const gewone = server.antwoord
  const s = await scherm()
  await s.typ(PROCES, 'Offertes en bestekken')
  server.antwoord = GEWEIGERD
  try {
    await s.klik('Bewaren')
    await scherm()
  } finally { server.antwoord = gewone }
  assert.deepEqual(meldingen, Array(2).fill('fout: Er ging iets mis. Probeer het opnieuw.'))
  assert.equal(s.waarde(PROCES), 'Offertes en bestekken')
})

test('enkel wat je zelf typte gaat naar de server: een klik in een veld wist nooit wat een collega schreef', async () => {
  const jij = await scherm(), collega = await scherm()
  const notities = 'Offertes: 6 uur per week, facturen: 4 uur per week'
  await collega.typ(AUDIT, notities)
  assert.deepEqual(verstuurd(), [{ actie: 'notities', audit: notities }])
  await jij.typErachter(AUDIT, '')
  await jij.typErachter(BRIEFING, '')
  assert.deepEqual(verstuurd(), [], 'niets getypt, niets bewaard')
  await jij.typ(BRIEFING, 'Kort')
  assert.deepEqual(verstuurd(), [{ actie: 'notities', briefing: 'Kort' }])
  assert.deepEqual([deal.audit_notities, deal.briefing_notities], [notities, 'Kort'])
  assert.equal(jij.waarde(AUDIT), notities, 'en je ziet nu ook wat je collega schreef')

  await jij.klik('Eerste versie voorstellen')
  assert.deepEqual(verstuurd(), [{ actie: 'voorstel', audit: notities, briefing: 'Kort' }])
})

test('een laat antwoord zet geen oudere tekst terug, ook niet als de latere lading niet lukte', async () => {
  for (const tweede of [gewoon, GEWEIGERD]) {
    begin()
    const s = await scherm()
    // Het herladen na de eerste stap las meteen, maar het antwoord blijft hangen.
    let laat = () => {}
    lees = () => { const toen = gewoon(); lees = tweede; return new Promise((klaar) => { laat = () => klaar(toen) }) }
    const eerste = s.typ(AUDIT, 'Audit')
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r))
    await s.typ(BRIEFING, 'Bouw eerst de koppeling')
    lees = gewoon
    laat(); await eerste; await s.rust()
    assert.deepEqual([s.waarde(AUDIT), s.waarde(BRIEFING)], ['Audit', 'Bouw eerst de koppeling'])
    await s.typErachter(AUDIT, '.')
    assert.deepEqual([deal.audit_notities, deal.briefing_notities, s.waarde(BRIEFING)], ['Audit.', 'Bouw eerst de koppeling', 'Bouw eerst de koppeling'])
  }
})
