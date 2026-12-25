import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank, type Rij } from './hulp-nep-databank'

// Opleveringen: bestanden die niet weg raken, moeten opnieuw geprobeerd worden, en een lange fotoreeks is volledig.

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/email') return { baseUrl: () => 'https://app.test', sendEmail: async () => { throw new Error('nooit mailen in deze test') } }
  return oud.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ruimOpleveringenOp, wisBestanden, laadOpleveringen } = require('../lib/opleveringen-server') as typeof import('../lib/opleveringen-server')

const NU = new Date('2027-01-10T12:00:00Z')
function opslag(tabellen: Record<string, Rij[]>, weigert: (pad: string) => boolean = () => false, fout?: (v: { tabel: string; soort: string }) => string | null) {
  const weg: string[] = []
  const d = nepDatabank(tabellen, { fout })
  const storage = { from: () => ({
    remove: async (paden: string[]) => { if (paden.some(weigert)) return { data: null, error: { message: 'opslag even weg' } }; weg.push(...paden); return { data: [], error: null } },
    createSignedUrls: async () => ({ data: [] }),
  }) }
  return { from: d.from, storage, tabellen: d.tabellen, weg }
}
const versie = (id: string): Rij => ({ id, oplevering_id: 'o', nummer: 1, gepubliceerd_op: '2027-01-01T00:00:00Z', verloopt_op: '2027-01-04T00:00:00Z', verwijderd_op: null })
const bestand = (id: string, over: Rij = {}): Rij => ({ id, oplevering_id: 'o', versie_id: 'v1', pad: `o/v1/${id}.mp4`, poster_pad: `o/v1/${id}.jpg`, status: 'klaar', volgorde: 1, created_at: '2027-01-01T00:00:00Z', ...over })

test('Opslag weigert: die versie blijft staan voor de volgende ronde, de andere wordt gewoon opgeruimd', async () => {
  const a = opslag({ oplevering_versies: [versie('v1'), versie('v2')], oplevering_bestanden: [bestand('b1'), bestand('b2', { versie_id: 'v2', pad: 'o/v2/b2.mp4' })] }, (p) => p.startsWith('o/v1/'))
  const u = await ruimOpleveringenOp(a, NU)
  assert.deepEqual(u, { versies: 1, bestanden: 1, uploads: 0 })
  assert.equal(a.tabellen.oplevering_versies[0].verwijderd_op, null)
  assert.ok(a.tabellen.oplevering_versies[1].verwijderd_op)
  assert.deepEqual(a.weg, ['o/v2/b2.mp4'], 'miniaturen blijven')
})

test('De lijst van bestanden niet te lezen: niets als weggehaald aanduiden', async () => {
  const a = opslag({ oplevering_versies: [versie('v1')], oplevering_bestanden: [bestand('b1')] }, undefined, (v) => (v.tabel === 'oplevering_bestanden' && v.soort === 'select' ? 'timeout' : null))
  assert.equal((await ruimOpleveringenOp(a, NU)).versies, 0)
  assert.equal(a.tabellen.oplevering_versies[0].verwijderd_op, null)
})

test('Hangende uploads: de rij blijft zolang het bestand er nog staat', async () => {
  const rijen = [bestand('b1', { status: 'upload' })]
  const a = opslag({ oplevering_versies: [], oplevering_bestanden: rijen }, () => true)
  assert.equal((await ruimOpleveringenOp(a, NU)).uploads, 0)
  assert.equal(a.tabellen.oplevering_bestanden.length, 1)
  const b = opslag({ oplevering_versies: [], oplevering_bestanden: rijen })
  assert.equal((await ruimOpleveringenOp(b, NU)).uploads, 1)
  assert.equal(b.tabellen.oplevering_bestanden.length, 0)
})

test('Bestanden wissen voor een verwijdering: mislukt = een fout, zodat de rijen blijven', async () => {
  await assert.rejects(wisBestanden(opslag({ oplevering_bestanden: [bestand('b1')] }, () => true), { versie_id: 'v1' }), /opslag even weg/)
  const ok = opslag({ oplevering_bestanden: [bestand('b1'), bestand('b2', { versie_id: 'v2' })] })
  await wisBestanden(ok, { versie_id: 'v1' })
  assert.deepEqual(ok.weg, ['o/v1/b1.mp4', 'o/v1/b1.jpg'])
})

test('Een fotoreeks van meer dan 1000 bestanden komt volledig en in volgorde mee', async () => {
  const fotos = Array.from({ length: 1001 }, (_, i) => bestand(`f${String(i).padStart(4, '0')}`, { volgorde: i + 1, poster_pad: null }))
  const a = opslag({ opleveringen: [{ id: 'o', client_id: 'k', titel: 'Foto', max_revisies: 2, updated_at: '2027-01-01', gearchiveerd_op: null }], oplevering_versies: [versie('v1')], oplevering_bestanden: fotos, oplevering_feedback: [], clients: [{ id: 'k', company_name: 'Klant' }] })
  const [o] = await laadOpleveringen(a, { klant: 'k' })
  assert.equal(o.versies[0].bestanden.length, 1001)
  assert.equal(o.versies[0].bestanden[1000].volgorde, 1001)
})
