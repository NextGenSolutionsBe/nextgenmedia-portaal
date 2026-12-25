// De agenda zegt enkel "gelukt" als het ook bewaard is: uitnodigingen uit de mail, de prullenbak en een kopie van een taak.
// Uitvoeren: npx tsx --test tests/agenda-gelukt-is-gelukt.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { BRAM, U, wereld, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

console.error = () => {}
const IK = { userId: U(11), naam: 'Bram R', email: null, isAdmin: true, rol: 'admin' }
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), magIk: async () => IK, leesPersoon: async () => IK }
  return vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const { POST } = require('../app/api/admin/agenda/route') as typeof import('../app/api/admin/agenda/route')
const STORING = 'Timed out acquiring connection from connection pool.'
const TAAK = U(72), VOORSTEL = U(90), DOC = U(80), SPACE = U(81), LIJST = U(82)
const OUD = '2026-12-20T09:00:00Z', NIEUW = new Date(Date.now() + 10 * 86_400_000).toISOString()
const maak = (o: { status?: string; geannuleerd?: boolean; weg?: string | null; nieuw?: string } = {}) => wereld({
  ag_items: [{ id: TAAK, titel: 'Teams overleg', soort: 'meeting', status: o.status ?? 'open', afgerond_op: o.status === 'klaar' ? OUD : null, eigenaar_id: BRAM, lijst_id: null, prive: false, labels: [], verwijderd_op: o.weg ?? null, start_op: OUD, eind_op: OUD, heel_dag: false, updated_at: OUD }],
  ag_toegewezen: [{ item_id: TAAK, persoon_id: BRAM }],
  ag_mail_voorstellen: [{ id: VOORSTEL, status: 'voorstel', titel: 'Teams overleg', start_op: o.nieuw ?? NIEUW, eind_op: o.nieuw ?? NIEUW, locatie: null, meet_url: null, beschrijving: null, organisator: null, deelnemers: [], geannuleerd: !!o.geannuleerd, vervangt_item_id: TAAK, item_id: null }],
  ag_docs: [{ id: DOC, titel: 'Doc', inhoud: 'x', inhoud_json: null, space_id: null, map_id: null, lijst_id: null, item_id: null, prive: false, eigenaar_id: BRAM, kijkers: [], verwijderd_op: o.weg ?? null, updated_at: OUD }],
  ag_lijsten: [{ id: LIJST, naam: 'Lijst', space_id: SPACE, map_id: null, prive: false, verwijderd_op: o.weg ?? null }],
  ag_spaces: [{ id: SPACE, naam: 'Klanten', prive: false, verwijderd_op: null }], ag_mappen: [], ag_leden: [], ag_delen: [], ag_bijlagen: [], fiscale_taken: [],
} as Record<string, Rij[]>)
const doe = async (body: Rij) => { const r = await POST(new NextRequest('http://x/api/admin/agenda', { method: 'POST', body: JSON.stringify(body) })); return [r.status, await r.json()] as const }

test('uitnodiging uit de mail: lukt het bijwerken of weghalen niet, dan staat het voorstel nog open en lukt een tweede klik', async () => {
  for (const geannuleerd of [false, true]) for (const soort of ['update', ...(geannuleerd ? [] : ['select'])]) {
    const db = maak({ geannuleerd }); let keer = 0
    db.fout = ((t: string, s: string) => (t === 'ag_items' && s === soort && keer++ === 0 ? STORING : undefined)) as never
    const [st, j] = await doe({ actie: 'mail.plan', id: VOORSTEL })
    assert.ok(st >= 400 && !j.ok, `${geannuleerd} ${soort}: ${st}`)
    assert.deepEqual([db.tabellen.ag_mail_voorstellen[0].status, db.tabellen.ag_items.length, db.tabellen.ag_items[0].start_op, db.tabellen.ag_items[0].verwijderd_op], ['voorstel', 1, OUD, null])
    assert.equal((await doe({ actie: 'mail.plan', id: VOORSTEL }))[0], 200)
    assert.deepEqual([db.tabellen.ag_mail_voorstellen[0].status, db.tabellen.ag_items.length, !!db.tabellen.ag_items[0].verwijderd_op], ['ingepland', 1, geannuleerd])
  }
})

