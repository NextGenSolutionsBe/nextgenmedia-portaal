// "Geen toegang, neem contact op" enkel als dat zeker is: niet na uitloggen op een ander toestel, een nieuw wachtwoord of een
// storing (security review, 25 dec 2026). Uitvoeren: npx tsx --test tests/geen-toegang-melding.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-nep-databank'

let gebruiker: { id: string; email: string } | null = null, team = false, lid: object | null = null, kantoor: object | null = null
let tabellen: Record<string, any[]> = {}, stuk: string[] = []
class Doorgestuurd extends Error { constructor(public naar: string) { super(naar) } }
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
const leeg = () => null
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'react') return { ...(origineel.call(this, req, parent, isMain) as object), cache: (f: unknown) => f }
  if (req === 'next/navigation') return { redirect: (n: string) => { throw new Doorgestuurd(n) } }
  if (req === 'next/headers') return { headers: () => new Headers(), cookies: () => ({ getAll: () => [] }) }
  if (req === '@/lib/audit') return { logAudit: async () => {} }
  if (req === '@/lib/twofa/server') return { klantTweedeStapOk: async () => true }
  if (req === '@/lib/kantoor/auth') return { resolveKantoorSessie: async () => kantoor }
  if (req === '@/lib/personeel/server') return { leesTeamLid: async () => lid }
  if (req === './kantoor-client') return { KantoorClient: leeg }
  if (req === './team-shell') return { TeamShell: leeg }
  if (req === 'sonner') return { Toaster: leeg }
  if (req === '@/lib/supabase/server') return {
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: gebruiker } }) } }), getSessionUser: async () => gebruiker,
    requireStaff: async () => (team ? gebruiker : null), getStaffRow: async () => null, getUserRole: async () => undefined,
    createAdminSupabaseClient: () => nepDatabank(tabellen, { fout: (v) => (stuk.includes(v.tabel) ? 'databank druk' : null) }),
  }
  return origineel.call(this, req, parent, isMain)
}
;(globalThis as any).React = require('react')
const { naarLogin, requirePortalView } = require('../lib/portal-auth') as typeof import('../lib/portal-auth')
const Start = (require('../app/page') as any).default, Kantoor = (require('../app/kantoor/page') as any).default, Team = (require('../app/team/layout') as any).default
const naar = async (f: () => Promise<unknown>) => { try { await f(); return 'blijft' } catch (e) { if (e instanceof Doorgestuurd) return e.naar; throw e } }
const begin = (o: { wie?: boolean; tabellen?: typeof tabellen; stuk?: string[] } = {}) => { gebruiker = o.wie === false ? null : { id: 'u1', email: ['jan', 'voorbeeld.test'].join('@') }; tabellen = o.tabellen ?? {}; stuk = o.stuk ?? []; team = false; lid = null; kantoor = null }
const GEEN = '/login?reden=geen_toegang'

test('klantapp: sessie weg of een storing = gewoon inloggen, zeker geen toegang = de melding', async () => {
  begin({ wie: false }); assert.equal(await naarLogin(null), '/login')
  for (const s of ['clients', 'client_users']) { begin({ stuk: [s] }); assert.equal(await naarLogin(null), '/login', s) }
  begin({ tabellen: { clients: [{ id: 'k', owner_user_id: 'u1' }] } }); assert.equal(await naarLogin(null), '/login')
  begin(); assert.equal(await naarLogin(null), GEEN)
  assert.equal(await naarLogin({ active: false } as never), GEEN)
  // Dezelfde weg via de guard van een pagina.
  begin({ wie: false }); assert.equal(await naar(() => requirePortalView('contracts')), '/login')
  begin(); assert.equal(await naar(() => requirePortalView('contracts')), GEEN)
  begin({ tabellen: { client_users: [{ id: 's', auth_user_id: 'u1', client_id: 'k', active: false, permissions: {} }] } }); assert.equal(await naar(() => requirePortalView('contracts')), GEEN)
})

test('startpagina: na een mislukte lezing nooit "geen toegang"', async () => {
  begin({ wie: false }); assert.equal(await naar(Start), '/login')
  begin(); assert.equal(await naar(Start), GEEN)
  for (const s of ['user_roles', 'staff_members', 'personeel', 'kantoor_leden']) { begin({ stuk: [s] }); assert.equal(await naar(Start), '/login', s) }
  begin({ tabellen: { user_roles: [{ user_id: 'u1', role: 'client' }] } }); assert.equal(await naar(Start), '/portal')
  begin({ tabellen: { kantoor_leden: [{ id: 'l', auth_user_id: 'u1', actief: true }] } }); assert.equal(await naar(Start), '/kantoor')
})

test('Kantoor en Mijn werk: sessie weg = inloggen, iemand van het team naar zijn eigen omgeving, anders de melding', async () => {
  begin({ wie: false }); assert.equal(await naar(Kantoor), '/login'); assert.equal(await naar(() => Team({ children: null })), '/login')
  begin(); team = true; assert.equal(await naar(Kantoor), '/')
  // Een partner van een bedrijf dat uit staat: geen kringetje tussen / en /kantoor.
  begin({ tabellen: { kantoor_leden: [{ id: 'l', auth_user_id: 'u1', actief: true }] } }); assert.equal(await naar(Kantoor), GEEN)
  begin(); assert.equal(await naar(() => Team({ children: null })), GEEN)
  begin(); kantoor = { bedrijven: [] }; assert.equal(await naar(Kantoor), 'blijft')
})
