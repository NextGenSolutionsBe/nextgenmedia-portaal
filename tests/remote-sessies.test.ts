// Remote control: zegel op de signaling, stoppen dat altijd aankomt, ontkoppelen en releases.
// Uitvoeren: npx tsx --test tests/remote-sessies.test.ts
import Module from 'node:module'
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === '@/lib/supabase/server') return { getStaffRow: async () => null, getUserRole: async () => 'admin' }
  if (naam === '@/lib/audit') return { logAudit: async () => {} }
  if (naam === '@/lib/actor-namen') return { leesActorNamen: async () => new Map() }
  return laad.call(this, naam, ...rest)
}
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { naSessieControle } from '../lib/remote/model'
import { metZegel, zegelKlopt } from '../lib/remote/zegel'
import { vergrendeldUitIoreg } from '../remote-agent/src/shared/slot'

const server = require('../lib/remote/server') as typeof import('../lib/remote/server')

type Uit = { data: unknown; error: unknown }
/** Een vraagbouwer die alles onthoudt en het antwoord aan `beantwoord` vraagt. */
type Vraag = { tabel: string; soort: string; waarde?: Record<string, unknown>; eq: Record<string, unknown> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function nepDb(beantwoord: (v: Vraag) => Uit, auth: Record<string, unknown> = {}): any {
  return {
    auth: { admin: { deleteUser: async () => ({ error: null }) }, ...auth },
    from(tabel: string) {
      const v: Vraag = { tabel, soort: 'select', eq: {} }
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'is', 'in', 'order', 'limit', 'lt', 'neq', 'maybeSingle', 'single']) q[m] = () => q
      q.eq = (k: string, w: unknown) => { v.eq[k] = w; return q }
      for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = (w: Record<string, unknown>) => { v.soort = m; v.waarde = w; return q }
      q.then = (ok: (u: Uit) => unknown, nee: (e: unknown) => unknown) => Promise.resolve().then(() => beantwoord(v)).then(ok, nee)
      return q
    },
  }
}
const fout = (status: number, code?: string) => (e: unknown) => { const f = e as { status: number; code: string }; assert.equal(f.status, status); if (code) assert.equal(f.code, code); return true }

test('zegel: enkel met de sleutel van de sessie, en elk veld telt', async () => {
  const b = { sessie_id: 's1', van: 'agent', sdp: 'v=0', herstart: true }
  const z = await metZegel('sleutel', 'offer', b)
  assert.equal(await zegelKlopt('sleutel', 'offer', z), true)
  // Het kanaal mag de volgorde van de velden veranderen.
  assert.equal(await zegelKlopt('sleutel', 'offer', { zegel: z.zegel, herstart: true, sdp: 'v=0', van: 'agent', sessie_id: 's1' }), true)
  for (const anders of [{ ...z, sdp: 'v=1' }, { ...z, van: 'gsm' }, { ...z, sessie_id: 's2' }, { ...z, herstart: false }, b, { ...z, zegel: 5 }]) assert.equal(await zegelKlopt('sleutel', 'offer', anders), false)
  assert.equal(await zegelKlopt('sleutel', 'answer', z), false); assert.equal(await zegelKlopt('andere', 'offer', z), false)
})

test('zegel: een kandidaat en een lege kandidaat', async () => {
  const ice = await metZegel('k', 'ice', { sessie_id: 's', van: 'gsm', kandidaat: { candidate: 'c', sdpMid: '0', sdpMLineIndex: 0 } })
  assert.equal(await zegelKlopt('k', 'ice', JSON.parse(JSON.stringify(ice))), true)
  assert.equal(await zegelKlopt('k', 'ice', { ...ice, kandidaat: { candidate: 'x', sdpMid: '0', sdpMLineIndex: 0 } }), false)
  assert.equal(await zegelKlopt('k', 'ice', await metZegel('k', 'ice', { sessie_id: 's', van: 'gsm', kandidaat: null })), true)
})

test('zonder sleutel (oudere agent) verandert er niets', async () => {
  const b = { sessie_id: 's1', van: 'agent' }
  assert.deepEqual(await metZegel(null, 'offer', b), b); assert.equal(await zegelKlopt(null, 'offer', b), true)
})

test('nakijken van een lopende sessie stopt enkel als de databank dat zegt', () => {
  assert.equal(naSessieControle(null), 'verder'); assert.equal(naSessieControle({ status: 'verbonden', einde_reden: null }), 'verder')
  assert.equal(naSessieControle({ status: 'aangevraagd', einde_reden: null }), 'meld')
  assert.equal(naSessieControle({ status: 'beeindigd', einde_reden: 'offline' }), 'offline')
  assert.equal(naSessieControle({ status: 'beeindigd', einde_reden: 'ontkoppeld' }), 'ontkoppeld')
  assert.equal(naSessieControle({ status: 'beeindigd', einde_reden: null }), 'gestopt_eigenaar')
})

test('vergrendeling uit ioreg', () => {
  assert.equal(vergrendeldUitIoreg('  "IOConsoleLocked" = Yes\n'), true); assert.equal(vergrendeldUitIoreg('"IOConsoleLocked" = No'), false); assert.equal(vergrendeldUitIoreg('niets'), null)
})

