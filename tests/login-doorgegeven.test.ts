// Een login krijgt een ander e-mailadres: wie er met het vorige nog in zit, moet eruit. Subaccount van een klant,
// medewerker, hoofdbeheerder en de oude werknemersroute (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/login-doorgegeven.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'
import { ADMIN_ID_PREFIX } from '../lib/instellingen/medewerkers'

const adres = (deel: string) => [deel, 'voorbeeld.test'].join('@')
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [KLANT, SUB, WERKNEMER, UID, IK] = [1, 2, 3, 4, 5].map(id)

let tabellen: Record<string, any[]> = {}
let logins: Record<string, string> = {}
let sessies: string[] = []
let ik = IK
let stuk: 'sessies' | 'rij' | null = null
let logboek: any[] = []
const db: any = {
  from: (t: string) => nepDatabank(tabellen, { fout: (tabel, soort) => stuk === 'rij' && soort === 'update' && ['client_users', 'staff_members'].includes(tabel) && 'kapot' }).from(t),
  rpc: async (naam: string, a: any) => {
    if (naam !== 'trek_auth_sessies_in' || stuk === 'sessies') return { data: null, error: { message: 'kapot' } }
    sessies = sessies.filter((u) => u !== a.p_user)
    return { data: 1, error: null }
  },
  auth: { admin: {
    // Zoals Supabase: een nieuw wachtwoord beëindigt de sessies, een ander adres niet.
    updateUserById: async (uid: string, p: any) => { if (p.email) logins[uid] = p.email; if (p.password) sessies = sessies.filter((u) => u !== uid); return { data: {}, error: null } },
    getUserById: async (uid: string) => ({ data: { user: { id: uid, email: logins[uid] } }, error: null }),
  } },
}
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} }, 'next/headers': { headers: async () => new Headers(), cookies: async () => ({ getAll: () => [] }) },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, createClient: async () => db, requireAdmin: async () => ({ id: ik, email: adres('ik') }) },
  '@/lib/instellingen/api': { eisHoofdbeheerder: async () => ({ ok: true, persoon: { userId: ik, email: adres('ik') } }) },
  '@/lib/instellingen/medewerkers-server': { loginOokVoor: async () => [] },
  '@/lib/remote/server': { stopSessiesVan: async () => {} },
  '@/lib/audit': { logAudit: async (r: any) => { logboek.push(r) }, requestMeta: () => ({}) },
}
const M = Module as any, oud = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req in nep) return nep[req]
  return req === 'react' ? { ...oud.call(this, req, ...rest), cache: (f: unknown) => f } : oud.call(this, req, ...rest)
}
const patch = (route: any, params: object) => async (body: object) => {
  const r = await route.PATCH(new NextRequest('https://app.test/api', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve(params) })
  return { status: r.status, body: await r.json() }
}
const medewerkers = require('../app/api/admin/instellingen/medewerkers/[id]/route')
const LOGINS = [
  { naam: 'subaccount', stuur: patch(require('../app/api/admin/clients/[id]/users/[userId]/route'), { id: KLANT, userId: SUB }), rij: () => tabellen.client_users[0], eigen: false },
  { naam: 'medewerker', stuur: patch(medewerkers, { id: WERKNEMER }), rij: () => tabellen.staff_members[0], eigen: true },
  { naam: 'hoofdbeheerder', stuur: patch(medewerkers, { id: `${ADMIN_ID_PREFIX}${UID}` }), rij: null, eigen: true },
  { naam: 'werknemer (oude route)', stuur: patch(require('../app/api/admin/staff/[id]/route'), { id: WERKNEMER }), rij: () => tabellen.staff_members[0], eigen: true },
]

beforeEach(() => {
  ik = IK; stuk = null; logboek = []
  logins = { [UID]: adres('oud'), [IK]: adres('ik') }
  sessies = [UID, IK]
  tabellen = {
    client_users: [{ id: SUB, client_id: KLANT, auth_user_id: UID, email: adres('oud'), name: 'Vorige', active: true, permissions: {} }],
    staff_members: [{ id: WERKNEMER, auth_user_id: UID, email: adres('oud'), name: 'Vorige', active: true, rol: 'medewerker', permissions: [], verwijderd_at: null }],
    user_roles: [{ user_id: UID, role: 'admin' }, { user_id: IK, role: 'admin' }],
    twofa_sessies: [{ id: 't1', user_id: UID }, { id: 't2', user_id: IK }],
  }
})

for (const l of LOGINS) {
  test(`${l.naam}: ander adres, de vorige houder is eruit en de rest blijft ingelogd`, async () => {
    const r = await l.stuur({ email: ` ${adres('opvolger').toUpperCase()} ` })
    assert.equal(r.status, 200)
    assert.equal(r.body.waarschuwing, undefined)
    assert.equal(logins[UID], adres('opvolger'))
    if (l.rij) assert.equal(l.rij().email, adres('opvolger'))
    assert.deepEqual(sessies, [IK])
    assert.deepEqual(tabellen.twofa_sessies.map((s) => s.user_id), [IK])
  })

  test(`${l.naam}: hetzelfde adres bewaren logt niemand uit`, async () => {
    for (const body of [{ email: adres('oud') }, { email: ` ${adres('oud').toUpperCase()}` }, { voornaam: 'Vorige', name: 'Vorige' }]) {
      assert.equal((await l.stuur(body)).status, 200)
      assert.deepEqual(sessies, [UID, IK])
      assert.equal(tabellen.twofa_sessies.length, 2)
    }
  })

  test(`${l.naam}: uitloggen lukt niet, dan zegt het scherm dat`, async () => {
    stuk = 'sessies'
    const r = await l.stuur({ email: adres('opvolger') })
    assert.equal(r.status, 200)
    assert.match(r.body.waarschuwing, /niet uitgelogd worden/)
    assert.equal(logins[UID], adres('opvolger'))
  })

  if (l.rij) test(`${l.naam}: bewaren mislukt, dan wordt niemand uitgelogd`, async () => {
    stuk = 'rij'
    assert.equal((await l.stuur({ email: adres('opvolger') })).status, 400)
    assert.deepEqual(sessies, [UID, IK])
  })

  if (l.eigen) test(`${l.naam}: je eigen adres aanpassen logt je niet uit`, async () => {
    ik = UID
    assert.equal((await l.stuur({ email: adres('nieuw') })).status, 200)
    assert.equal(logins[UID], adres('nieuw'))
    assert.deepEqual(sessies, [UID, IK])
  })
}

test('een waarschuwing over de login zelf gaat voor, en het logboek zegt ook dat uitloggen mislukte', async () => {
  stuk = 'sessies'
  const r = await LOGINS[1].stuur({ actief: false, email: adres('opvolger') })
  assert.match(r.body.waarschuwing, /geblokkeerd/)
  assert.match(logboek[0].summary, /uitloggen mislukt/)
})
