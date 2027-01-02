// Tweestapsverificatie als de databank iets weigert: een hapering is nooit "geen app" of "geen intern account",
// de bewaarde herstelcodes blijven werken tot de nieuwe er staan, nieuwe herstelcodes krijg je altijd te zien, en wie
// niet afgemeld kon worden staat in het antwoord.
// Uitvoeren: npx tsx --test tests/twofa-schrijffouten.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server'
import { genereerHerstelcodes, hashHerstelcode, normaliseerHerstelcode, ontsleutel, versleutel } from '../lib/twofa/geheimen'
import { codeVoor, nieuwGeheim } from '../lib/twofa/totp'

const KLANT = '11111111-1111-4111-8111-111111111111', BAAS = '22222222-2222-4222-8222-222222222222', COLLEGA = '33333333-3333-4333-8333-333333333333'
const sleutel = randomBytes(32)
process.env.TOTP_ENC_KEY = sleutel.toString('base64')
const [HERSTEL, RESERVE] = genereerHerstelcodes(), NIEUW = nieuwGeheim()
const hash = (code: string) => hashHerstelcode(sleutel, normaliseerHerstelcode(code)!)

let db: any, ik = KLANT, stuk: string[] = [], aangemeld: string[] = []
const token = () => `x.${Buffer.from(JSON.stringify({ session_id: `sessie-${ik}` })).toString('base64url')}.y`
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => db, requireAdmin: async () => (ik === BAAS ? { id: BAAS } : null),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: ik, email: ['test', 'voorbeeld.test'].join('@') } } }), getSession: async () => ({ data: { session: { access_token: token() } } }) } }),
  },
  // Het wachtwoord klopt altijd, de teller zit nooit vol en er vertrekt nooit iets.
  '@supabase/supabase-js': { createClient: () => ({ auth: { signInWithPassword: async () => ({ data: { session: {} }, error: null }), signOut: async () => ({ error: null }) } }) },
  '@/lib/rate-limit': { clientIp: () => 'ip', rateLimit: async () => ({ allowed: true }), rateLimitKijk: async () => true, telPoging: async () => {}, reserveerPoging: async () => 1, geefPogingVrij: async () => {} },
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
const verify = require('../app/api/auth/2fa/verify/route') as typeof import('../app/api/auth/2fa/verify/route')

const begin = (wie = KLANT) => {
  ik = wie; stuk = []; aangemeld = [KLANT, BAAS, COLLEGA]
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
    user_herstelcodes: [{ user_id: KLANT, code_hash: hash(HERSTEL) }, { user_id: KLANT, code_hash: hash(RESERVE) }, { user_id: COLLEGA, code_hash: 'collega' }],
    twofa_sessies: [sessie(KLANT), sessie(KLANT, 'ander-toestel'), sessie(BAAS), sessie(COLLEGA)],
    mcp_oauth_tokens: [{ user_id: COLLEGA, revoked_at: null }],
    remote_sessies: [{ id: 'r1', apparaat_id: 'laptop', gebruiker_id: COLLEGA, status: 'verbonden' }, { id: 'r2', apparaat_id: 'laptop2', gebruiker_id: BAAS, status: 'verbonden' }],
  }), {
    // Beëindigt de aanmeldsessies van één account.
    rpc: async (naam: string, a: { p_user: string }) => {
      if (stuk.includes(naam)) return { data: null, error: { message: 'databank bezet' } }
      aangemeld = aangemeld.filter((u) => u !== a.p_user)
      return { data: 1, error: null }
    },
    auth: { admin: { signOut: async () => ({ error: null }), getUserById: async () => ({ data: { user: null }, error: null }) } },
  })
  db.fout = (t: string, s: string) => (stuk.includes(`${t}.${s}`) ? 'databank bezet' : undefined)
}
beforeEach(() => begin())
const codes = () => db.tabellen.user_herstelcodes.filter((r: Rij) => r.user_id === KLANT).map((r: Rij) => r.code_hash)
const sessies = (wie: string) => db.tabellen.twofa_sessies.filter((r: Rij) => r.user_id === wie).length
const app = (wie: string) => db.tabellen.user_totp.find((r: Rij) => r.user_id === wie)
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
    assert.deepEqual([mis.status, m.ok, /Log daar zelf uit, of kies een nieuw wachtwoord: dat logt overal uit/.test(m.waarschuwing ?? '')], [200, true, zegtHet], naam)
  }
})

test('de app van een collega resetten: overal opnieuw inloggen; lukt dat niet, dan is het geen "gelukt" en maakt nog eens klikken het af', async () => {
  const reset = () => beheer.POST(vraag({ actie: 'resetten', authUserId: COLLEGA, wachtwoord: 'x' }))
  for (const wat of ['twofa_sessies.delete', 'trek_auth_sessies_in', 'mcp_oauth_tokens.update', 'remote_sessies.update']) {
    begin(BAAS)
    stuk = [wat]
    const mis = await reset()
    assert.equal(mis.status, 503, wat)
    assert.match((await mis.json()).error, /overal afmelden lukte niet/)
    stuk = []
    assert.equal((await reset()).status, 200)
    assert.deepEqual([aangemeld, sessies(COLLEGA), app(COLLEGA), !!db.tabellen.mcp_oauth_tokens[0].revoked_at], [[KLANT, BAAS], 0, undefined, true])
    // Neemt hij net een laptop over, dan stopt dat ook; wie anders bezig is, werkt door.
    assert.deepEqual(db.tabellen.remote_sessies.map((r: Rij) => r.status), ['beeindigd', 'verbonden'])
  }
})

