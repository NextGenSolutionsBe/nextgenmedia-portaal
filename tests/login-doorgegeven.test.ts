// Een login krijgt een ander e-mailadres: wie er met het vorige nog in zit, moet eruit. Subaccount van een klant,
// medewerker, hoofdbeheerder en de oude werknemersroute. Ook zijn Claude-connectors en een lopende Remote control,
// en adres en wachtwoord samen veranderen allebei of geen van beide (review 25 dec 2026).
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
let stuk: 'sessies' | 'rij' | 'connectors' | 'remote' | 'alles' | 'weg' | null = null
const STUK: Record<string, string[]> = { rij: ['client_users', 'staff_members'], connectors: ['mcp_oauth_tokens'], remote: ['remote_sessies'], alles: ['mcp_oauth_tokens', 'remote_sessies'] }
const ZWAK = 'wachtwoord123', BEZET = adres('bezet')
let logboek: any[] = []
const db: any = {
  from: (t: string) => {
    if (stuk === 'weg' && STUK.alles.includes(t)) throw new Error('geen verbinding')
    return nepDatabank(tabellen, { fout: (tabel, soort) => soort === 'update' && !!stuk && STUK[stuk]?.includes(tabel) && 'kapot' }).from(t)
  },
  rpc: async (naam: string, a: any) => {
    if (naam !== 'trek_auth_sessies_in' || stuk === 'sessies' || stuk === 'alles') return { data: null, error: { message: 'kapot' } }
    sessies = sessies.filter((u) => u !== a.p_user)
    return { data: 1, error: null }
  },
  auth: { admin: {
    // Zoals Supabase: een nieuw wachtwoord beëindigt de sessies, een ander adres niet. Weigert het iets, dan verandert er in die vraag niets.
    updateUserById: async (uid: string, p: any) => {
      if (p.password === ZWAK) return { data: {}, error: { message: 'Password is known to be weak and easy to guess, please choose a different one.' } }
      if (p.email === BEZET) return { data: {}, error: { message: 'A user with this email address has already been registered' } }
      if (p.email) logins[uid] = p.email
      if (p.password) sessies = sessies.filter((u) => u !== uid)
      return { data: {}, error: null }
    },
    getUserById: async (uid: string) => ({ data: { user: { id: uid, email: logins[uid] } }, error: null }),
  } },
}
const nep: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} }, 'next/headers': { headers: async () => new Headers(), cookies: async () => ({ getAll: () => [] }) },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, createClient: async () => db, requireAdmin: async () => ({ id: ik, email: adres('ik') }) },
  '@/lib/instellingen/api': { eisHoofdbeheerder: async () => ({ ok: true, persoon: { userId: ik, email: adres('ik') } }) },
  '@/lib/instellingen/medewerkers-server': { loginOokVoor: async () => [] },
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

const VROEGER = '2026-12-01T10:00:00.000Z'
/** Wie nog ingelogd is, nog een Claude-connector heeft en nog een laptop overneemt. */
const nogBinnen = () => [sessies, tabellen.mcp_oauth_tokens.filter((c) => !c.revoked_at).map((c) => c.user_id), tabellen.remote_sessies.filter((r) => r.status === 'verbonden').map((r) => r.gebruiker_id)]

