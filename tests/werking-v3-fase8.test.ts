// Werking versie 3, fase 8: klanten en betalingen.
// Uitvoeren: npx tsx --test tests/werking-v3-fase8.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stopperVan, bewakerVan, zelfdePersoon, kwartaalVan, gunstenDitKwartaal, controleerGunst, controleerStop, isOnbetaald, dagenTeLaat } from '../lib/klanten/v3'
import { leesWerking } from '../lib/werking/instellingen'
import { bepaalOpvolging } from '../lib/mail-opvolging/regels'

const w = leesWerking({ domeinen: { media: 'Bram', solutions: 'Marco', financien_legal: 'Bram' } })

test('wie een klant stopt: de verantwoordelijke van de tak, of de instelling', () => {
  assert.equal(stopperVan(w, 'nextgenmedia'), 'Bram')
  assert.equal(stopperVan(w, 'nextgensolutions'), 'Marco')
  const eigen = leesWerking({ domeinen: { media: 'Bram', solutions: 'Marco' }, klanten: { stoppen_solutions: 'Chiara' } })
  assert.equal(stopperVan(eigen, 'nextgensolutions'), 'Chiara')
  assert.ok(zelfdePersoon('Marco', 'Marco Castermans'))
  assert.equal(zelfdePersoon('Marco', 'Bram'), false)
  assert.equal(zelfdePersoon('', ''), false)
})

test('wie de betalingen bewaakt: de instelling, anders Financiën & legal', () => {
  assert.equal(bewakerVan(w), 'Bram')
  assert.equal(bewakerVan(leesWerking({ klanten: { betalingen_bewaker: 'Chiara' } })), 'Chiara')
})

test('gunsten tellen per kwartaal', () => {
  assert.equal(kwartaalVan('2026-11-28'), '2026-Q4')
  assert.equal(kwartaalVan('2027-01-02'), '2027-Q1')
  const g = [{ id: '1', wat: 'Extra reel', normaal_bedrag: 300, op: '2026-10-05T10:00:00Z', door: null }, { id: '2', wat: 'Logo', normaal_bedrag: null, op: '2026-07-01T10:00:00Z', door: null }]
  assert.equal(gunstenDitKwartaal(g, '2026-11-28').length, 1)
  // Net na middernacht op 1 januari hoort bij het nieuwe kwartaal, ook al is het in UTC nog december.
  const nacht = [{ id: '3', wat: 'Reel', normaal_bedrag: null, op: '2026-12-31T23:30:00Z', door: null }]
  assert.deepEqual([gunstenDitKwartaal(nacht, '2027-01-01').length, gunstenDitKwartaal(nacht, '2026-12-31').length], [1, 0])
})

test('een gunst nakijken', () => {
  assert.equal(controleerGunst({ wat: '' }).ok, false)
  const c = controleerGunst({ wat: ' Extra  reel ', normaal_bedrag: '1.250,50' })
  assert.ok(c.ok && c.wat === 'Extra reel' && c.normaal_bedrag === 1250.5)
  const zonder = controleerGunst({ wat: 'Kleine aanpassing' })
  assert.ok(zonder.ok && zonder.normaal_bedrag === null)
  assert.equal(controleerGunst({ wat: 'iets', normaal_bedrag: 'veel' }).ok, false)
})

test('stoppen vraagt een tak, een soort en een reden', () => {
  assert.equal(controleerStop({ tak: 'x', soort: 'gestopt', reden: 'betaalt niet' }).ok, false)
  assert.equal(controleerStop({ tak: 'nextgenmedia', soort: 'gestopt', reden: 'nee' }).ok, false)
  assert.ok(controleerStop({ tak: 'nextgensolutions', soort: 'geweigerd', reden: 'Past niet bij ons' }).ok)
})

test('onbetaald = verstuurd, niet betaald en de termijn voorbij', () => {
  assert.ok(isOnbetaald({ status: 'verstuurd', betaalstatus: 'niet_betaald', due_date: '2026-11-20' }, '2026-11-28'))
  assert.ok(isOnbetaald({ status: 'verstuurd', betaalstatus: null, due_date: '2026-11-27' }, '2026-11-28'))
  assert.equal(isOnbetaald({ status: 'verstuurd', betaalstatus: 'betaald', due_date: '2026-11-20' }, '2026-11-28'), false)
  assert.equal(isOnbetaald({ status: 'te_versturen', betaalstatus: null, due_date: '2026-11-20' }, '2026-11-28'), false)
  assert.equal(isOnbetaald({ status: 'verstuurd', betaalstatus: null, due_date: '2026-11-28' }, '2026-11-28'), false, 'de vervaldag zelf is nog op tijd')
  assert.equal(dagenTeLaat('2026-11-20', '2026-11-28'), 8)
})

test('"Klant wacht op ons" wordt dringend na de ingestelde werkdagen', () => {
  const g = [
    { soort: 'offerte' as const, op: '2026-11-20T10:00:00Z', sleutel: 'o', titel: 'Offerte' },
    { soort: 'in' as const, op: '2026-11-25T10:00:00Z', sleutel: 'm', titel: 'Vraag van de klant' },
  ]
  const nu = new Date('2026-11-27T12:00:00Z')
  const r1 = bepaalOpvolging({ kolom: 'offerte', gebeurtenissen: g, nu, wachtOpOnsDringend: 1 })
  const r3 = bepaalOpvolging({ kolom: 'offerte', gebeurtenissen: g, nu, wachtOpOnsDringend: 3 })
  assert.equal(r1?.status, 'wacht_op_ons')
  assert.equal(r1?.dringend, true)
  assert.equal(r3?.dringend, false)
  assert.equal(leesWerking({}).klanten.eerste_antwoord_werkdagen, 1)
})
