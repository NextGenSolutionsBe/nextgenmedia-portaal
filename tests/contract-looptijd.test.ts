// Looptijdstatus van contracten: los van de ondertekening, met categorieën
// die elkaar niet tegenspreken (stopgezet verschijnt nooit bij opvolging).
//
//   npx tsx tests/contract-looptijd.test.ts

import assert from 'node:assert/strict'
import {
  looptijdVan, nogTeOndertekenen, opvolgRedenen, opvolgingNodig, inCategorie, telCategorieen,
  verdeling, verdelingTekst, valideerWijziging, laatsteMaand, type LooptijdContract,
} from '../lib/contracten/looptijd'
import { itemsUitReeks } from '../lib/contracten/aflettering'

let n = 0
const test = (naam: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${naam}`) }
const NU = new Date('2026-09-23T12:00:00Z')

const c = (over: Partial<LooptijdContract> = {}): LooptijdContract => ({
  status: 'signed', looptijd_status: 'lopend', client_id: 'k1', start_date: '2026-06-01', end_date: null,
  sent_at: '2026-06-01T10:00:00Z', created_at: '2026-06-01T09:00:00Z', heeftPdf: true, ...over,
})

console.log('\nContracten — looptijdstatus\n')

test('1. Zonder of met onbekende status → lopend', () => {
  assert.equal(looptijdVan(null), 'lopend')
  assert.equal(looptijdVan(''), 'lopend')
  assert.equal(looptijdVan('onzin'), 'lopend')
  assert.equal(looptijdVan('Stopgezet'), 'stopgezet')
})

test('2. Lopend kan niet-ondertekend zijn (statussen staan los)', () => {
  const x = c({ status: 'sent', looptijd_status: 'lopend' })
  assert.equal(inCategorie(x, 'lopend', NU), true)
  assert.equal(nogTeOndertekenen(x), true)
})

test('3. Nog te ondertekenen sluit afgerond, stopgezet en verlopen uit', () => {
  for (const l of ['afgerond', 'stopgezet', 'verlopen']) assert.equal(nogTeOndertekenen(c({ status: 'sent', looptijd_status: l })), false, l)
  assert.equal(nogTeOndertekenen(c({ status: 'signed' })), false)
  assert.equal(nogTeOndertekenen(c({ status: 'cancelled' })), false)
  assert.equal(nogTeOndertekenen(c({ status: 'draft' })), true)
})

test('4. Stopgezette contracten verschijnen nooit bij opvolging', () => {
  const x = c({ status: 'sent', looptijd_status: 'stopgezet', start_date: null, client_id: null, end_date: '2026-09-25' })
  assert.deepEqual(opvolgRedenen(x, NU), [])
  assert.equal(opvolgingNodig(x, NU), false)
})

test('5. Opvolging enkel bij een contract dat nog niet ondertekend is', () => {
  assert.ok(opvolgRedenen(c({ status: 'sent', sent_at: '2026-09-20T00:00:00Z' }), NU).includes('Nog niet ondertekend'))
  assert.ok(opvolgRedenen(c({ status: 'viewed', sent_at: '2026-09-01T00:00:00Z' }), NU).some((r) => r.startsWith('Handtekening blijft uit')))
  assert.ok(opvolgRedenen(c({ status: 'sent', end_date: '2026-10-10' }), NU).some((r) => r.startsWith('Einddatum over')))
  assert.ok(opvolgRedenen(c({ status: 'sent', client_id: null, heeftPdf: false }), NU).includes('Ontbrekend: klant, document'))
  // Ondertekend: nooit opvolging, ook niet zonder startdatum of met een einddatum die (bijna) voorbij is.
  assert.deepEqual(opvolgRedenen(c(), NU), [])
  assert.deepEqual(opvolgRedenen(c({ start_date: null }), NU), [])
  assert.deepEqual(opvolgRedenen(c({ end_date: '2026-09-01' }), NU), [])
  assert.deepEqual(opvolgRedenen(c({ end_date: '2026-10-10' }), NU), [])
  // Een ontbrekende startdatum is nooit een reden, ook niet bij een niet-ondertekend contract.
  assert.ok(!opvolgRedenen(c({ status: 'sent', start_date: null }), NU).some((r) => r.includes('startdatum')))
})

test('6. Aantallen per categorie kloppen en volgen een statuswijziging', () => {
  const lijst = [
    c({ looptijd_status: 'lopend' }),
    c({ looptijd_status: 'lopend', status: 'sent' }),
    c({ looptijd_status: 'afgerond' }),
    c({ looptijd_status: 'stopgezet', status: 'sent' }),
    c({ looptijd_status: 'verlopen' }),
  ]
  const t = telCategorieen(lijst, NU)
  assert.equal(t.alle, 5)
  assert.equal(t.lopend, 2)
  assert.equal(t.afgerond, 1)
  assert.equal(t.stopgezet, 1)
  assert.equal(t.verlopen, 1)
  assert.equal(t.te_ondertekenen, 1)
  assert.equal(t.opvolging, 1)
  lijst[1].looptijd_status = 'stopgezet'
  const na = telCategorieen(lijst, NU)
  assert.equal(na.lopend, 1)
  assert.equal(na.stopgezet, 2)
  assert.equal(na.te_ondertekenen, 0)
  assert.equal(na.opvolging, 0)
})

test('7. Verdeling per klantmap + leesbare tekst', () => {
  const v = verdeling([c(), c(), c({ looptijd_status: 'afgerond' }), c({ looptijd_status: 'stopgezet' })])
  assert.deepEqual(v, { lopend: 2, afgerond: 1, stopgezet: 1, verlopen: 0 })
  assert.equal(verdelingTekst(v), '2 lopend · 1 afgerond · 1 stopgezet')
})

test('8. Statuswijziging: validatie, en stopdatum/reden enkel bij stopgezet', () => {
  assert.equal(valideerWijziging({ looptijd_status: 'gepauzeerd' }).ok, false)
  const s = valideerWijziging({ looptijd_status: 'stopgezet', stop_datum: '2026-09-30', stop_reden: ' klant stopt ' })
  assert.ok(s.ok && s.stopDatum === '2026-09-30' && s.stopReden === 'klant stopt')
  const l = valideerWijziging({ looptijd_status: 'afgerond', stop_datum: '2026-09-30', stop_reden: 'x' })
  assert.ok(l.ok && l.stopDatum === null && l.stopReden === null)
  assert.equal(valideerWijziging({ looptijd_status: 'stopgezet', stop_datum: '30/09/2026' }).ok, false)
  const leeg = valideerWijziging({ looptijd_status: 'stopgezet' })
  assert.ok(leeg.ok && leeg.stopDatum === null && leeg.stopReden === null)
})

test('9. De laatste maand van de looptijd: de einddatum is de eerste dag erna', () => {
  const laatste = (start_date: string | null, end_date: string | null) => laatsteMaand({ start_date, end_date })
  assert.equal(laatste('2026-10-01', '2027-10-01'), '2027-09')
  assert.equal(laatste('2026-10-01', '2027-01-01'), '2026-12')
  assert.equal(laatste('2026-10-15', '2027-10-15'), '2027-09', '12 maanden vanaf de 15de')
  assert.equal(laatste('2026-10-01', '2027-09-30'), '2027-09', 'de laatste dag zelf ingevuld')
  assert.equal(laatste(null, '2027-01-01'), '2026-12')
  assert.equal(laatste('2026-10-01', null), null)
  // Een maandreeks zonder eindmaand telt zo precies de maanden van het contract: 12, geen 13.
  const reeks = { id: 'r', contract_id: 'c', description: 'Hosting', start_month: '2026-10-01', end_month: null, amount_excl: 145, invoice_day: 'prev_last', deleted_at: null }
  assert.equal(itemsUitReeks(reeks as never, [], [], laatste('2026-10-01', '2027-10-01'), '2026-12').items.length, 12)
})

console.log(`\n${n} tests geslaagd\n`)
