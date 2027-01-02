import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank } from './hulp-nep-databank'

// Contentkalender naar de agenda: lukt het opzoeken van de bestaande taken niet, dan mag er geen tweede taak komen.

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/agenda/app-taken-server') return { appPersonen: async () => [], kiesPersoon: () => null }
  if (req === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ organisatie: { planning_persoon: 'Test' } }) }
  return oud.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { syncContentNaarAgenda } = require('../lib/content/agenda-sync-server') as typeof import('../lib/content/agenda-sync-server')

const maak = (fout?: () => string | null) => nepDatabank({
  ag_mappen: [{ id: 'm', parent_id: null, naam: 'Klant', client_id: 'k' }], ag_lijsten: [{ id: 'l', map_id: 'm', naam: 'Contentkalender', volgorde: 1 }],
  social_content_items: [{ id: 'i', client_id: 'k', title: 'Post', content_type: 'post', platform: 'meta', platforms: ['meta'], status: 'approved', planned_date: '2099-01-10', clickup_task_id: 'cu1' }],
  ag_items: [{ id: 't', bron_ref: null, clickup_id: 'cu1', status: 'open', start_op: null, eind_op: null, velden: {} }], clients: [{ id: 'k', company_name: 'Klant' }],
}, { fout: (v) => (v.tabel === 'ag_items' && v.soort === 'select' ? fout?.() ?? null : null) })

test('Opzoeken mislukt: stoppen, niets aanmaken', async () => {
  const d = maak(() => 'timeout')
  assert.deepEqual(await syncContentNaarAgenda(d as never, 'k'), { ok: false, fout: 'timeout' })
  assert.equal(d.tabellen.ag_items.length, 1)
})

test('Gewoon: de taak van de oude koppeling wordt overgenomen, niet dubbel', async () => {
  const d = maak()
  const r = await syncContentNaarAgenda(d as never, 'k')
  assert.equal(r.ok, true)
  assert.equal(d.tabellen.ag_items.length, 1)
  assert.equal(d.tabellen.ag_items[0].bron_ref, 'content:i')
})
