// Vesting, "Telt mee" met kosten erbij: mislukt een kost, dan blijft het bij één kaart voor dat contract en komen
// enkel de kosten die nog ontbreken er bij de volgende klik bij.
// Uitvoeren: npx tsx --test tests/vesting-beoordeel-venster.test.ts
import { meldingen, open, server } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} } })
const { BeoordeelVenster } = require('../app/admin/vesting/overzicht/beoordeel-venster') as typeof import('../app/admin/vesting/overzicht/beoordeel-venster')
const contract = { id: 'c1', titel: 'Social media 2027', klant: 'Bakkerij', client_id: null, status: 'signed', signed_at: '2026-12-20', start_date: '2027-01-01', waarde: 5000 } as any

/** Wat er op de server staat, en welke kost (bedrag) even niet bewaard raakt. */
let kaarten: any[], kosten: any[], stuk: number | null, klaar: (string | null)[], dicht: number
beforeEach(() => {
  kaarten = []; kosten = []; stuk = null; klaar = []; dicht = 0; meldingen.length = 0
  server.antwoord = ({ url, body }) => {
    if (url === '/api/admin/vesting/kosten') {
      if (body.bedrag === stuk) return new Error('Er ging iets mis.')
      kosten.push(body)
      return { ok: true }
    }
    if (url !== '/api/admin/vesting') return {}
    if (body.id) { Object.assign(kaarten.find((x) => x.id === body.id), body); return { ok: true } }
    kaarten.push({ ...body, id: `kaart-${kaarten.length + 1}` })
    return { ok: true, id: kaarten[kaarten.length - 1].id }
  }
})

/** Outbound, afspraak door Marco, met een hosting van € 100 en een van € 250. */
const ingevuld = async () => {
  const s = await open(h(BeoordeelVenster, { k: contract, klanten: [], onClose: () => { dicht++ }, onToegevoegd: (id: string | null) => { klaar.push(id) } }))
  await s.klik('Outbound')
  await s.klik('Afspraak gezet')
  await s.klik('Kost toevoegen')
  await s.typ('Bedrag Hosting', '100')
  await s.klik('Kost toevoegen')
  // Het tweede veld heeft dezelfde naam als het eerste.
  const tweede = s.velden().filter((v) => v.props['aria-label'] === 'Bedrag Hosting')[1]
  tweede.props.onChange({ target: { value: '250' } })
  await s.rust()
  return s
}

test('alles lukt: één kaart met haar kosten, en het venster gaat verder met die kaart', async () => {
  const s = await ingevuld()
  await s.klik('Telt mee')
  assert.deepEqual([kaarten.length, kosten.map((x) => [x.vesting_contract_id, x.bedrag]), klaar], [1, [['kaart-1', 100], ['kaart-1', 250]], ['kaart-1']])
  assert.deepEqual(meldingen, ['Bakkerij telt mee.'])
})

test('een kost mislukt: nog eens klikken maakt geen tweede kaart en bewaart enkel wat ontbreekt', async () => {
  const s = await ingevuld()
  stuk = 250
  await s.klik('Telt mee')
  assert.deepEqual([kaarten.length, kosten.length, klaar.length], [1, 1, 0])
  assert.match(meldingen[0], /^fout: Het contract telt mee, maar de kosten die er nog staan zijn niet bewaard: Er ging iets mis\.$/)
  assert.equal(s.waarde('Bedrag Hosting'), '250') // wat getypt was en nog niet bewaard is, staat er nog
  // Wat je intussen nog aanpast aan het contract, gaat mee.
  await s.typ('Contractwaarde', '6000')
  stuk = null
  await s.klik('Telt mee')
  assert.deepEqual([kaarten.length, kaarten[0].handmatige_totaalwaarde, kosten.map((x) => x.bedrag), klaar], [1, 6000, [100, 250], ['kaart-1']])
})

test('sluiten nadat de kaart er al staat ververst de lijst; anders sluit het venster gewoon', async () => {
  const s = await ingevuld()
  stuk = 100
  await s.klik('Telt mee')
  await s.klik('Annuleren')
  assert.deepEqual([kaarten.length, klaar, dicht], [1, [null], 0])
  const leeg = await ingevuld()
  await leeg.klik('Annuleren')
  assert.deepEqual([klaar, dicht], [[null], 1])
})
