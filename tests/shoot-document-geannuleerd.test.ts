// Het shootdocument zonder gekozen shoot neemt nooit een geannuleerde shoot, en voor de
// klant ook geen concept. Uitvoeren: npx tsx --test tests/shoot-document-geannuleerd.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => null }
  return origineel.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { laadShootDocumentData } = require('../lib/shoot-document') as typeof import('../lib/shoot-document')

const shoot = (id: string, shoot_date: string, status: string, laatst_verstuurd_op: string | null = null) => ({ id, client_id: 'k', shoot_date, status, laatst_verstuurd_op })
const post = (id: string, planned_date: string) => ({ id, client_id: 'k', planned_date, title: id, script: 'Hallo.', status: 'approved' })

function nepAdmin(t: Record<string, any[]>) {
  return { from: (tabel: string) => {
    let r = [...(t[tabel] ?? [])]
    const q: any = {
      select: () => q, in: () => q, limit: () => q,
      eq: (k: string, w: any) => { r = r.filter((x) => x[k] === w); return q },
      neq: (k: string, w: any) => { r = r.filter((x) => x[k] !== w); return q },
      gt: (k: string, w: any) => { r = r.filter((x) => x[k] > w); return q },
      gte: (k: string, w: any) => { r = r.filter((x) => x[k] >= w); return q },
      lt: (k: string, w: any) => { r = r.filter((x) => x[k] < w); return q },
      lte: (k: string, w: any) => { r = r.filter((x) => x[k] <= w); return q },
      or: (f: string) => { assert.equal(f, 'status.neq.concept,laatst_verstuurd_op.not.is.null'); r = r.filter((x) => x.status !== 'concept' || x.laatst_verstuurd_op); return q },
      order: (k: string) => { r.sort((a, b) => String(a[k]).localeCompare(String(b[k]))); return q },
      maybeSingle: async () => ({ data: r[0] ?? null, error: null }),
      then: (ok: any, nok: any) => Promise.resolve({ data: r, error: null }).then(ok, nok),
    }
    return q
  } }
}
const admin = nepAdmin({
  clients: [{ id: 'k', client_id: 'k', company_name: 'Voorbeeld' }],
  shoot_briefings: [shoot('weg', '2099-01-05', 'geannuleerd'), shoot('concept', '2099-01-10', 'concept'), shoot('goed', '2099-02-01', 'gepland'), shoot('weg2', '2099-02-10', 'geannuleerd'), shoot('later', '2099-03-01', 'gepland')],
  social_content_items: [post('p0', '2099-01-15'), post('p1', '2099-02-05'), post('p2', '2099-02-20'), post('p3', '2099-03-05')],
})

test('de klant krijgt de eerstvolgende shoot die doorgaat, met de posts tot de volgende', async () => {
  const d = await laadShootDocumentData(admin, 'k', null, true)
  assert.ok(!d.leeg)
  assert.equal(d.shootId, 'goed')
  assert.deepEqual(d.items.map((i) => i.title), ['p1', 'p2'])
})

test('het team ziet ook een concept, en een gekozen shoot blijft altijd te openen', async () => {
  const d = await laadShootDocumentData(admin, 'k')
  assert.ok(!d.leeg)
  assert.equal(d.shootId, 'concept')
  const g = await laadShootDocumentData(admin, 'k', 'weg2')
  assert.ok(!g.leeg)
  assert.equal(g.shootId, 'weg2')
})

test('een concept dat de klant nog niet kreeg, opent hij ook niet met het id', async () => {
  assert.deepEqual(await laadShootDocumentData(admin, 'k', 'concept', true), { leeg: true, reden: 'geen_shoot' })
  for (const [id, voorKlant] of [['concept', false], ['goed', true], ['weg2', true]] as const) {
    const d = await laadShootDocumentData(admin, 'k', id, voorKlant)
    assert.ok(!d.leeg, id)
    assert.equal(d.shootId, id)
  }
})
