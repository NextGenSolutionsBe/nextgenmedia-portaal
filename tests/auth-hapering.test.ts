// Antwoordt de Auth-server even niet, dan blijf je wie je bent: de token zelf telt (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/auth-hapering.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { gebruikerVan } from '../lib/supabase/auth-fout'

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig', key_ops: ['verify'] }
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url'), nu = Math.floor(Date.now() / 1000)
const token = (over = 3600, sub = 'marco') => {
  const kop = `${b64({ alg: 'ES256', typ: 'JWT', kid: 'k1' })}.${b64({ sub, email: 'marco@voorbeeld.test', exp: nu + over, iat: nu, user_metadata: { voornaam: 'Marco' }, app_metadata: { provider: 'email' }, role: 'authenticated' })}`
  return `${kop}.${createSign('SHA256').update(kop).sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}
/** Een client met deze token, waarbij /user antwoordt met `gebruiker` (een status, of nooit). */
function client(access: string, gebruiker: number | 'nooit') {
  const sessie = JSON.stringify({ access_token: access, refresh_token: 'r', expires_at: nu + 3600, expires_in: 3600, token_type: 'bearer', user: { id: 'uit-de-cookie', email: 'vals@voorbeeld.test' } })
  return async () => createClient('https://proef.supabase.test', 'anon', {
    auth: { persistSession: true, autoRefreshToken: false, storageKey: `s${Math.random()}`, storage: { getItem: () => sessie, setItem() {}, removeItem() {} } },
    global: { fetch: (async (input: RequestInfo | URL) => {
      const adres = String(input instanceof Request ? input.url : input), json = (s: number, b: unknown) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
      if (adres.includes('jwks.json')) return json(200, { keys: [jwk] })
      if (gebruiker === 'nooit') return new Promise<Response>(() => {})
      return gebruiker === 200 ? json(200, { id: 'marco', email: 'marco@voorbeeld.test', aud: 'authenticated' }) : json(gebruiker, { code: gebruiker === 403 ? 'session_not_found' : 'x', msg: 'x' })
    }) as typeof fetch },
  })
}
const wrapper = console.error; console.error = () => {}

test('de Auth-server antwoordt: zoals altijd', async () => {
  assert.equal((await gebruikerVan(client(token(), 200)))?.id, 'marco')
  assert.equal(await gebruikerVan(client(token(), 403)), null, 'ingetrokken sessie blijft geweigerd')
  assert.equal(await gebruikerVan(client(token(), 401)), null)
})

test('een storing of geen antwoord: de nagekeken token telt, nooit wat los in de cookie staat', async () => {
  for (const s of [500, 503, 429, 'nooit'] as const) {
    const u = await gebruikerVan(client(token(), s), 200)
    assert.equal(u?.id, 'marco', String(s)); assert.equal(u?.email, 'marco@voorbeeld.test'); assert.equal(u?.user_metadata.voornaam, 'Marco')
  }
})

test('een storing met een vervalste of verlopen token geeft niemand', async () => {
  const [k, , h] = token().split('.'), vals = `${k}.${b64({ sub: 'bram', exp: nu + 3600 })}.${h}`
  assert.equal(await gebruikerVan(client(vals, 503), 200), null)
  assert.equal(await gebruikerVan(client(token(-60), 503), 200), null)
  console.error = wrapper
})
