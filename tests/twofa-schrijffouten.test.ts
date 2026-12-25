// Tweestapsverificatie als de databank iets weigert: een hapering is nooit "geen app" of "geen intern account",
// de bewaarde herstelcodes blijven werken tot de nieuwe er staan, en wie niet afgemeld kon worden staat in het antwoord.
// Uitvoeren: npx tsx --test tests/twofa-schrijffouten.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server'
import { genereerHerstelcodes, hashHerstelcode, normaliseerHerstelcode, versleutel } from '../lib/twofa/geheimen'
import { codeVoor, nieuwGeheim } from '../lib/twofa/totp'

const KLANT = '11111111-1111-4111-8111-111111111111', BAAS = '22222222-2222-4222-8222-222222222222', COLLEGA = '33333333-3333-4333-8333-333333333333'
const sleutel = randomBytes(32)
process.env.TOTP_ENC_KEY = sleutel.toString('base64')
const [HERSTEL] = genereerHerstelcodes(), NIEUW = nieuwGeheim()

let db: any, ik = KLANT, stuk: string[] = []
const token = () => `x.${Buffer.from(JSON.stringify({ session_id: `sessie-${ik}` })).toString('base64url')}.y`
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, requireAdmin: async () => (ik === BAAS ? { id: BAAS } : null),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: ik, email: ['test', 'voorbeeld.test'].join('@') } } }), getSession: async () => ({ data: { session: { access_token: token() } } }) } }),
  },
  // Het wachtwoord klopt altijd, de teller zit nooit vol en er vertrekt nooit iets.
  '@supabase/supabase-js': { createClient: () => ({ auth: { signInWithPassword: async () => ({ data: { session: {} }, error: null }), signOut: async () => ({ error: null }) } }) },
  '@/lib/rate-limit': { rateLimit: async () => ({ allowed: true }), rateLimitKijk: async () => true, telPoging: async () => {}, reserveerPoging: async () => 1, geefPogingVrij: async () => {} },
  '@/lib/audit': { logAudit: async () => null, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/email': { sendEmail: async () => ({ ok: true }), baseUrl: () => 'https://app.test' },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in nep) return nep[req]
  return req === 'react' ? { ...(oud.call(this, req, parent, isMain) as object), cache: (f: unknown) => f } : oud.call(this, req, parent, isMain)
}
const server = require('../lib/twofa/server') as typeof import('../lib/twofa/server')
const herstelcodes = require('../app/api/auth/2fa/herstelcodes/route') as typeof import('../app/api/auth/2fa/herstelcodes/route')
const uitschakelen = require('../app/api/auth/2fa/totp/uitschakelen/route') as typeof import('../app/api/auth/2fa/totp/uitschakelen/route')
const bevestig = require('../app/api/auth/2fa/totp/bevestig/route') as typeof import('../app/api/auth/2fa/totp/bevestig/route')
const beheer = require('../app/api/admin/login-settings/2fa/route') as typeof import('../app/api/admin/login-settings/2fa/route')

const begin = (wie = KLANT) => {
  ik = wie; stuk = []
  const sessie = (user_id: string, session_id = `sessie-${user_id}`) => ({ session_id, user_id, verloopt_op: new Date(Date.now() + 3600_000).toISOString() })
  db = Object.assign(nepDatabank({
    user_roles: [{ user_id: BAAS, role: 'admin' }],
    staff_members: [{ auth_user_id: COLLEGA, name: 'Collega', active: true }],
    // Ook de beheerder heeft een klantdossier: dan mag hij bij een hapering nooit als klant tellen.
    clients: [{ id: 'k1', owner_user_id: KLANT }, { id: 'k2', owner_user_id: BAAS }],
    user_totp: [
      { user_id: KLANT, actief: true, setup_secret_enc: versleutel(sleutel, NIEUW), setup_gestart_op: new Date().toISOString() },
      { user_id: COLLEGA, actief: true },
    ],
    user_herstelcodes: [{ user_id: KLANT, code_hash: hashHerstelcode(sleutel, normaliseerHerstelcode(HERSTEL)!) }, { user_id: KLANT, code_hash: 'tweede' }, { user_id: COLLEGA, code_hash: 'collega' }],
    twofa_sessies: [sessie(KLANT), sessie(KLANT, 'ander-toestel'), sessie(BAAS), sessie(COLLEGA)],
    mcp_oauth_tokens: [{ user_id: COLLEGA, revoked_at: null }],
  }), { auth: { admin: { signOut: async () => ({ error: null }), getUserById: async () => ({ data: { user: null }, error: null }) } } })
  db.fout = (t: string, s: string) => (stuk.includes(`${t}.${s}`) ? 'databank bezet' : undefined)
}
beforeEach(() => begin())
const codes = () => db.tabellen.user_herstelcodes.filter((r: Rij) => r.user_id === KLANT).map((r: Rij) => r.code_hash)
const sessies = (wie: string) => db.tabellen.twofa_sessies.filter((r: Rij) => r.user_id === wie).length
const vraag = (b: object) => new NextRequest('https://app.test/api', { method: 'POST', headers: { origin: 'https://app.test', host: 'app.test' }, body: JSON.stringify(b) })

