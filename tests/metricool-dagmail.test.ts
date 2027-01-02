import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank } from './hulp-nep-databank'

// Dagmail en planning: Metricool niet bereikbaar is iets anders dan "geen posts vandaag".

const mails: { text: string; html: string }[] = []
const db = nepDatabank({ clients: [{ id: 'a', company_name: 'Klant A', metricool_blog_id: '1' }, { id: 'b', company_name: 'Klant B', metricool_blog_id: '2' }] })
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db }
  if (req === '@/lib/email') return { baseUrl: () => 'https://app.test', sendEmail: async (m: { text: string; html: string }) => { mails.push(m); return { ok: true } } }
  return oud.call(this, req, parent, isMain)
}
process.env.METRICOOL_USER_TOKEN = 'test'
process.env.METRICOOL_USER_ID = '1'
let kapot: string[] = []
let posts: unknown[] = []
globalThis.fetch = (async (u: string) => {
  const blog = new URL(String(u)).searchParams.get('blogId') ?? ''
  return kapot.includes(blog) ? new Response('verlopen', { status: 401 }) : new Response(JSON.stringify({ data: posts }), { status: 200 })
}) as typeof fetch
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { sendMetricoolDailyDigest } = require('../lib/metricool-digest') as typeof import('../lib/metricool-digest')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { listScheduledPosts } = require('../lib/metricool') as typeof import('../lib/metricool')

test('Alles mislukt: geen mail en geen "geen posts"', async () => {
  kapot = ['1', '2']
  const r = await sendMetricoolDailyDigest()
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'metricool_fout')
  assert.equal(mails.length, 0)
  await assert.rejects(listScheduledPosts('1', '2027-01-01', '2027-01-01'), /401/)
})

test('Een rustige dag blijft gewoon "geen posts"', async () => {
  kapot = []
  assert.deepEqual(await sendMetricoolDailyDigest().then((r) => [r.ok, r.reason]), [true, 'no_posts'])
})

test('Eén klant niet te lezen: de mail vertrekt en zegt het', async () => {
  kapot = ['2']; posts = [{ id: 1, text: 'x', publicationDate: { dateTime: '2027-01-01T10:00:00' }, providers: [{ network: 'instagram' }] }]
  const r = await sendMetricoolDailyDigest()
  assert.equal(r.sent, true)
  assert.match(mails[0].text, /1 klant kon niet gelezen worden/)
  assert.match(mails[0].html, /1 klant kon niet gelezen worden/)
})
