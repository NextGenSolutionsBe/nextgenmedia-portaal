// Remote control als de databank iets weigert: nooit "gelukt" zeggen, nooit een grens overslaan en geen half gekoppelde laptop.
// Uitvoeren: npx tsx --test tests/remote-schrijffouten.test.ts
import Module from 'node:module'
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === '@/lib/supabase/server') return { getStaffRow: async () => null, getUserRole: async () => 'admin' }
  if (naam === '@/lib/audit') return { logAudit: async (r: { action: string }) => { logboek.push(r.action) } }
  if (naam === '@/lib/actor-namen') return { leesActorNamen: async () => ({}) }
  return laad.call(this, naam, ...rest)
}
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const server = require('../lib/remote/server') as typeof import('../lib/remote/server')

const logboek: string[] = []
const IK = { id: '00000000-0000-4000-8000-000000000001', email: null, admin: true, naam: 'Test Eigenaar' }
const COLLEGA = '00000000-0000-4000-8000-000000000002'
const LAPTOP = '00000000-0000-4000-8000-0000000000aa'
const SESSIE = '00000000-0000-4000-8000-0000000000bb'

/** Een laptop die klaar staat, van IK. */
const laptop = (extra: Record<string, unknown> = {}) => ({
  id: LAPTOP, eigenaar_id: IK.id, naam: 'Testlaptop', platform: 'mac', agent_versie: '0.1.0', remote_aan: true, vergrendeld: false,
  laatst_gezien: new Date().toISOString(), rechten: { scherm: 'ok', toegankelijkheid: 'ok' }, apparaat_user_id: 'oud-account', ingetrokken_op: null, ...extra,
})

type Vraag = { tabel: string; soort: string; waarde?: Record<string, unknown>; eq: Record<string, unknown> }
type Uit = { data: unknown; error: unknown; count?: number | null }
const STUK = { message: 'canceling statement due to statement timeout', code: '57014' }

/** Elke vraag in volgorde. `antwoord` geeft de rijen; `stuk` (tabel.soort) laat precies die vraag mislukken. */
function db(antwoord: (v: Vraag) => unknown, stuk: string[] = []) {
  const vragen: string[] = []
  const accounts = new Set<string>(['oud-account'])
  const uit = {
    vragen, accounts, updateLukt: true,
    rpc: async () => ({ data: true, error: null }),
    auth: { admin: {
      updateUserById: async () => (uit.updateLukt ? { data: {}, error: null } : { data: null, error: { message: 'User not found' } }),
      createUser: async () => { accounts.add('nieuw-account'); return { data: { user: { id: 'nieuw-account' } }, error: null } },
      deleteUser: async (id: string) => { accounts.delete(id); return { error: null } },
    } },
    from(tabel: string) {
      const v: Vraag = { tabel, soort: 'select', eq: {} }
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'is', 'in', 'order', 'limit', 'lt', 'gt', 'maybeSingle', 'single']) q[m] = () => q
      q.eq = (k: string, w: unknown) => { v.eq[k] = w; return q }
      for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = (w: Record<string, unknown>) => { v.soort = m; v.waarde = w; return q }
      q.then = (ok: (u: Uit) => unknown, nee: (e: unknown) => unknown) => Promise.resolve().then((): Uit => {
        vragen.push(`${v.tabel}.${v.soort}`)
        if (stuk.includes(`${v.tabel}.${v.soort}`)) return { data: null, error: STUK, count: null }
        return { data: antwoord(v), error: null, count: 0 }
      }).then(ok, nee)
      return q
    },
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return uit as any
}
const tijdelijk = (e: unknown) => { const f = e as { status: number; code: string; message: string }; assert.equal(f.status, 503); assert.equal(f.code, 'tijdelijk'); assert.doesNotMatch(f.message, /statement/); return true }

let berichten: { event: string; payload: Record<string, unknown> }[] = []
beforeEach(() => {
  logboek.length = 0; berichten = []
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'
  globalThis.fetch = (async (_u: unknown, o: { body: string }) => { berichten.push(JSON.parse(o.body).messages[0]); return new Response(null, { status: 202 }) }) as never
})

test('hernoemen: "Naam bewaard" enkel als de naam bewaard is', async () => {
  const antwoord = (v: Vraag) => (v.soort === 'select' ? laptop() : [])
  await assert.rejects(server.hernoem(db(antwoord, ['remote_apparaten.update']), IK, LAPTOP, 'Bureau'), tijdelijk)
  assert.deepEqual(await server.hernoem(db(antwoord), IK, LAPTOP, 'Bureau'), { ok: true, naam: 'Bureau' })
})

test('toegang geven of intrekken: mislukt het, dan staat het er niet als gelukt', async () => {
  const antwoord = (v: Vraag) => (v.tabel === 'remote_apparaten' ? laptop() : v.tabel === 'user_roles' ? [{ user_id: COLLEGA }] : [])
  await assert.rejects(server.zetToegang(db(antwoord, ['remote_toegang.upsert']), IK, LAPTOP, COLLEGA, 'geef', null), tijdelijk)
  await assert.rejects(server.zetToegang(db(antwoord, ['remote_toegang.delete']), IK, LAPTOP, COLLEGA, 'neem', null), tijdelijk)
  assert.deepEqual(logboek, [])
  assert.deepEqual(await server.zetToegang(db(antwoord), IK, LAPTOP, COLLEGA, 'geef', null), { ok: true })
  assert.deepEqual(await server.zetToegang(db(antwoord), IK, LAPTOP, COLLEGA, 'neem', null), { ok: true })
})

