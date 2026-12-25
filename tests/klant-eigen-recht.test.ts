// Wat een klant zelf mag: een offerte aanvaarden verbindt het bedrijf en vraagt van een subaccount hetzelfde recht als een
// contract tekenen, en een bestand dat ons team in zijn map zette, wist de klant niet (wat hij zelf opstuurde wel).
// Uitvoeren: npx tsx --test tests/klant-eigen-recht.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

const TOKEN = 'proeftoken-proeftoken-proeftoken'
let bank: any, sessie: any, aanvaard: string[], uitOpslag: string[]
const recht = (sign: boolean) => ({ offertes: { view: true, download: true }, contracts: { view: true, download: true, sign }, files: { view: true, upload: true } })
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => bank, signedUrlMap: async () => new Map(), insertResilient: async () => ({}), getSessionUser: async () => null }
  if (req === '@/lib/portal-auth') {
    const echt = vorige.call(this, req, ...rest)
    return { ...echt, resolvePortalSession: async () => sessie, requirePortalPermission: async () => ({ ok: true, session: sessie }), logPortalAction: async () => {} }
  }
  if (req === '@/lib/offertes-server') return { OfferteFout: class extends Error {}, offerteVanToken: async () => bank.tabellen.offertes[0], accepteer: async (_a: unknown, t: string) => { aanvaard.push(t); return { id: 'o1', status: 'geaccepteerd', geaccepteerd_op: 'nu', geaccepteerd_door: 'An' } } }
  if (req === '@/lib/opdrachten-offertes') return { naOfferteAkkoord: async () => {} }
  if (req === 'react') { const m = vorige.call(this, req, ...rest); return { ...m, cache: (f: unknown) => f } }
  return vorige.call(this, req, ...rest)
}
const { POST } = require('../app/api/offerte/[token]/accepteer/route') as typeof import('../app/api/offerte/[token]/accepteer/route')
const uploads = require('../app/api/portal/uploads/route') as typeof import('../app/api/portal/uploads/route')

const alsSub = (sign: boolean, clientId = 'k1', active = true) => { sessie = { userId: 'u-sub', clientId, isOwner: false, active, name: 'An', email: null, permissions: recht(sign) } }
const aanvaarden = async () => { const r = await POST(new NextRequest('https://app.test/api', { method: 'POST', body: '{}' }), { params: { token: TOKEN } }); return [r.status, aanvaard.length] }
const wis = async (id: string) => { const r = await uploads.DELETE(new NextRequest(`https://app.test/api?id=${id}`, { method: 'DELETE' })); return [r.status, (await r.json()).error ?? null] }

beforeEach(() => {
  aanvaard = []; uitOpslag = []; sessie = null
  bank = nepDatabank({
    offertes: [{ id: 'o1', client_id: 'k1', status: 'verstuurd' }],
    user_roles: [{ user_id: 'u-bram', role: 'admin' }, { user_id: 'u-klant', role: 'client' }], staff_members: [{ auth_user_id: 'u-jonas' }],
    client_uploads: [['a', 'u-klant'], ['b', 'u-bram'], ['c', 'u-jonas'], ['d', null]].map(([id, door]) => ({ id, client_id: 'k1', titel: id, bestandspad: `k1/${id}.jpg`, status: door === 'u-klant' || !door ? 'nieuw' : 'gezien', auth_user_id: door, map_id: null })),
  })
  bank.storage = { from: () => ({ remove: async (p: string[]) => { uitOpslag.push(...p); return { error: null } } }) }
})

test('offerte aanvaarden: een subaccount zonder tekenrecht niet, wie tekenrecht heeft of de link uit de mail opent wel', async () => {
  alsSub(false)
  assert.deepEqual(await aanvaarden(), [403, 0])
  alsSub(true, 'k1', false)
  assert.deepEqual(await aanvaarden(), [403, 0], 'op non-actief')
  alsSub(true)
  assert.deepEqual(await aanvaarden(), [200, 1])
  alsSub(false, 'een-andere-klant')
  assert.deepEqual(await aanvaarden(), [200, 2], 'een andere klant met de link: zoals altijd')
  sessie = { userId: 'u-klant', clientId: 'k1', isOwner: true, active: true, name: 'An', email: null, permissions: {} }
  assert.deepEqual(await aanvaarden(), [200, 3], 'het hoofdaccount')
  sessie = null
  assert.deepEqual(await aanvaarden(), [200, 4], 'zonder login')
})

test('bestanden: wat ons team erbij zette wist de klant niet, en het scherm weet het', async () => {
  alsSub(true)
  const lijst = (await (await uploads.GET(new NextRequest('https://app.test/api?map=los'))).json()).uploads as any[]
  assert.deepEqual(lijst.map((u) => [u.id, u.van_ons, 'auth_user_id' in u]).sort(), [['a', false, false], ['b', true, false], ['c', true, false], ['d', false, false]])
  for (const id of ['b', 'c']) assert.deepEqual(await wis(id), [400, 'Dit bestand zetten wij erbij. Vraag ons om het te verwijderen.'])
  // Niet na te kijken van wie het is: niets weg.
  bank.fout = (t: string) => (t === 'staff_members' ? 'timeout' : undefined)
  assert.equal((await wis('a'))[0], 400)
  assert.deepEqual([uitOpslag, bank.tabellen.client_uploads.length], [[], 4])
  bank.fout = null
  for (const id of ['a', 'd']) assert.deepEqual(await wis(id), [200, null])
  assert.deepEqual([uitOpslag, bank.tabellen.client_uploads.map((u: any) => u.id)], [['k1/a.jpg', 'k1/d.jpg'], ['b', 'c']])
})

test('een bestand van ons blijft van ons, ook als die collega uit de app verdwijnt', async () => {
  alsSub(true)
  const T = bank.tabellen
  Object.assign(T.client_uploads[1], { van_team: true }) // vastgelegd bij het opladen
  T.user_roles.shift(); T.staff_members.shift()
  const lijst = (await (await uploads.GET(new NextRequest('https://app.test/api?map=los'))).json()).uploads as any[]
  assert.deepEqual(lijst.map((u) => [u.id, u.van_ons, 'van_team' in u]).sort(), [['a', false, false], ['b', true, false], ['c', false, false], ['d', false, false]])
  assert.equal((await wis('b'))[0], 400)
  assert.deepEqual(uitOpslag, [])
  // Bestaat de kolom nog niet, dan zegt enkel de login het, zoals daarvoor.
  bank.fout = (t: string, _s: string, kolommen: string) => (t === 'client_uploads' && /van_team/.test(kolommen) ? 'column client_uploads.van_team does not exist' : undefined)
  assert.equal((await uploads.GET(new NextRequest('https://app.test/api?map=los'))).status, 200)
})
