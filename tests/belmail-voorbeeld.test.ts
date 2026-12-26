// De belmail: het voorbeeld toont de knoppen zoals ze vertrekken. Kon de agenda even niet gelezen worden, dan leest de server
// ze opnieuw bij het versturen, dus Afspraak aanvragen blijft staan. Enkel als er echt geen agenda is, valt de knop weg.
// Uitvoeren: npx tsx --test tests/belmail-voorbeeld.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, server } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { belMailVoorstellen, BEL_MAIL_WEBSITE, KNOP_AFSPRAAK, KNOP_WEBSITE } from '../lib/bellijsten/mail'

const niets = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  window: { ...niets, innerWidth: 1400, location: { origin: 'https://app.test', search: '', pathname: '/admin/bellijsten' }, matchMedia: () => ({ matches: false, ...niets }) },
  document: { ...niets, body: { style: {} }, visibilityState: 'visible' },
})
nep['@/lib/supabase/client'] = { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }
const { MailDialog } = require('../components/admin/mail-composer') as typeof import('../components/admin/mail-composer')

const antwoord = (agenda: object) => ({
  aan: ['jan', 'voorbeeld.test'].join('@'), adresVoorstellen: [], voorstellen: belMailVoorstellen({ voornaam: 'Jan', afzender: { naam: 'An Voorbeeld', telefoon: null } }),
  merk: 'nextgenmedia', van: 'An', agenda, eerder: null, vandaag: 0, max: 60, websites: BEL_MAIL_WEBSITE, knop: KNOP_AFSPRAAK, knop2: KNOP_WEBSITE,
})
/** De knoppen in het voorbeeld van de mail. */
async function knoppen(agenda: object) {
  server.antwoord = (v) => (v.url.includes('/api/admin/bellijsten?mail=') ? antwoord(agenda) : {})
  const s = await open(React.createElement(MailDialog, { context: { type: 'bellijst', leadId: 'l', merk: 'nextgenmedia' }, onClose: () => {} } as never))
  for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 5)); await s.rust() }
  return { knoppen: s.velden().filter((v) => v.type === 'span' && /rounded-full px-4/.test(String(v.props.className))).map((v) => v.tekst.replace(/\s*→\s*$/, '').trim()), geenAgenda: /Er is geen agenda voor afspraken/.test(s.tekst()) }
}

test('met een agenda, of even niet te lezen: Afspraak aanvragen en Website bekijken', async () => {
  const goed = { knoppen: [KNOP_AFSPRAAK, KNOP_WEBSITE], geenAgenda: false }
  assert.deepEqual(await knoppen({ nextgenmedia: { naam: 'An', eigen: true }, nextgensolutions: null }), goed)
  assert.deepEqual(await knoppen({}), goed)
})

test('echt geen agenda: enkel Website bekijken, met de reden', async () => {
  assert.deepEqual(await knoppen({ nextgenmedia: null, nextgensolutions: null }), { knoppen: [KNOP_WEBSITE], geenAgenda: true })
})