beforeEach(() => {
  ik = IK; stuk = null; logboek = []
  logins = { [UID]: adres('oud'), [IK]: adres('ik') }
  sessies = [UID, IK]
  tabellen = {
    client_users: [{ id: SUB, client_id: KLANT, auth_user_id: UID, email: adres('oud'), name: 'Vorige', active: true, permissions: {} }],
    staff_members: [{ id: WERKNEMER, auth_user_id: UID, email: adres('oud'), name: 'Vorige', active: true, rol: 'medewerker', permissions: [], verwijderd_at: null }],
    user_roles: [{ user_id: UID, role: 'admin' }, { user_id: IK, role: 'admin' }],
    twofa_sessies: [{ id: 't1', user_id: UID }, { id: 't2', user_id: IK }],
    mcp_oauth_tokens: [{ id: 'c1', user_id: UID, revoked_at: null }, { id: 'c2', user_id: UID, revoked_at: VROEGER }, { id: 'c3', user_id: IK, revoked_at: null }],
    remote_sessies: [{ id: 'r1', apparaat_id: 'laptop1', gebruiker_id: UID, status: 'verbonden' }, { id: 'r2', apparaat_id: 'laptop2', gebruiker_id: IK, status: 'verbonden' }],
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

for (const l of LOGINS) {
  test(`${l.naam}: ander adres, ook de Claude-connectors en Remote control van de vorige houder stoppen`, async () => {
    assert.equal((await l.stuur({ email: adres('opvolger') })).body.waarschuwing, undefined)
    assert.deepEqual(nogBinnen(), [[IK], [IK], [IK]])
    assert.equal(tabellen.mcp_oauth_tokens[1].revoked_at, VROEGER)
  })

  test(`${l.naam}: hetzelfde adres laat connectors en Remote control met rust`, async () => {
    assert.equal((await l.stuur({ email: adres('oud') })).status, 200)
    assert.deepEqual(nogBinnen(), [[UID, IK], [UID, IK], [UID, IK]])
  })

  test(`${l.naam}: connectors intrekken of Remote control stoppen lukt niet, het adres verandert en het scherm zegt wat wel helpt`, async () => {
    for (const [wat, zegt, zwijgt] of [
      ['connectors', /connectors intrekken lukte niet.*reset dan ook de tweestapsverificatie/, /uitgelogd|wachtwoord|Remote control/],
      ['remote', /Remote control stoppen lukte niet.*zet Remote control dan uit op die laptop/, /uitgelogd|wachtwoord|connector/],
      ['alles', /niet uitgelogd worden.*nieuw wachtwoord.*connectors intrekken lukte niet.*Remote control stoppen lukte niet/, /undefined|null|false/],
      ['weg', /connectors intrekken lukte niet.*Remote control stoppen lukte niet/, /uitgelogd|geen verbinding/],
    ] as const) {
      stuk = wat; sessies = [UID, IK]
      const r = await l.stuur({ email: adres(`opvolger-${wat}`) })
      assert.equal(r.status, 200)
      assert.equal(logins[UID], adres(`opvolger-${wat}`))
      assert.match(r.body.waarschuwing, zegt)
      assert.doesNotMatch(r.body.waarschuwing, zwijgt)
      assert.deepEqual(sessies, wat === 'alles' ? [UID, IK] : [IK])
    }
  })

  test(`${l.naam}: adres en wachtwoord samen, geweigerd = niets veranderd`, async () => {
    for (const [body, fout] of [
      [{ email: adres('opvolger'), password: ZWAK }, /weak/],
      [{ email: adres('opvolger'), password: 'kort' }, /minstens 8 tekens/],
      [{ email: BEZET, password: 'een-goed-wachtwoord' }, l.eigen ? /al in gebruik als login/ : /already/],
    ] as const) {
      const r = await l.stuur(body)
      assert.equal(r.status, 400)
      assert.match(r.body.error, fout)
      assert.equal(logins[UID], adres('oud'))
      if (l.rij) assert.equal(l.rij().email, adres('oud'))
      assert.deepEqual([nogBinnen(), logboek], [[[UID, IK], [UID, IK], [UID, IK]], []])
    }
    const r = await l.stuur({ email: adres('opvolger'), password: 'een-goed-wachtwoord' })
    assert.equal(r.status, 200)
    assert.equal(logins[UID], adres('opvolger'))
    if (l.rij) assert.equal(l.rij().email, adres('opvolger'))
    assert.deepEqual(nogBinnen(), [[IK], [IK], [IK]])
  })

  if (l.eigen) test(`${l.naam}: je eigen adres aanpassen laat je connectors en Remote control staan`, async () => {
    ik = UID
    assert.equal((await l.stuur({ email: adres('nieuw') })).status, 200)
    assert.deepEqual(nogBinnen(), [[UID, IK], [UID, IK], [UID, IK]])
  })
}

test('enkel een nieuw wachtwoord: de login krijgt het, het adres blijft en er is geen waarschuwing', async () => {
  for (const l of LOGINS) {
    sessies = [UID, IK]
    const r = await l.stuur({ password: 'een-goed-wachtwoord' })
    assert.deepEqual([r.status, r.body.waarschuwing, logins[UID], sessies], [200, undefined, adres('oud'), [IK]])
    assert.match((await l.stuur({ password: ZWAK })).body.error, /weak/)
  }
})

// ── Hij mag niets meer, maar neemt op dat moment nog een laptop over ────────

test('recht Remote control weg of account dicht, en zijn overname is niet te stoppen: het scherm zegt het, en nog eens maakt het af', async () => {
  db.auth.admin.listUsers = async () => ({ data: { users: [{ id: UID }, { id: IK }] }, error: null })
  const [, medewerker, hoofdbeheerder, oudeRoute] = LOGINS
  for (const [l, body, zegt] of [
    [medewerker, { permissions: [] }, /rechten zijn aangepast, maar een lopende Remote control stoppen lukte niet.*Bewaar nog eens/],
    [oudeRoute, { permissions: [] }, /een lopende Remote control stoppen lukte niet.*Bewaar nog eens/],
    [oudeRoute, { active: false }, /een lopende Remote control stoppen lukte niet/],
    [medewerker, { actief: false }, /geblokkeerd, maar wie nog ingelogd is kon niet uitgelogd worden/],
    [hoofdbeheerder, { actief: false }, /gedeactiveerd, maar wie nog ingelogd is kon niet uitgelogd worden/],
  ] as const) {
    stuk = 'remote'
    const mis = await l.stuur(body)
    assert.equal(mis.status, 200)
    assert.match(mis.body.waarschuwing ?? '', zegt, `${l.naam} ${JSON.stringify(body)}`)
    assert.deepEqual(nogBinnen()[2], [UID, IK])
    stuk = null
    assert.equal((await l.stuur(body)).body.waarschuwing, undefined)
    assert.deepEqual(nogBinnen()[2], [IK])
    tabellen.remote_sessies[0].status = 'verbonden'
  }
  assert.match(logboek[0].summary, /Remote control stoppen mislukt/)
})

test('wie Remote control houdt, houdt ook zijn lopende sessie', async () => {
  for (const l of [LOGINS[1], LOGINS[3]]) {
    stuk = 'remote'
    assert.equal((await l.stuur({ permissions: ['remote'] })).body.waarschuwing, undefined)
    assert.deepEqual(nogBinnen()[2], [UID, IK])
  }
})

test('definitief verwijderd en zijn overname is niet te stoppen: enkel als de login blijft bestaan, moet je dat weten', async () => {
  const lib = nep['@/lib/instellingen/medewerkers-server'] as { loginOokVoor: () => Promise<string[]> }, echt = lib.loginOokVoor
  db.auth.admin.deleteUser = async () => ({ error: null })
  try {
    for (const [ook, mis] of [[['klant'], true], [['klant'], false], [[], true]] as [string[], boolean][]) {
      lib.loginOokVoor = async () => ook
      stuk = mis ? 'remote' : null
      const r = await medewerkers.DELETE(new NextRequest('https://app.test/api?definitief=1', { method: 'DELETE' }), { params: Promise.resolve({ id: WERKNEMER }) })
      const { ok, waarschuwing } = await r.json()
      assert.equal(ok, true)
      if (ook.length && mis) assert.match(waarschuwing, /verwijderd, maar een lopende Remote control stoppen lukte niet/)
      else assert.equal(waarschuwing, undefined)
      tabellen.staff_members = [{ id: WERKNEMER, auth_user_id: UID, email: adres('oud'), name: 'Vorige', active: true, verwijderd_at: null }]
      tabellen.remote_sessies[0].status = 'verbonden'
    }
  } finally { lib.loginOokVoor = echt }
})
