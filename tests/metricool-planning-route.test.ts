// Klantapp, planning (de server): kan de klant of de planning niet gelezen worden, dan zegt het antwoord dat,
// in plaats van een lege maand (25 dec 2026). Een maand zonder posts blijft gewoon leeg.
// Uitvoeren: npx tsx --test tests/metricool-planning-route.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-nep-databank'

const klant = { id: 'k', company_name: 'Klant', metricool_blog_id: '77' as string | null }
let leesfout: string | null = null
const ontbreekt: string[] = [] // telkens de fout op de volgende vraag, bv. een kolom die er nog niet is
let antwoord = () => new Response('{}')
let vragen = 0
const db = nepDatabank({ clients: [klant] }, { fout: () => ontbreekt.shift() ?? leesfout })
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireStaff: async () => ({ id: 'ik' }) }
  if (req === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => null }
  if (req === '@/lib/portal-auth') return { requirePortalPermission: async () => ({ ok: true, session: { clientId: 'k' } }) }
  return oud.call(this, req, parent, isMain)
}
Object.assign(process.env, { METRICOOL_USER_TOKEN: 'test', METRICOOL_USER_ID: '1' })
globalThis.fetch = (async () => { vragen++; return antwoord() }) as typeof fetch
/* eslint-disable @typescript-eslint/no-require-imports */
const route = require('../app/api/portal/metricool/posts/route') as typeof import('../app/api/portal/metricool/posts/route')
const adminPlanning = require('../app/api/admin/metricool/posts/route') as typeof import('../app/api/admin/metricool/posts/route')
const adminMerken = require('../app/api/admin/metricool/brands/route') as typeof import('../app/api/admin/metricool/brands/route')
const { listScheduledPosts } = require('../lib/metricool') as typeof import('../lib/metricool')

const STORING = [502, { error: 'De planning is even niet beschikbaar.' }]
const vraag = async () => {
  const error = console.error
  console.error = () => {}
  try { const r = await route.GET(new NextRequest('https://app.test/api?start=2026-12-01&end=2026-12-31')); return [r.status, await r.json()] } finally { console.error = error }
}
beforeEach(() => { leesfout = null; klant.metricool_blog_id = '77'; vragen = 0; antwoord = () => new Response('{}') })

test('is de klant niet te lezen, dan zegt het antwoord dat, en niet "niet gekoppeld"', async () => {
  leesfout = 'Timed out acquiring connection from connection pool.'
  assert.deepEqual(await vraag(), STORING)
  assert.equal(vragen, 0)
})

test('een klant zonder Metricool blijft gewoon niet gekoppeld', async () => {
  klant.metricool_blog_id = null
  assert.deepEqual(await vraag(), [200, { configured: true, linked: false, posts: [] }])
})

test('antwoordt Metricool met een fout of met iets anders dan een lijst, dan is dat geen lege maand', async () => {
  for (const [tekst, status] of [['verlopen', 401], ['{"error":"Onderhoud"}', 200], ['{"data":{"message":"Onderhoud"}}', 200]] as const) {
    antwoord = () => new Response(tekst, { status })
    assert.deepEqual(await vraag(), STORING, tekst)
  }
  // De dagmail telt zo een klant als "kon niet gelezen worden".
  await assert.rejects(listScheduledPosts('77', '2026-12-25', '2026-12-25'), /geen lijst van posts/)
})

test('een maand zonder posts blijft een lege maand', async () => {
  for (const tekst of ['{"data":[]}', '{"data":null}', '{}', '']) {
    antwoord = () => new Response(tekst)
    assert.deepEqual(await vraag(), [200, { configured: true, linked: true, count: 0, posts: [] }], tekst)
  }
})

test('admin: zijn de klanten niet te lezen, dan is dat geen lege planning en geen lege klantenlijst', async () => {
  const planning = () => adminPlanning.GET(new NextRequest('https://app.test/api?start=2026-12-01&end=2026-12-31'))
  leesfout = 'Timed out acquiring connection from connection pool.'
  for (const r of [await planning(), await adminMerken.GET()]) {
    assert.equal(r.status, 400)
    assert.ok((await r.json()).error)
  }
  leesfout = null
  assert.equal((await planning()).status, 200)
  // Een kolom die nog ontbreekt: de klantenlijst komt er gewoon.
  ontbreekt.push('column clients.metricool_feedback_url does not exist')
  const j = await (await adminMerken.GET()).json()
  assert.deepEqual([j.migrated, j.clients.map((c: { id: string }) => c.id)], [true, ['k']])
})
