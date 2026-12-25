// De databank geeft nooit meer dan 1000 rijen per vraag: akkoorden, uitgaven en belnotities
// tellen ook daarboven allemaal mee.
// Uitvoeren: npx tsx --test tests/lezen-boven-1000.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { weken } from '../lib/ritme/model'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/vennoot-bon-ai') return {}
  if (req === '@/lib/bedrijven/server') return { laadDeliverables: async () => ({}) }
  return origineel.call(this, req, parent, isMain)
}
const { laadVennotenData } = require('../lib/vennoot-uitgaven-server') as typeof import('../lib/vennoot-uitgaven-server')
const { nieuweCijfers } = require('../lib/ritme/doelen-server') as typeof import('../lib/ritme/doelen-server')

const nr = (i: number) => String(i).padStart(6, '0')

test('uitgaven vennoten: 1500 uitgaven en 4500 akkoorden, de nieuwste zijn erbij', async () => {
  const uitgaven = Array.from({ length: 1500 }, (_, i) => ({ id: nr(i), vennoot: 'bram', datum: '2026-12-01', omschrijving: 'x', bedrag: 1 }))
  const akkoorden = uitgaven.flatMap((u, i) => ['marco', 'bram', 'chiara'].map((v, j) => ({ id: nr(i * 3 + j), uitgave_id: u.id, vennoot: v, naam: v, akkoord_op: `2026-12-02T${nr(i)}`, inhoud_tekst: 'x' })))
  const d = await laadVennotenData(nepDatabank({ vennoot_uitgaven: uitgaven, vennoot_uitgave_akkoorden: akkoorden }) as any, null)
  assert.equal(d.uitgaven.length, 1500)
  assert.equal(d.akkoorden.filter((a) => a.uitgave_id === nr(1499)).length, 3)
})

test('een tabel die nog niet bestaat is leeg, een andere leesfout nooit een half antwoord', async () => {
  const met = (tabel: string, message: string) => {
    const echt = nepDatabank({}) as any
    return { from: (t: string) => (t !== tabel ? echt.from(t) : new Proxy({}, { get: (_x, k) => (k === 'then' ? (ok: any) => ok({ data: null, error: { message } }) : () => new Proxy({}, { get: (_y, m) => (m === 'then' ? (ok: any) => ok({ data: null, error: { message } }) : () => met(tabel, message).from(tabel)) })) })) } as any
  }
  assert.deepEqual((await laadVennotenData(met('vennoot_uitgaven', 'relation "vennoot_uitgaven" does not exist'), null)).uitgaven, [])
  await assert.rejects(laadVennotenData(met('vennoot_uitgaven', 'canceling statement due to statement timeout'), null))
  await assert.rejects(laadVennotenData(met('vennoot_uitgave_akkoorden', 'canceling statement due to statement timeout'), null))
})

test('scorecard: elk belletje telt, ook met duizenden leads', async () => {
  const w = weken('2026-12-23', 13)
  const week = w[w.length - 1]
  const leads = Array.from({ length: 2436 }, (_, i) => ({ id: nr(i), bedrijf: 'nextgensolutions', afspraak_op: null }))
  const media = { id: 'm', bedrijf: 'nextgenmedia', afspraak_op: `${week.van}T10:00:00Z` }
  // Gebeld werd wie achteraan in de tabel staat, 1200 keer; één notitie zonder uitkomst.
  const notities: any[] = Array.from({ length: 1200 }, (_, i) => { const l = leads[1200 + i]; return { id: nr(i), abm_id: l.id, uitkomst: 'niet_opgenomen', created_at: `${week.van}T10:00:00Z`, abm_bedrijven: l } })
  notities.push({ id: 'z1', abm_id: 'm', uitkomst: 'afspraak', created_at: `${week.van}T11:00:00Z`, abm_bedrijven: media }, { id: 'z2', abm_id: leads[0].id, uitkomst: null, created_at: `${week.van}T11:00:00Z`, abm_bedrijven: leads[0] })
  const c = await nieuweCijfers(nepDatabank({ abm_bedrijven: [...leads, media], abm_notities: notities }) as any, w)
  assert.equal(c.belletjes_solutions!.at(-1), 1200)
  assert.equal(c.belletjes_media!.at(-1), 1)
  assert.equal(c.afspraken_media!.at(-1), 1)
})
