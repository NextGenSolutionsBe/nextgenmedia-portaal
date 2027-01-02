// Een shoot bevestigen met de persoonlijke link: iemand van het team doet dat nooit in naam van de ontvanger, ook niet als
// zijn rol even niet te lezen is. Uitvoeren: npx tsx --test tests/shoot-bevestigen-team.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { createHash } from 'crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const BEHEERDER = ID(1), MEDEWERKER = ID(2), KLANT = ID(3), SHOOT = ID(10), TOKEN = 'testtoken'.repeat(5)

let bank: any, ingelogd: string | null = null
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  // `cache` bestaat enkel in de serverversie van React.
  if (req === 'react') return { ...vorige.call(this, req, parent, isMain), cache: (f: unknown) => f }
  if (req === 'next/headers') return { headers: async () => new Headers(), cookies: async () => ({ getAll: () => [] }) }
  if (req === '@supabase/ssr') return { createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: ingelogd ? { id: ingelogd } : null }, error: null }) } }) }
  if (req.endsWith('/admin-client')) return { createAdminSupabaseClient: () => bank }
  return vorige.call(this, req, parent, isMain)
}
const { POST } = require('../app/api/shoot/[token]/bevestigen/route') as typeof import('../app/api/shoot/[token]/bevestigen/route')

/** Bevestigen als deze persoon (null = niet ingelogd). `mis` = de tabel die niet te lezen is. Geeft de status en of het bewaard is. */
async function bevestig(wie: string | null, mis?: string) {
  ingelogd = wie
  bank = nepDatabank({
    user_roles: [{ user_id: BEHEERDER, role: 'admin' }, { user_id: KLANT, role: 'client' }], staff_members: [{ auth_user_id: MEDEWERKER, active: true }],
    shoot_links: [{ id: ID(11), shoot_id: SHOOT, token_hash: createHash('sha256').update(`shoot-link:${TOKEN}`).digest('hex'), verloopt_op: '2999-01-01T00:00:00Z', bevestigd_op: null }],
    shoot_briefings: [{ id: SHOOT, client_id: ID(20), titel: 'Reels', status: 'gepland', shoot_date: null, versie: 1 }], shoot_script_opnames: [], clients: [{ id: ID(20), company_name: 'Klant A' }],
  })
  bank.fout = (t: string, s: string) => (t === mis && s === 'select' ? 'canceling statement due to statement timeout' : undefined)
  const r = await POST({} as never, { params: Promise.resolve({ token: TOKEN }) })
  return [r.status, !!bank.tabellen.shoot_links[0].bevestigd_op]
}

test('het team bevestigt niet in naam van de ontvanger, ook niet als de rol niet te lezen is', async () => {
  assert.deepEqual([await bevestig(BEHEERDER), await bevestig(MEDEWERKER)], [[403, false], [403, false]])
  assert.deepEqual([await bevestig(BEHEERDER, 'user_roles'), await bevestig(MEDEWERKER, 'staff_members')], [[500, false], [500, false]])
})

test('de ontvanger bevestigt zoals altijd, ingelogd in de klantapp of niet', async () => {
  assert.deepEqual([await bevestig(KLANT), await bevestig(null), await bevestig(null, 'user_roles')], [[200, true], [200, true], [200, true]])
})
