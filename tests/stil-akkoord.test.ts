// Stil akkoord (nieuwe werking fase 7): een post zonder reactie na de deadline krijgt
// "Goedgekeurd (geen reactie)" en een regel in de tijdlijn; nooit met terugwerkende kracht.
// Uitvoeren: npx tsx --test tests/stil-akkoord.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
const audit: any[] = []
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/audit') return { logAudit: async (x: any) => { audit.push(x) } }
  // Het echte logboek trekt de hele portaalsessie mee; hier dezelfde insert.
  if (req === './kalender-beheer-server') return { logContentActiviteit: async (admin: any, rij: any) => { await admin.from('social_content_activiteit').insert({ ...rij, details: rij.details ?? null }) } }
  return origineel.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { stilAkkoordRonde, zetStilAkkoord } = require('../lib/content/stil-akkoord-server') as typeof import('../lib/content/stil-akkoord-server')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { vandaagBrussel } = require('../lib/content/deadline-model') as typeof import('../lib/content/deadline-model')

function nepAdmin(t: Record<string, any[]>) {
  return {
    from(tabel: string) {
      t[tabel] ??= []
      let rijen = [...t[tabel]]
      let patch: any = null
      const q: any = {
        select: () => q, limit: () => q, order: () => q,
        eq: (k: string, w: any) => { rijen = rijen.filter((r) => r[k] === w); return q },
        in: (k: string, w: any[]) => { rijen = rijen.filter((r) => w.includes(r[k])); return q },
        is: (k: string, w: any) => { rijen = rijen.filter((r) => (r[k] ?? null) === w); return q },
        lt: (k: string, w: any) => { rijen = rijen.filter((r) => r[k] != null && r[k] < w); return q },
        gte: (k: string, w: any) => { rijen = rijen.filter((r) => r[k] != null && r[k] >= w); return q },
        maybeSingle: async () => { if (patch) for (const r of rijen) Object.assign(r, patch); return { data: rijen[0] ? { ...rijen[0] } : null, error: null } },
        update: (p: any) => { patch = p; return q },
        insert: async (r: any) => { t[tabel].push(r); return { error: null } },
        then: (ok: any, nok: any) => { if (patch) for (const r of rijen) Object.assign(r, patch); return Promise.resolve({ data: rijen.map((r) => ({ ...r })), error: null }).then(ok, nok) },
      }
      return q
    },
  } as any
}