test('een nieuw moment voor een meeting die al afgevinkt was: weer open als het nog moet komen, anders niet', async () => {
  let db = maak({ status: 'klaar' })
  // Hangt ze ook als taak aan een pipelinekaart, dan staat ze daar ook weer open.
  db.tabellen.opdracht_taken = [{ id: U(95), ag_item_id: TAAK, afgerond_op: OUD, clickup_status_type: 'closed' }]
  await doe({ actie: 'mail.plan', id: VOORSTEL })
  assert.deepEqual([db.tabellen.ag_items[0].status, db.tabellen.ag_items[0].afgerond_op, db.tabellen.ag_items[0].start_op], ['open', null, NIEUW])
  assert.deepEqual([db.tabellen.opdracht_taken[0].afgerond_op, db.tabellen.opdracht_taken[0].clickup_status_type], [null, 'open'])
  db = maak({ status: 'klaar', nieuw: '2026-12-21T09:00:00Z' })
  await doe({ actie: 'mail.plan', id: VOORSTEL })
  assert.deepEqual([db.tabellen.ag_items[0].status, db.tabellen.ag_items[0].afgerond_op], ['klaar', OUD])
})

test('prullenbak: weigert de databank, dan is dat een fout en geen "Teruggezet"', async () => {
  for (const [actie, body, tabel, weg] of [
    ['item.herstel', { id: TAAK }, 'ag_items', OUD], ['doc.herstel', { id: DOC }, 'ag_docs', OUD], ['container.herstel', { soort: 'lijst', id: LIJST }, 'ag_lijsten', OUD],
    ['item.verwijder', { id: TAAK }, 'ag_items', null], ['doc.verwijder', { id: DOC }, 'ag_docs', null], ['container.verwijder', { soort: 'lijst', id: LIJST }, 'ag_lijsten', null],
  ] as const) {
    const db = maak({ weg })
    db.fout = ((t: string, s: string) => (t === tabel && s === 'update' ? STORING : undefined)) as never
    const [st, j] = await doe({ actie, ...body })
    assert.ok(st >= 400 && !j.ok && !/connection/.test(j.error), `${actie}: ${st} ${JSON.stringify(j)}`)
    assert.equal(db.tabellen[tabel][0].verwijderd_op, weg)
    db.fout = null as never
    assert.equal((await doe({ actie, ...body }))[0], 200, actie)
    assert.equal(!!db.tabellen[tabel][0].verwijderd_op, !weg)
  }
})

test('dupliceren: loopt het halfweg mis, dan blijft er geen halve kopie staan', async () => {
  const db = maak()
  db.fout = ((t: string, s: string) => (t === 'ag_toegewezen' && s === 'insert' ? STORING : undefined)) as never
  assert.ok((await doe({ actie: 'item.dupliceer', id: TAAK }))[0] >= 400)
  assert.deepEqual(db.tabellen.ag_items.map((i) => !!i.verwijderd_op), [false, true])
  db.fout = ((t: string, s: string) => (t === 'ag_docs' && s === 'select' ? STORING : undefined)) as never
  assert.ok((await doe({ actie: 'item.dupliceer', id: TAAK }))[0] >= 400)
  assert.equal(db.tabellen.ag_items.length, 2) // niet gelezen = niets gekopieerd
  db.fout = null as never
  assert.equal((await doe({ actie: 'item.dupliceer', id: TAAK }))[0], 200)
  assert.deepEqual(db.tabellen.ag_items.map((i) => !!i.verwijderd_op), [false, true, false])
})