test('toegang intrekken terwijl zijn sessie niet te stoppen is: de toegang is weg, en je hoort dat de sessie nog kan lopen', async () => {
  const d = db((v) => (v.tabel === 'remote_apparaten' ? laptop() : []), ['remote_sessies.update'])
  await assert.rejects(server.zetToegang(d, IK, LAPTOP, COLLEGA, 'neem', null), tijdelijk)
  assert.ok(d.vragen.indexOf('remote_toegang.delete') < d.vragen.indexOf('remote_sessies.update'))
  assert.deepEqual(logboek, ['remote.toegang_ingetrokken'])
})

test('een sessie stoppen: het bericht vertrekt altijd, "gestopt" enkel als het ook in de databank staat', async () => {
  const antwoord = (v: Vraag) => (v.tabel === 'remote_sessies' && v.soort === 'select' ? { id: SESSIE, apparaat_id: LAPTOP, gebruiker_id: IK.id, status: 'verbonden', verbonden_op: null } : [])
  await assert.rejects(server.stopSessie(db(antwoord, ['remote_sessies.update']), IK, SESSIE, 'gestopt_gsm', null), tijdelijk)
  assert.equal(berichten.length, 1)
  assert.deepEqual(await server.stopSessie(db(antwoord), IK, SESSIE, 'gestopt_gsm', null), { ok: true })
  assert.equal(berichten.length, 2)
})

test('koppelcode: kan de app niet tellen hoeveel codes er lopen, dan komt er geen bij', async () => {
  const d = db(() => null, ['remote_koppelcodes.select'])
  await assert.rejects(server.maakKoppelcode(d, IK), tijdelijk)
  assert.ok(!d.vragen.includes('remote_koppelcodes.insert'))
  assert.equal((await server.maakKoppelcode(db(() => null), IK)).id.length, 24)
})

test('sessie starten: kan de minimumversie niet gelezen worden, dan start er niets', async () => {
  const antwoord = (v: Vraag) => (v.tabel === 'remote_apparaten' ? laptop() : v.tabel === 'app_settings' ? { value: { minimum: '0.2.0' } } : v.soort === 'insert' ? { id: SESSIE } : null)
  const d = db(antwoord, ['app_settings.select'])
  await assert.rejects(server.startSessie(d, IK, LAPTOP, null), tijdelijk)
  assert.ok(!d.vragen.includes('remote_sessies.insert'))
  // Met antwoord geldt de grens zoals altijd.
  await assert.rejects(server.startSessie(db(antwoord), IK, LAPTOP, null), (e: unknown) => (e as { code: string }).code === 'update_nodig')
})

const INVOER = { code: 'ABCDEFGH', naam: 'Testlaptop', platform: 'mac', os_versie: '15', agent_versie: '0.1.0', schermen: [], machine_id: 'a'.repeat(64) }
/** De code klopt; `bestaand` = deze computer hing al aan een laptop van dezelfde eigenaar. */
const koppelAntwoord = (bestaand: boolean) => (v: Vraag) => {
  if (v.tabel === 'remote_koppelcodes') return v.soort === 'select' ? { eigenaar_id: IK.id, verloopt_op: new Date(Date.now() + 60_000).toISOString(), gebruikt_op: null, pogingen: 0 } : [{ code_hash: 'x' }]
  if (v.tabel === 'remote_apparaten') return v.soort === 'insert' ? { id: LAPTOP } : bestaand ? laptop() : null
  return []
}

test('koppelen: hangt het nieuwe account niet aan de laptop, dan blijft er niets half staan', async () => {
  // Een nieuwe laptop: het account en de rij gaan weer weg.
  const nieuw = db(koppelAntwoord(false), ['remote_apparaten.update'])
  await assert.rejects(server.koppel(nieuw, INVOER, null), /Koppelen mislukt/)
  assert.ok(!nieuw.accounts.has('nieuw-account')); assert.ok(nieuw.vragen.includes('remote_apparaten.delete'))
  // Een laptop die er al stond, met een nieuw account: enkel dat account weg, de laptop blijft.
  const opnieuw = db(koppelAntwoord(true), ['remote_apparaten.update']); opnieuw.updateLukt = false
  await assert.rejects(server.koppel(opnieuw, INVOER, null), /Koppelen mislukt/)
  assert.ok(!opnieuw.accounts.has('nieuw-account')); assert.ok(!opnieuw.vragen.includes('remote_apparaten.delete'))
  assert.deepEqual(logboek, [])
})

test('koppelen: lukt alles, dan verandert er niets', async () => {
  const nieuw = db(koppelAntwoord(false))
  assert.equal((await server.koppel(nieuw, INVOER, null)).apparaat_id, LAPTOP)
  assert.ok(nieuw.accounts.has('nieuw-account')); assert.ok(!nieuw.vragen.includes('remote_apparaten.delete'))
  // Zelfde account, enkel de gegevens van de laptop niet bijgewerkt: de koppeling werkt gewoon.
  const zelfde = db(koppelAntwoord(true), ['remote_apparaten.update'])
  assert.equal((await server.koppel(zelfde, INVOER, null)).apparaat_id, LAPTOP)
  assert.ok(zelfde.accounts.has('oud-account'))
})