const dag = (n: number) => { const d = new Date(`${vandaagBrussel()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

test('na 7 dagen zonder reactie: Goedgekeurd (geen reactie) met een regel in de tijdlijn', async () => {
  const t: Record<string, any[]> = {
    clients: [
      { id: 'k1', company_name: 'Bakkerij', stil_akkoord: true, stil_akkoord_sinds: `${dag(-10)}T08:00:00Z` },
      { id: 'k2', company_name: 'Zonder', stil_akkoord: false, stil_akkoord_sinds: null },
    ],
    social_content_items: [
      { id: 'p1', client_id: 'k1', planned_date: dag(5), status: 'ready_for_review', goedkeuring_deadline: dag(-1) }, // voorbij
      { id: 'p2', client_id: 'k1', planned_date: dag(5), status: 'ready_for_review', goedkeuring_deadline: dag(0) },  // vandaag nog
      { id: 'p3', client_id: 'k1', planned_date: dag(5), status: 'changes_requested', goedkeuring_deadline: dag(-3) }, // klant reageerde
      { id: 'p4', client_id: 'k1', planned_date: dag(5), status: 'ready_for_review', goedkeuring_deadline: dag(-12) }, // vóór stil akkoord
      { id: 'p5', client_id: 'k2', planned_date: dag(5), status: 'ready_for_review', goedkeuring_deadline: dag(-1) }, // stil akkoord uit
    ],
    content_goedkeuring_deadlines: [],
    social_content_activiteit: [],
  }
  const r = await stilAkkoordRonde(nepAdmin(t))
  const st = Object.fromEntries(t.social_content_items.map((p) => [p.id, p.status]))
  assert.deepEqual(st, { p1: 'approved', p2: 'ready_for_review', p3: 'changes_requested', p4: 'ready_for_review', p5: 'ready_for_review' })
  assert.equal(r.goedgekeurd, 1)
  const p1 = t.social_content_items.find((p) => p.id === 'p1')
  assert.ok(p1.stil_goedgekeurd_op && p1.reviewed_at)
  assert.equal(t.social_content_activiteit.length, 1)
  assert.equal(t.social_content_activiteit[0].item_id, 'p1')
  assert.equal(t.social_content_activiteit[0].actie, 'status: Goedgekeurd (geen reactie)')
})

test('een open termijn van Goedkeuring aanvragen gaat voor en wordt afgerond', async () => {
  const maand = dag(20).slice(0, 7)
  const t: Record<string, any[]> = {
    clients: [{ id: 'k1', company_name: 'Bakkerij', stil_akkoord: true, stil_akkoord_sinds: `${dag(-10)}T08:00:00Z` }],
    social_content_items: [
      { id: 'a', client_id: 'k1', planned_date: `${maand}-10`, status: 'ready_for_review', goedkeuring_deadline: null },
      { id: 'b', client_id: 'k1', planned_date: `${maand}-12`, status: 'ready_for_review', goedkeuring_deadline: dag(3) },
    ],
    content_goedkeuring_deadlines: [{ id: 'd1', client_id: 'k1', maanden: [maand], deadline: dag(-1), status: 'open' }],
    social_content_activiteit: [],
  }
  await stilAkkoordRonde(nepAdmin(t))
  assert.deepEqual(t.social_content_items.map((p) => p.status), ['approved', 'approved'])
  assert.equal(t.content_goedkeuring_deadlines[0].status, 'afgerond')
  assert.equal(t.content_goedkeuring_deadlines[0].auto_goedgekeurd, 2)
  // Een termijn die nog loopt, houdt een post met een voorbije eigen deadline tegen.
  const t2: Record<string, any[]> = {
    clients: [{ id: 'k1', company_name: 'Bakkerij', stil_akkoord: true, stil_akkoord_sinds: `${dag(-10)}T08:00:00Z` }],
    social_content_items: [{ id: 'c', client_id: 'k1', planned_date: `${maand}-12`, status: 'ready_for_review', goedkeuring_deadline: dag(-2) }],
    content_goedkeuring_deadlines: [{ id: 'd2', client_id: 'k1', maanden: [maand], deadline: dag(2), status: 'open' }],
    social_content_activiteit: [],
  }
  await stilAkkoordRonde(nepAdmin(t2))
  assert.equal(t2.social_content_items[0].status, 'ready_for_review')
})

test('stil akkoord aanzetten: wachtende posts zonder deadline krijgen er een vanaf vandaag', async () => {
  const t: Record<string, any[]> = {
    clients: [{ id: 'k1', stil_akkoord: false, stil_akkoord_sinds: null }],
    social_content_items: [
      { id: 'x', client_id: 'k1', status: 'ready_for_review', goedkeuring_deadline: null },
      { id: 'y', client_id: 'k1', status: 'ready_for_review', goedkeuring_deadline: dag(2) },
      { id: 'z', client_id: 'k1', status: 'draft', goedkeuring_deadline: null },
    ],
    app_settings: [{ key: 'werking', value: { media: { goedkeuring_dagen: 7 } } }],
  }
  const r = await zetStilAkkoord(nepAdmin(t), 'k1', true)
  assert.equal(r.nieuweDeadlines, 1)
  assert.ok(r.sinds)
  assert.equal(t.clients[0].stil_akkoord, true)
  assert.equal(t.social_content_items[0].goedkeuring_deadline, dag(7))
  assert.equal(t.social_content_items[1].goedkeuring_deadline, dag(2))
  assert.equal(t.social_content_items[2].goedkeuring_deadline, null)
  const uit = await zetStilAkkoord(nepAdmin(t), 'k1', false)
  assert.equal(uit.sinds, null)
  assert.equal(t.clients[0].stil_akkoord, false)
})
