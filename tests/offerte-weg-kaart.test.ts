// Een offerte verwijderen: de kaart die de app ervoor maakte gaat enkel mee als er echt niets anders aan hangt.
// Uitvoeren: npx tsx --test tests/offerte-weg-kaart.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank } from './hulp-databank'

const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
let admin: any = null
M._load = function (req, ouder, main) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => admin }
  const m = laad.call(this, req, ouder, main) as Record<string, unknown>
  // React kent cache() enkel in Next zelf.
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { verwijderOfferte } = require('../lib/offertes-server') as typeof import('../lib/offertes-server')

const OFFERTE = 'offerte-1', KAART = 'kaart-1'
let t: Record<string, any[]> = {}
/** Een tabel die even niet te lezen is. */
let stuk = ''

beforeEach(() => {
  t = {
    offertes: [{ id: OFFERTE, titel: 'Reel', status: 'geaccepteerd', klant_naam: 'Bakkerij', opdracht_id: KAART }],
    opdrachten: [{ id: KAART, titel: 'Reel', status: 'voorstel_voorgelegd', aangemaakt_door_offerte: OFFERTE, contract_id: null, invoice_id: null }],
    opdracht_taken: [{ id: 'taak-1', opdracht_id: KAART, aanvraag_sleutel: OFFERTE, afgerond_op: '2026-12-01T10:00:00Z' }],
    opdracht_notities: [{ id: 'regel-1', opdracht_id: KAART, soort: 'systeem', tekst: 'Kaart aangemaakt.' }],
  }
  stuk = ''
  admin = nepDatabank(t, { fout: (tabel, soort) => (tabel === stuk && soort === 'select' ? 'databank bezet' : null) })
})
const verwijder = () => verwijderOfferte(admin, OFFERTE, 'An')
/** De offerte is weg, de kaart staat er nog en kreeg de regel dat de offerte verwijderd is. */
const kaartBleef = (waarom: string) => {
  assert.equal(t.offertes.some((o) => o.id === OFFERTE), false, waarom)
  assert.equal(t.opdrachten.length, 1, waarom)
  assert.ok(t.opdracht_notities.some((n) => n.id === 'regel-1') && t.opdracht_notities.some((n) => /Offerte "Reel" verwijderd door An/.test(n.tekst)), waarom)
}

test('hangt er niets anders aan, dan gaat de kaart zoals vroeger mee', async () => {
  await verwijder()
  assert.deepEqual([t.offertes.length, t.opdrachten.length, t.opdracht_taken.length, t.opdracht_notities.length], [0, 0, 0, 0])
})

for (const [kolom, waarde] of [
  ['voorstel_door', 'An'], ['voorstel_briefing', 'Drie reels en een website'], ['voorstel_taak_id', 'taak-9'], ['omschrijving', 'Belde zelf, wil in maart starten'], ['ngs_deal_id', 'deal-1'], ['contract_id', 'contract-1'],
]) test(`de kaart blijft als er iets op staat: ${kolom}`, async () => {
  t.opdrachten[0][kolom] = waarde
  await verwijder()
  kaartBleef(kolom)
  assert.equal(t.opdrachten[0][kolom], waarde)
})

for (const [tabel, kolom, extra] of [
  ['werk_bijlagen', 'opdracht_id'], ['klant_meetings', 'project_id'], ['mail_berichten', 'opdracht_id'], ['opvolg_meetings', 'opdracht_id'], ['opleveringen', 'opdracht_id'],
  ['doorverwijzingen', 'opdracht_id'], ['uitvoering_kaarten', 'opdracht_id'], ['werkopdrachten', 'opdracht_id'], ['cost_entries', 'opdracht_id'], ['purchases', 'opdracht_id'],
  ['personeel_sessies', 'opdracht_id'], ['offertes', 'opdracht_id', { titel: 'Website' }], ['opdracht_taken', 'opdracht_id', { aanvraag_sleutel: null }], ['opdracht_notities', 'opdracht_id', { soort: 'notitie', tekst: 'Belt terug' }],
] as [string, string, object?][]) test(`de kaart blijft als er iets aan hangt: ${tabel}`, async () => {
  (t[tabel] ??= []).push({ id: 'eigen-1', [kolom]: KAART, ...extra })
  await verwijder()
  kaartBleef(tabel)
  assert.ok(t[tabel].some((r) => r.id === 'eigen-1'))
})

// Wat er hangt, staat enkel in de tabel die niet te lezen is: de app weet dus niet of er iets hangt.
for (const [tabel, rij] of [
  ['opdracht_notities', { opdracht_id: KAART, soort: 'notitie', tekst: 'Belt terug' }], ['opdracht_taken', { opdracht_id: KAART, aanvraag_sleutel: null }],
  ['offertes', { opdracht_id: KAART, titel: 'Website' }], ['werk_bijlagen', { opdracht_id: KAART }], ['klant_meetings', { project_id: KAART }],
] as [string, object][]) test(`bij twijfel blijft de kaart: ${tabel} is niet te lezen`, async () => {
  (t[tabel] ??= []).push({ id: 'eigen-1', ...rij })
  // Pas na het lezen van de offerte zelf.
  const van = admin.from.bind(admin)
  admin.from = (x: string) => { const q = van(x); const weg = q.delete; q.delete = () => { if (x === 'offertes') stuk = tabel; return weg() }; return q }
  await verwijder()
  kaartBleef(tabel)
  assert.ok(t[tabel].some((r) => r.id === 'eigen-1'))
})

test('zijn de taken van de offerte niet te lezen, dan verdwijnt er nog niets', async () => {
  t.opdracht_taken[0].afgerond_op = null
  stuk = 'opdracht_taken'
  await assert.rejects(verwijder)
  assert.deepEqual([t.offertes.length, t.opdrachten.length, t.opdracht_taken.length], [1, 1, 1])
})

test('laat de open taak "contract opmaken" zich niet afvinken, dan verdwijnt er nog niets; een tweede keer gaat alles mee', async () => {
  Object.assign(t.opdracht_taken[0], { id: '00000000-0000-4000-8000-000000000001', afgerond_op: null })
  let vast = true
  admin = nepDatabank(t, { fout: (tabel, soort) => (vast && tabel === 'opdracht_taken' && soort === 'update' ? 'databank bezet' : null) })
  await assert.rejects(verwijder, /afgevinkt/)
  assert.deepEqual([t.offertes.length, t.opdrachten.length, t.opdracht_taken.length], [1, 1, 1])
  vast = false
  await verwijder()
  assert.deepEqual([t.offertes.length, t.opdrachten.length, t.opdracht_taken.length], [0, 0, 0])
})

test('komt die taak er net nog open bij (de klant aanvaardde in diezelfde seconde), dan blijft de kaart met die taak', async () => {
  const van = admin.from.bind(admin)
  admin.from = (x: string) => { const q = van(x); const weg = q.delete; q.delete = () => { if (x === 'offertes') t.opdracht_taken[0].afgerond_op = null; return weg() }; return q }
  await verwijder()
  kaartBleef('open taak')
  assert.equal(t.opdracht_taken.length, 1)
})
