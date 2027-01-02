// Statistieken van Metricool: weigert de databank één post, dan ontbreekt enkel die ene en niet elke post
// van de klant. En de dagcijfers komen per 1000 rijen binnen zonder dubbels of gaten (25 dec 2026).
// Uitvoeren: npx tsx --test tests/metricool-weigering.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { db, leegDb, rijen, type Weiger } from './hulp-postgrest'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
let posts: Record<string, unknown>[] = []
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === '@/lib/metricool') {
    return { metricoolConfigured: () => true, brandProfielen: async () => [], mcVraag: async (pad: string) => ({ ok: true, status: 200, tekst: '', json: { data: pad.includes('brand-summary') ? posts : [] } }) }
  }
  return laad.call(this, naam, ...rest)
}
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { syncMerk, laadRijen } = require('../lib/metricool-stats-server') as typeof import('../lib/metricool-stats-server')

const post = (id: string, tekst = `Bericht ${id}`) => ({ network: 'instagram', id, text: tekst, publicationDate: '2026-12-20T10:00:00', metrics: { likes: 3 } })
const reeks = (n: number) => Array.from({ length: n }, (_, i) => post(`p${i}`))
const sync = async () => {
  const r = await syncMerk(createAdminSupabaseClient(), '1', { netwerken: ['instagram'] })
  return { posts: r.posts, fouten: r.fouten.filter((f) => f.bron === 'posts') }
}
/** Weigert enkel deze posts, zoals Postgres: het hele pakket waar ze in zitten. */
const weigerPosts = (f: Weiger, ...ids: string[]) => { db.weiger = (tabel, rij) => (tabel === 'metricool_posts' && ids.includes(rij.post_id) ? f : null) }
const WAARDE: Weiger = { code: '22003', message: 'numeric field overflow' }

beforeEach(() => { leegDb(); posts = [] })

test('een bijschrift dat midden in een emoji afgekapt wordt, houdt geen enkele post tegen', async () => {
  posts = [...reeks(50), post('lang', 'a'.repeat(599) + '\u{1F600} en nog meer tekst')]
  assert.deepEqual(await sync(), { posts: 51, fouten: [] })
  assert.equal(rijen('metricool_posts').find((r) => r.post_id === 'lang')?.tekst, 'a'.repeat(599))
})

test('weigert de databank één post, dan staan alle andere er gewoon', async () => {
  posts = reeks(450)
  weigerPosts(WAARDE, 'p250')
  const r = await sync()
  assert.equal(r.posts, 449)
  assert.equal(rijen('metricool_posts').length, 449)
  assert.ok(!rijen('metricool_posts').some((x) => x.post_id === 'p250'))
  // Welke post en waarom staat bij de fouten van dit merk.
  assert.equal(r.fouten.length, 1)
  assert.match(r.fouten[0].melding, /p250.*numeric field overflow/)
  assert.equal(r.fouten[0].netwerk, 'instagram')
  // Zoeken welke rij het is, kost hooguit enkele vragen per pakket en nooit één per post.
  assert.ok(db.geschreven.filter((g) => g.tabel === 'metricool_posts').length <= 20)
})

test('meerdere geweigerde posts, ook helemaal vooraan en achteraan', async () => {
  posts = reeks(200)
  weigerPosts(WAARDE, 'p0', 'p1', 'p199')
  const r = await sync()
  assert.equal(r.posts, 197)
  assert.equal(r.fouten.length, 3)
  assert.equal(rijen('metricool_posts').length, 197)
})

test('een storing van de databank blijft een fout: er wordt geen post overgeslagen', async () => {
  for (const storing of ['weg', { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }] as Weiger[]) {
    leegDb()
    posts = reeks(30)
    weigerPosts(storing, 'p5')
    const r = await sync()
    assert.equal(r.posts, 0)
    assert.equal(r.fouten.length, 1)
    assert.equal(db.geschreven.filter((g) => g.tabel === 'metricool_posts').length, 1, 'niet rij per rij proberen bij een storing')
    // De volgende ronde haalt ze gewoon opnieuw.
    db.weiger = null
    assert.equal((await sync()).posts, 30)
  }
})

test('dagcijfers: elke rij precies één keer, ook als er meer dan 1000 zijn', async () => {
  const netwerken = ['facebook', 'instagram', 'linkedin', 'tiktok'], kpis = ['volgers', 'bereik', 'weergaven', 'interacties', 'posts', 'nieuwe_volgers']
  for (let d = 0; d < 120; d++) {
    const datum = new Date(Date.UTC(2026, 7, 1 + d)).toISOString().slice(0, 10)
    for (const netwerk of netwerken) for (const kpi of kpis) rijen('metricool_statistieken').push({ blog_id: '1', netwerk, kpi, datum, waarde: 1 })
  }
  const uit = await laadRijen(createAdminSupabaseClient(), '1', '2026-08-01')
  assert.equal(uit.length, 2880)
  assert.equal(new Set(uit.map((r) => `${r.netwerk}|${r.kpi}|${r.datum}`)).size, 2880)
})