/** De nieuwe app bevestigen: een nieuwe telefoon, of met `eerste` de eerste app van dit account. */
const koppel = async (eerste: boolean, ...mis: string[]) => {
  begin()
  app(KLANT).actief = !eerste
  stuk = mis
  const r = await bevestig.POST(vraag({ code: codeVoor(NIEUW, Date.now()) }))
  return { status: r.status, j: await r.json() }
}

test('een app die net aan staat: de nieuwe herstelcodes krijg je te zien, ook als de sessie niet gemarkeerd kan worden', async () => {
  for (const eerste of [false, true]) {
    const { status, j } = await koppel(eerste, 'twofa_sessies.upsert')
    assert.deepEqual([status, j.ok, j.herstelcodes?.length], [200, true, 8])
    assert.deepEqual(codes(), j.herstelcodes.map(hash), 'wat je ziet, is wat bewaard is')
    assert.deepEqual([app(KLANT).actief, ontsleutel(sleutel, app(KLANT).secret_enc)], [true, NIEUW])
    // Een nieuwe telefoon stel je in vanuit een sessie die al verder mocht: daar komt geen code meer bij.
    assert.equal(/Bewaar je herstelcodes.*nog één keer een code/.test(j.waarschuwing ?? ''), eerste)
  }
})

test('nieuwe herstelcodes niet bewaard: je hoort dat de app gekoppeld is en wat je nog moet doen', async () => {
  for (const eerste of [false, true]) {
    const { status, j } = await koppel(eerste, 'user_herstelcodes.insert', 'twofa_sessies.delete')
    assert.equal(status, 503)
    assert.match(j.error, /app is gekoppeld, maar.*herstelcodes konden niet bewaard worden.*Nieuwe herstelcodes/)
    assert.equal(/Log daar zelf uit/.test(j.error), !eerste)
    assert.deepEqual([app(KLANT).actief, codes()], [true, [hash(HERSTEL), hash(RESERVE)]])
  }
})

test('uitschakelen: blijven er herstelcodes staan, dan is de app toch weg en zijn de andere toestellen uitgelogd', async () => {
  stuk = ['user_herstelcodes.delete']
  const r = await uitschakelen.POST(vraag({ wachtwoord: 'x', herstelcode: HERSTEL }))
  assert.deepEqual([r.status, await r.json(), app(KLANT), sessies(KLANT)], [200, { ok: true }, undefined, 1])
})

test('inloggen met een herstelcode: kan de sessie niet gemarkeerd worden, dan hoor je dat die code verbruikt is', async () => {
  const log = async (herstelcode: string) => { const r = await verify.POST(vraag({ herstelcode })); return { status: r.status, j: await r.json() } }
  stuk = ['twofa_sessies.upsert']
  const mis = await log(HERSTEL)
  assert.equal(mis.status, 503)
  assert.match(mis.j.error, /herstelcode klopte.*nu verbruikt.*een andere/)
  stuk = []
  assert.equal((await log(HERSTEL)).status, 400)
  assert.deepEqual([(await log(RESERVE)).j.methode, sessies(KLANT)], ['herstelcode', 2])
})

test('een app koppelen voor een collega: de herstelcodes krijg je altijd, met wat er nog niet lukte', async () => {
  const voorCollega = async (...mis: string[]) => {
    begin(BAAS)
    Object.assign(app(COLLEGA), { actief: false, setup_secret_enc: versleutel(sleutel, NIEUW), setup_gestart_op: new Date().toISOString(), setup_door: BAAS })
    stuk = mis
    const r = await beheer.POST(vraag({ actie: 'koppel_bevestig', authUserId: COLLEGA, doelCode: codeVoor(NIEUW, Date.now()) }))
    return { status: r.status, j: await r.json(), actief: app(COLLEGA).actief }
  }
  const goed = await voorCollega()
  assert.deepEqual([goed.status, goed.j.herstelcodes.length, 'waarschuwing' in goed.j, db.tabellen.login_settings[0].two_factor_required, sessies(COLLEGA)], [200, 8, false, true, 0])

  const vrijgesteld = await voorCollega('login_settings.upsert')
  assert.deepEqual([vrijgesteld.status, vrijgesteld.j.herstelcodes?.length, vrijgesteld.actief, sessies(COLLEGA)], [200, 8, true, 0])
  assert.match(vrijgesteld.j.waarschuwing, /^De app is gekoppeld, maar 2FA verplicht zetten lukte niet\..*Weer aanzetten/)

  const zonderCodes = await voorCollega('user_herstelcodes.insert')
  assert.deepEqual([zonderCodes.status, zonderCodes.actief], [503, true])
  assert.match(zonderCodes.j.error, /^De app is gekoppeld, maar de herstelcodes konden niet bewaard worden\..*Mijn account/)
  assert.doesNotMatch(zonderCodes.j.error, /verplicht/)
  assert.match((await voorCollega('user_herstelcodes.insert', 'login_settings.upsert')).j.error, /herstelcodes konden niet bewaard worden.*verplicht zetten lukte niet/)
})