test('een storing bij het nakijken van de laptop is geen ontkoppeling', async () => {
  const req = { headers: new Headers({ authorization: 'Bearer x' }) } as never
  const met = (error: unknown) => nepDb(() => ({ data: null, error: null }), { getUser: async () => ({ data: { user: null }, error }) })
  await assert.rejects(server.apparaatUitVerzoek(met({ code: 'user_not_found', status: 403 }), req), fout(403, 'ingetrokken'))
  for (const s of [undefined, 0, 429, 500, 503]) await assert.rejects(server.apparaatUitVerzoek(met({ status: s }), req), fout(503))
  await assert.rejects(server.apparaatUitVerzoek(met({ code: 'bad_jwt', status: 403 }), req), fout(401, 'geen_token'))
  const user = { id: 'u', app_metadata: { rol: 'remote_apparaat', apparaat_id: 'a' } }
  const leesfout = nepDb(() => ({ data: null, error: { message: 'stuk' } }), { getUser: async () => ({ data: { user }, error: null }) })
  await assert.rejects(server.apparaatUitVerzoek(leesfout, req), fout(503))
})

test('een stopbericht dat mislukt, vertrekt nog één keer', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'
  const echt = globalThis.fetch
  try {
    for (const [antwoorden, verwacht] of [[[500, 200], 2], [[200], 1], [[500, 500, 500], 2]] as [number[], number][]) {
      let n = 0
      globalThis.fetch = (async () => new Response(null, { status: antwoorden[n++] })) as typeof fetch
      await server.zendOpKanaal('a', 'sessie-stop', {})
      assert.equal(n, verwacht)
    }
    globalThis.fetch = (async () => { throw new Error('weg') }) as typeof fetch
    await server.zendOpKanaal('a', 'sessie-stop', {})
  } finally { globalThis.fetch = echt }
})

test('sessies van iemand stoppen: het bericht draagt het zegel, en een fout houdt niets tegen', async () => {
  const echt = globalThis.fetch
  const weg: Record<string, unknown>[] = []
  globalThis.fetch = (async (_u: unknown, o: { body: string }) => { weg.push(JSON.parse(o.body).messages[0].payload); return new Response(null, { status: 202 }) }) as never
  try {
    await server.stopSessiesVan(nepDb((v) => ({ data: v.eq.gebruiker_id === 'g' ? [{ id: 's1', apparaat_id: 'a', sleutel: 'k' }] : [], error: null })), 'g')
    assert.equal(weg.length, 1); assert.equal(weg[0].reden, 'gestopt_eigenaar')
    assert.equal(await zegelKlopt('k', 'sessie-stop', weg[0]), true); assert.ok(!('sleutel' in weg[0]))
    await server.stopSessiesVan(nepDb(() => ({ data: null, error: { message: 'stuk' } })), 'g')
  } finally { globalThis.fetch = echt }
})

test('releases: mac en windows tegelijk verliezen elkaars versie niet', async () => {
  let rij: { value: Record<string, unknown>; updated_at: string } | null = { value: { minimum: '0.1.0', nieuwste: '0.1.1' }, updated_at: 't0' }
  let n = 0
  const db = nepDb((v) => {
    if (v.tabel !== 'app_settings') return { data: null, error: null }
    if (v.soort === 'select') return { data: rij && { ...rij }, error: null }
    if (v.soort === 'update' && rij?.updated_at !== v.eq.updated_at) return { data: [], error: null }
    rij = { value: v.waarde!.value as Record<string, unknown>, updated_at: `t${++n}` }
    return { data: [{ key: 'remote_agent' }], error: null }
  })
  db.storage = { from: () => ({ list: async () => ({ data: ['a.dmg', 'a.exe', 'latest-mac.yml', 'latest.yml'].map((name) => ({ name })), error: null }) }) }
  await Promise.all([server.releaseKlaar(db, '0.1.2', 'mac', 'a.dmg', ['a.dmg', 'latest-mac.yml'], 'x'), server.releaseKlaar(db, '0.1.2', 'windows', 'a.exe', ['a.exe', 'latest.yml'], 'x')])
  assert.equal(rij!.value.minimum, '0.1.0'); assert.equal(rij!.value.nieuwste, '0.1.2')
  assert.ok(rij!.value.mac && rij!.value.windows)
})

test('releases: kan de vorige stand niet gelezen worden, dan schrijven we niets', async () => {
  let geschreven = 0
  const db = nepDb((v) => { if (v.soort !== 'select') geschreven++; return { data: null, error: { message: 'stuk' } } })
  db.storage = { from: () => ({ list: async () => ({ data: ['a.dmg', 'latest-mac.yml'].map((name) => ({ name })), error: null }) }) }
  await assert.rejects(server.releaseKlaar(db, '0.1.2', 'mac', 'a.dmg', ['a.dmg', 'latest-mac.yml'], 'x'), fout(503))
  assert.equal(geschreven, 0)
})

test('ontkoppelen zegt enkel dat het lukte als het lukte', async () => {
  const a = { id: 'a', naam: 'Laptop', apparaat_user_id: 'u', eigenaar_id: 'g' }
  await assert.rejects(server.ontkoppel(nepDb(() => ({ data: null, error: { message: 'stuk' } })), a, { id: null, via: 'agent' }, null), fout(503))
  assert.deepEqual(await server.ontkoppel(nepDb(() => ({ data: [], error: null })), a, { id: null, via: 'agent' }, null), { ok: true })
})
