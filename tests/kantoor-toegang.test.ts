// Kantoor: ons eigen team pas na de tweede stap, een partner met enkel zijn wachtwoord.
// Uitvoeren: npx tsx --test tests/kantoor-toegang.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

const eigen = { id: 'b-eigen', naam: 'Wij', is_eigen: true, email: null, actief: true }
const partner = { id: 'b-partner', naam: 'Partner', is_eigen: false, email: null, actief: true }
let staat = { rol: null as string | null, staff: false, stap: false, fout: '' }

const nepAdmin = () => ({
  from: (naam: string) => {
    const data = naam === 'kantoor_leden' ? [{ id: 'l1', bedrijf_id: partner.id, auth_user_id: 'u1', kantoor_bedrijven: partner }] : [eigen]
    const q: any = { select: () => q, or: () => q, eq: () => q, order: () => q, maybeSingle: async () => naam === staat.fout ? { data: null, error: { message: 'timeout' } } : { data: naam === 'user_roles' ? (staat.rol ? { role: staat.rol } : null) : (staat.staff ? { active: true } : null), error: null }, then: (ok: any) => Promise.resolve(naam === staat.fout ? { data: null, error: { message: 'timeout' } } : { data, error: null }).then(ok) }
    return q
  },
})
const M = Module as any
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'react') return { cache: (f: unknown) => f }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: nepAdmin, getSessionUser: async () => ({ id: 'u1', email: null }) }
  if (req === '@/lib/twofa/server') return { tweedeStapVoltooid: async () => staat.stap }
  return origineel.call(this, req, parent, isMain)
}
const { resolveKantoorSessie } = require('../lib/kantoor/auth') as typeof import('../lib/kantoor/auth')

test('beheerder en medewerker: enkel na de tweede stap', async () => {
  staat = { rol: 'admin', staff: false, stap: false, fout: '' }
  assert.equal(await resolveKantoorSessie(), null)
  staat.stap = true
  assert.equal((await resolveKantoorSessie())?.isAdmin, true)
  staat = { rol: null, staff: true, stap: false, fout: '' }
  assert.equal(await resolveKantoorSessie(), null)
})

test('partner: met zijn wachtwoord, enkel zijn eigen bedrijf', async () => {
  staat = { rol: null, staff: false, stap: false, fout: '' }
  const s = await resolveKantoorSessie()
  assert.deepEqual([s?.isAdmin, s?.bedrijven.map((b) => b.id)], [false, ['b-partner']])
})

test('rol of medewerker niet te lezen: geen toegang, ook niet als partner', async () => {
  staat = { rol: 'admin', staff: false, stap: false, fout: 'user_roles' }
  assert.equal(await resolveKantoorSessie(), null)
  staat = { rol: null, staff: true, stap: false, fout: 'staff_members' }
  assert.equal(await resolveKantoorSessie(), null)
})

test('de aanroeper weet of het zeker geen lid is, of dat een lezing mislukte', async () => {
  for (const fout of ['user_roles', 'staff_members', 'kantoor_leden']) {
    staat = { rol: null, staff: false, stap: false, fout }
    const twijfel = { ja: false }
    assert.equal(await resolveKantoorSessie(twijfel), null, fout)
    assert.equal(twijfel.ja, true, fout)
  }
  staat = { rol: null, staff: true, stap: false, fout: '' }
  const zeker = { ja: false }
  assert.equal(await resolveKantoorSessie(zeker), null)
  assert.equal(zeker.ja, false)
})
