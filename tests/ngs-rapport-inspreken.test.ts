// Auditrapport: typen en meteen daarna inspreken. Het verlaten van het veld bewaart en herlaadt terwijl de microfoon al loopt;
// zowel wat je typte als wat je insprak blijft staan. Uitvoeren: npx tsx --test tests/ngs-rapport-inspreken.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, server } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

nep['@/components/admin/ter-controle'] = { naControleJson: async () => false }
delete (nep as any)['@/components/admin/dicteer-knop'] // de echte microfoonknop
let herkenner: any
class Spraak { lang = ''; continuous = true; interimResults = true; maxAlternatives = 1; onresult: any; onerror: any; onend: any; constructor() { herkenner = this } start() {} stop() { this.onend?.() } abort() {} } // eslint-disable-line @typescript-eslint/no-this-alias
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {}, SpeechRecognition: Spraak }, confirm: () => true })
const { RapportVenster } = require('../app/admin/nextgensolutions/rapport') as typeof import('../app/admin/nextgensolutions/rapport')

const deal: any = { id: 'd1', bedrijf: 'Voorbeeld', audit_notities: 'Notities van gisteren.', briefing_notities: '', rapport_afgerond_op: null }
let wacht: (() => void)[] = []
server.antwoord = ({ url, body: b }) => {
  if (url.includes('dicteren')) return { tekst: 'De facturen duren 3 uur per week.', opgekuist: true }
  if (url.includes('?deal=')) return structuredClone({ deal, processen: [], workflows: [], prijzen: STANDAARD_WERKING.prijzen })
  // Bewaren duurt even: het is nog bezig als je op de microfoon klikt.
  if (b.actie === 'notities') return new Promise((ok) => wacht.push(() => { Object.assign(deal, { audit_notities: b.audit_notities, briefing_notities: b.briefing_notities }); ok({ ok: true }) }))
  return { ok: true }
}
const bezig = async () => { for (let i = 0; i < 400 && !wacht.length; i++) await new Promise((r) => setTimeout(r, 5)) }
const laatDoor = () => wacht.splice(0).forEach((f) => f())
const VELD = 'Notities van de auditdag'

test('typen en meteen inspreken: beide blijven staan, op het scherm en op de server', async () => {
  const s = await open(React.createElement(RapportVenster, { dealId: 'd1', onSluit: () => {} }))
  const typen = s.typErachter(VELD, ' Gesprek met de zaakvoerder: planning gebeurt op papier.')
  await bezig(); await s.klik('Notitie inspreken')
  laatDoor(); await typen; await new Promise((r) => setTimeout(r, 30)); await s.rust()
  herkenner.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'de facturen duren drie uur per week' } }] }); await s.rust()
  await s.klik('Stoppen met inspreken'); await s.rust()
  const alles = /^Notities van gisteren\. Gesprek met de zaakvoerder: planning gebeurt op papier\.\s+De facturen duren 3 uur per week\.$/
  assert.match(String(s.waarde(VELD)), alles)
  const blur = s.typErachter('Briefing aan de bouwer', 'Kort'); await bezig(); laatDoor(); await blur
  assert.match(deal.audit_notities, alles)
})
