// Een link op het scherm en de middleware moeten hetzelfde zeggen: wie een link ziet, komt er ook. Vroeger zag een medewerker
// een link naar Instellingen en stond hij plots op het Command Center. Uitvoeren: npx tsx --test tests/links-zoals-middleware.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proef.supabase.test'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
console.error = () => {}
const M = Module as any, vorige = M._load
let wie = '', rijen: Record<string, unknown[]> = {}
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@supabase/ssr') return { createServerClient: () => ({ auth: {
    getClaims: async () => ({ data: { claims: { sub: wie, session_id: `s-${wie}` } }, error: null }), getUser: async () => ({ data: { user: { id: wie } }, error: null }), getSession: async () => ({ data: { session: null } }),
  } }) }
  return vorige.call(this, req, ...rest)
}
globalThis.fetch = (async (input: any) => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  return new Response(JSON.stringify(rijen[u.pathname.split('/').pop()!] ?? []), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { updateSession } = require('../lib/supabase/middleware') as typeof import('../lib/supabase/middleware')
const { vergeetInstellingenCache } = require('../lib/instellingen/edge') as typeof import('../lib/instellingen/edge')
const { NextRequest } = require('next/server') as typeof import('next/server')
const { openModules, samenvoegen, rolVanStaff } = require('../lib/instellingen/model') as any
const { paginaModules } = require('../lib/staff') as typeof import('../lib/staff')
const { isDisabledPath } = require('../lib/features') as typeof import('../lib/features')
const { START_SJABLONEN } = require('../lib/team/rollen') as typeof import('../lib/team/rollen')

/** Elke adminpagina in de map app/admin, met een vaste id voor de mappen tussen haakjes. */
const paginas = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? paginas(join(map, f.name)) : f.name === 'page.tsx' ? [map] : []))
  .map((p) => p.replace(/^app/, '').replace(/\[[^\]]+\]/g, 'x'))

let nr = 0
/** Komt deze medewerker op die pagina volgens de echte middleware? */
async function komtBinnen(pad: string, staff: { rol: string; permissions: string[] }, instellingen: Record<string, unknown>) {
  wie = `00000000-0000-4000-8000-${String(++nr).padStart(12, '0')}`
  rijen = {
    user_roles: [], staff_members: [{ active: true, name: 'Test', bedrijven: null, ...staff }], app_settings: Object.entries(instellingen).map(([key, value]) => ({ key, value })),
    twofa_sessies: [{ user_id: wie, verloopt_op: new Date(Date.now() + 3_600_000).toISOString() }],
  }
  vergeetInstellingenCache()
  const r = await updateSession(new NextRequest(`https://app.voorbeeld.test${pad}`))
  return !r.headers.get('location')
}

test('elke pagina, voor elke startrol, met verborgen of dichte modules: de link staat er enkel als de middleware je doorlaat', async () => {
  // Wat uit staat (lib/features.ts), staat voor iedereen uit en heeft nergens een link.
  const alle = [...new Set(paginas('app/admin'))].filter((p) => p !== '/admin' && !isDisabledPath(p))
  assert.ok(alle.length > 60)
  const verborgen = { modules: { opleveringen: { zichtbaar: false }, offertes: { zichtbaar: false } } }
  const mensen: [string, string, string[], Record<string, unknown>][] = [
    ...START_SJABLONEN.filter((s) => s.modules.length).map((s) => [s.key, s.rol ?? 'medewerker', [...s.modules] as string[], {}] as [string, string, string[], Record<string, unknown>]),
    ['klanten, facturen en offertes', 'medewerker', ['clients', 'invoices', 'offertes', 'opleveringen'], {}],
    ['idem met verborgen modules', 'medewerker', ['clients', 'invoices', 'offertes', 'opleveringen'], verborgen],
    ['beheerder', 'beheerder', ['clients'], {}], ['alleen lezen', 'alleen_lezen', ['clients', 'contracts'], {}], ['onbekende sleutel', 'medewerker', ['bestaat_niet', 'instellingen', 'werknemers'], {}], ['niets', 'medewerker', [], {}],
  ]
  const fout: string[] = []
  let dicht = 0, open = 0
  for (const [naam, rol, permissions, instellingen] of mensen) {
    const mijn = openModules(samenvoegen(instellingen), { rol: rolVanStaff(rol), modules: permissions }) as string[]
    for (const pad of alle) {
      const nodig = paginaModules(pad), link = !nodig || nodig.some((m: string) => mijn.includes(m)), echt = await komtBinnen(pad, { rol, permissions }, instellingen)
      if (link !== echt) fout.push(`${naam} ${pad}: link ${link ? 'ja' : 'nee'}, middleware ${echt ? 'ja' : 'nee'}`)
      if (echt) open++; else dicht++
    }
  }
  assert.deepEqual(fout, [])
  assert.ok(open > 100 && dicht > 100, `te weinig verschil om iets te bewijzen (${open} open, ${dicht} dicht)`)
})
