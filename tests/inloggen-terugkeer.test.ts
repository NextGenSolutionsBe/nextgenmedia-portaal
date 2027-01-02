// Een link uit een mail (bv. "Rapport bekijken") opent na het inloggen en na de tweede stap
// nog altijd dezelfde pagina, met alles achter het vraagteken.
// Uitvoeren: npx tsx --test tests/inloggen-terugkeer.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { binnenDeApp } from '../lib/doorsturen'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://databank.invalid'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'x'

let claims: any = null
const tabellen: Record<string, any> = { user_roles: { role: 'client' }, user_totp: { actief: true }, twofa_sessies: null }
const db = { from: (t: string) => { const q: any = { select: () => q, eq: () => q, limit: () => q, in: () => q, maybeSingle: async () => ({ data: tabellen[t] ?? null, error: null, status: 200 }), then: (ok: any) => Promise.resolve({ data: [], error: null, status: 200 }).then(ok) }; return q } }

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === '@supabase/ssr') return { createServerClient: () => ({ ...db, auth: { getClaims: async () => ({ data: claims ? { claims } : null, error: null }) } }) }
  if (req.endsWith('supabase/admin-client')) return { createAdminSupabaseClient: () => db }
  return origineel.call(this, req, parent, isMain)
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { updateSession } = require('../lib/supabase/middleware') as typeof import('../lib/supabase/middleware')

const LINK = '/portal/consultancy?tab=sparrapporten&rapport=abc'
const ga = async (pad: string) => new URL((await updateSession(new NextRequest(`https://app.invalid${pad}`))).headers.get('location') ?? 'https://geen.invalid')

test('niet ingelogd: na het inloggen terug naar het rapport', async () => {
  claims = null
  const naar = await ga(LINK)
  assert.equal(naar.pathname, '/login')
  assert.deepEqual([...naar.searchParams.keys()], ['redirect'])
  assert.equal(binnenDeApp(naar.searchParams.get('redirect')), LINK)
  assert.equal((await ga('/portal')).searchParams.get('redirect'), '/portal')
})

test('tweede stap nog te doen: daarna ook terug naar het rapport', async () => {
  claims = { sub: 'u1', session_id: 's1' }
  const naar = await ga(LINK)
  assert.equal(naar.pathname, '/login/verify')
  assert.equal(binnenDeApp(naar.searchParams.get('redirect')), LINK)
})