test('de databank antwoordt niet: een fout, nooit "geen intern account" of "nog geen app"', async () => {
  assert.deepEqual([await server.accountRol(BAAS), await server.accountRol(COLLEGA), await server.accountRol(KLANT)], ['admin', 'employee', 'klant'])
  assert.deepEqual([await server.appActief(KLANT), await server.appActief(BAAS)], [true, false])
  stuk = ['user_roles.select']
  await assert.rejects(server.accountRol(BAAS))
  stuk = ['staff_members.select']
  await assert.rejects(server.accountRol(COLLEGA))
  stuk = ['user_totp.select']
  await assert.rejects(server.appActief(KLANT))
})

test('nieuwe herstelcodes: tot ze bewaard zijn, blijven de vorige werken', async () => {
  const o = server.supabaseOpslag(), vorige = codes()
  for (const wat of ['insert', 'delete']) {
    stuk = [`user_herstelcodes.${wat}`]
    await assert.rejects(o.vervangHerstelcodes(KLANT, ['a', 'b']))
    assert.deepEqual(codes().slice(0, 2), vorige, wat)
  }
  stuk = []
  await o.vervangHerstelcodes(KLANT, ['c', 'd'])
  assert.deepEqual(codes(), ['c', 'd'])
  await o.vervangHerstelcodes(KLANT, [])
  assert.deepEqual(codes(), [])
  assert.equal(db.tabellen.user_herstelcodes.length, 1, 'die van iemand anders blijven')
})

test('andere toestellen uitloggen lukt niet: de wijziging geldt, en het antwoord zegt het', async () => {
  const acties: [string, () => Promise<Response>, boolean][] = [
    ['herstelcodes', () => herstelcodes.POST(vraag({ wachtwoord: 'x', herstelcode: HERSTEL })), true],
    ['uitschakelen', () => uitschakelen.POST(vraag({ wachtwoord: 'x', herstelcode: HERSTEL })), true],
    ['nieuwe telefoon', () => bevestig.POST(vraag({ code: codeVoor(NIEUW, Date.now()) })), true],
    // Een eerste app: elk ander toestel krijgt vanzelf de vraag om een code.
    ['eerste app', () => { db.tabellen.user_totp[0].actief = false; return bevestig.POST(vraag({ code: codeVoor(NIEUW, Date.now()) })) }, false],
  ]
  for (const [naam, doe, zegtHet] of acties) {
    begin()
    const goed = await doe(), j = await goed.json()
    assert.deepEqual([goed.status, j.ok, 'waarschuwing' in j, sessies(KLANT)], [200, true, false, 1], naam)
    begin()
    stuk = ['twofa_sessies.delete']
    const mis = await doe(), m = await mis.json()
    assert.deepEqual([mis.status, m.ok, /Log daar zelf uit/.test(m.waarschuwing ?? '')], [200, true, zegtHet], naam)
  }
})

test('de app van een collega resetten: niet overal afgemeld is geen "gelukt", nog eens klikken maakt het af', async () => {
  const reset = () => beheer.POST(vraag({ actie: 'resetten', authUserId: COLLEGA, wachtwoord: 'x' }))
  for (const wat of ['twofa_sessies.delete', 'mcp_oauth_tokens.update']) {
    begin(BAAS)
    stuk = [wat]
    const mis = await reset()
    assert.equal(mis.status, 503, wat)
    assert.match((await mis.json()).error, /overal afmelden lukte niet/)
    stuk = []
    assert.equal((await reset()).status, 200)
    assert.deepEqual([sessies(COLLEGA), db.tabellen.user_totp.some((r: Rij) => r.user_id === COLLEGA), !!db.tabellen.mcp_oauth_tokens[0].revoked_at], [0, false, true])
  }
})
