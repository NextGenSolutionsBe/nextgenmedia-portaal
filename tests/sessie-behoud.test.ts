// Een storing bij Auth logt niemand uit, ook niet vanuit de browser of een route (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/sessie-behoud.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proef.supabase.test'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
console.error = () => {} // auth-js logt de storing zelf

const b64 = (s: string) => Buffer.from(s).toString('base64url')
const jwt = (over: number) => `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ sub: 'ik', exp: Math.floor(Date.now() / 1000) + over }))}.x`
const sessie = (over: number, refresh: string) => ({ access_token: jwt(over), refresh_token: refresh, expires_at: Math.floor(Date.now() / 1000) + over, expires_in: over, token_type: 'bearer', user: { id: 'ik' } })
const NAAM = 'sb-proef-auth-token', cookie = (over: number, refresh: string) => `base64-${b64(JSON.stringify(sessie(over, refresh)))}`

let antwoorden: number[] = []
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const adres = String(input instanceof Request ? input.url : input)
  if (!adres.includes('/token')) return new Response('{}', { status: 404 })
  const status = antwoorden.length > 1 ? antwoorden.shift()! : antwoorden[0]
  return new Response(JSON.stringify(status === 200 ? sessie(3600, 'nieuw') : { code: status, error_code: 'x', msg: 'x' }), { status, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const pot = new Map<string, string>()
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  if (naam === 'react') return { ...(laad.call(this, naam, ...rest) as object), cache: (f: unknown) => f }
  if (naam === 'next/headers') return { headers: () => new Headers(), cookies: () => ({ getAll: () => [...pot].map(([name, value]) => ({ name, value })), set: (n: string, v: string) => { if (v) pot.set(n, v); else pot.delete(n) } }) }
  return laad.call(this, naam, ...rest)
}
const refreshToken = () => { const v = pot.get(NAAM); return v ? (JSON.parse(Buffer.from(v.slice(7), 'base64url').toString()) as { refresh_token: string }).refresh_token : null }

test('in een route: bij een storing blijven de cookies staan, bij een echte weigering niet', async () => {
  const { getSessionUser } = await import('../lib/supabase/server')
  for (const status of [409, 429, 500]) {
    pot.clear(); pot.set(NAAM, cookie(-60, 'oud')); antwoorden = [status]
    assert.equal(await getSessionUser(), null); assert.equal(refreshToken(), 'oud', String(status))
  }
  antwoorden = [400]; await getSessionUser(); assert.equal(refreshToken(), null, 'een ingetrokken sessie is wel weg')
})

test('in de browser: één keer 409 en de sessie wordt daarna gewoon vernieuwd', async () => {
  pot.clear(); pot.set(NAAM, cookie(-60, 'oud')); antwoorden = [409, 200]
  const doc = {
    get cookie() { return [...pot].map(([k, v]) => `${k}=${v}`).join('; ') },
    set cookie(regel: string) { const [paar] = regel.split(';'), i = paar.indexOf('='); if (paar.slice(i + 1)) pot.set(paar.slice(0, i), paar.slice(i + 1)); else pot.delete(paar.slice(0, i)) },
    addEventListener() {}, removeEventListener() {}, visibilityState: 'hidden',
  }
  const g = globalThis as unknown as Record<string, unknown>
  delete g.BroadcastChannel // houdt het testproces anders open
  g.document = doc; g.window = { document: doc, location: { href: 'https://app.voorbeeld.test/' }, addEventListener() {}, removeEventListener() {} }
  const { createClient } = await import('../lib/supabase/client')
  const c = createClient(), uitgelogd: string[] = []
  c.auth.onAuthStateChange((e) => { uitgelogd.push(e) })
  const { data } = await c.auth.getSession()
  assert.equal(data.session?.refresh_token, 'nieuw'); assert.equal(refreshToken(), 'nieuw'); assert.ok(!uitgelogd.includes('SIGNED_OUT'))
  await c.auth.stopAutoRefresh()
})
