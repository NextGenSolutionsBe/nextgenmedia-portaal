/**
 * Een venster stuurt enkel wat je zelf veranderde: wat een collega intussen aanpaste, blijft staan.
 * Draaien: npx tsx --test tests/enkel-gewijzigd.test.ts
 */
/* eslint-disable @typescript-eslint/no-require-imports */
import { nep, open, server, vragen } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { enkelGewijzigd } from '../lib/enkel-gewijzigd'

test('enkel de velden die anders zijn dan bij het openen', () => {
  const begin = { naam: 'Bakkerij', notitie: null as string | null, bedrag: 5000, diensten: ['social'], adres: { straat: 'Kerkstraat 1' } }
  assert.deepEqual(enkelGewijzigd({ ...begin }, begin), {})
  assert.deepEqual(enkelGewijzigd({ ...begin, notitie: 'Belt vrijdag' }, begin), { notitie: 'Belt vrijdag' })
  assert.deepEqual(enkelGewijzigd({ ...begin, diensten: ['social', 'website'], adres: { straat: 'Kerkstraat 2' } }, begin), { diensten: ['social', 'website'], adres: { straat: 'Kerkstraat 2' } })
})

test('leegmaken is een wijziging, nooit ingevuld is er geen', () => {
  const begin: { notitie: string | null; telefoon?: string | null; bedrag: number | null } = { notitie: 'Oud', bedrag: 0 }
  assert.deepEqual(enkelGewijzigd({ notitie: null, telefoon: null, bedrag: 0 }, begin), { notitie: null })
  assert.deepEqual(enkelGewijzigd({ notitie: 'Oud', bedrag: null }, begin), { bedrag: null }) // nul is niet hetzelfde als leeg
})

test('een maandreeks: enkel het veld dat je aanpaste gaat mee, ook als er lege velden zijn', async () => {
  nep['@/app/admin/instellingen/ui'] = { INP: '', Dialoog: (p: { children: unknown }) => p.children }
  const { ReeksBewerken } = require('../app/admin/invoices/planner/reeks-bewerken') as typeof import('../app/admin/invoices/planner/reeks-bewerken')
  const reeks = { id: 'r', client_id: 'k', contract_id: null, service_slug: null, description: 'Beheer', amount_excl: 595, vat_pct: 21, start_month: '2027-01', end_month: '2027-06-01', invoice_day: null, verantwoordelijke: null, payment_term_days: null, deleted_at: null }
  server.antwoord = () => ({ reeks, uitgevoerd: 0, klanten: [], contracten: [] })
  for (const [veld, tekst, stuurt] of [['bv. Bram R', 'Marco', { verantwoordelijke: 'Marco' }], ['bv. Sociale media ma', 'Beheer en ads', { description: 'Beheer en ads' }]] as const) {
    const s = await open(h(ReeksBewerken, { recurringId: 'r', onSluit: () => {}, onKlaar: () => {} }))
    const naam = String(s.velden().find((x) => String(x.props.placeholder ?? '').startsWith(veld))?.props.placeholder)
    await s.typ(naam, tekst); await s.klik('Bewaren')
    assert.deepEqual(vragen.at(-1)?.body, stuurt)
  }
})
