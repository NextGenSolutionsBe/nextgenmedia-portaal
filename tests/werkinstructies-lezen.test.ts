// Werkinstructies: wie enkel mag lezen kan bevestigen, de geschiedenis volgt dezelfde
// regels als de lijst, en twee keer tegelijk bewaren verliest niets stil.
// Uitvoeren: npx tsx --test tests/werkinstructies-lezen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { actieVoorMethode } from '../lib/instellingen/model'

let db: any = null
let ik: any = null, rechten: string[] = [], bedrijven: string[] = []
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db }
  if (req === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => (bedrijven.length === 1 ? bedrijven[0] : null) }
  if (req === '@/lib/instellingen/laden') return { magIk: async (_m: string, a: string) => (ik.isAdmin || rechten.includes(a) ? ik : null) }
  if (req === '@/lib/team/rollen-server') return { laadSjablonen: async () => [] }
  return origineel.call(this, req, parent, isMain)
}
const route = require('../app/api/admin/werkinstructies/route') as typeof import('../app/api/admin/werkinstructies/route')

const ID = '00000000-0000-4000-8000-000000000001'
const persoon = (rol: string, r: string[]) => { ik = { userId: 'u', email: null, naam: 'An', isAdmin: rol === 'hoofdbeheerder', rol }; rechten = r; bedrijven = [] }
const begin = (x: object = {}, o: Parameters<typeof nepDatabank>[1] = {}) => {
  const t: Record<string, any[]> = {
    werkinstructies: [{ id: ID, titel: 'Kassa', inhoud: 'oud', bedrijf: null, rol_sjabloon: null, versie: 3, gearchiveerd_op: null, concept: false, ...x }],
    werkinstructie_versies: [{ id: 'v', instructie_id: ID, versie: 3, titel: 'Kassa', inhoud: 'oud' }], werkinstructie_gelezen: [{ id: 'g', instructie_id: ID, versie: 2, auth_user_id: 'u' }], staff_members: [],
  }
  db = nepDatabank(t, o)
  return t
}
const get = async (q: string) => { const r = await route.GET({ nextUrl: new URL(`http://x.test/?${q}`) } as any); return { status: r.status, body: await r.json() as any } }
const post = async (b: object) => (await route.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify(b) }) as any)).status
const TEKST = { actie: 'wijzig', id: ID, versie: 3, titel: 'Kassa', inhoud: 'nieuw' }

test('de middleware laat een lezer bevestigen, enkel op deze route', () => {
  assert.equal(actieVoorMethode('POST', '/api/admin/werkinstructies'), 'bekijken')
  assert.equal(actieVoorMethode('POST', '/api/admin/werkinstructies/x'), 'toevoegen')
  assert.equal(actieVoorMethode('POST', '/api/admin/contentplanning'), 'toevoegen')
})

test('een lezer bevestigt, maar schrijft niet; een beheerder zonder toevoegen ook niet', async () => {
  const t = begin(); persoon('alleen_lezen', ['bekijken'])
  assert.equal(await post({ actie: 'gelezen', id: ID }), 200)
  assert.equal(t.werkinstructie_gelezen.length, 2)
  for (const actie of ['nieuw', 'wijzig', 'archiveer', 'publiceer', 'terugzetten']) assert.equal(await post({ ...TEKST, actie }), 403, actie)
  persoon('medewerker', ['bekijken', 'toevoegen'])
  assert.equal(await post(TEKST), 403)
  persoon('beheerder', ['bekijken'])
  assert.equal(await post(TEKST), 403)
  assert.equal(t.werkinstructies[0].inhoud, 'oud')
  persoon('beheerder', ['bekijken', 'toevoegen'])
  assert.equal(await post(TEKST), 200)
  assert.deepEqual([t.werkinstructies[0].inhoud, t.werkinstructies[0].versie, t.werkinstructie_versies.length], ['nieuw', 4, 2])
})

test('de geschiedenis en Gelezen volgen dezelfde regels als de lijst', async () => {
  const verborgen = [{ concept: true }, { gearchiveerd_op: '2026-12-01' }, { rol_sjabloon: 'uitvoerder_media' }, { bedrijf: 'nextgenmedia' }]
  for (const x of verborgen) {
    begin(x); persoon('medewerker', ['bekijken']); bedrijven = ['nextgensolutions']
    assert.equal((await get(`versies=${ID}`)).status, 404, JSON.stringify(x))
    assert.notEqual(await post({ actie: 'gelezen', id: ID }), 200)
    assert.deepEqual((await get('')).body.gelezen, {})
    persoon('hoofdbeheerder', [])
    assert.equal((await get(`versies=${ID}`)).body.versies.length, 1)
  }
  begin(); persoon('medewerker', ['bekijken'])
  assert.equal((await get(`versies=${ID}`)).body.versies.length, 1)
  assert.deepEqual((await get('')).body.gelezen, { [ID]: [2] })
})

test('bewaart iemand anders net ervoor, dan zegt de app dat', async () => {
  const t = begin({}, { ervoor: (tabel, soort) => { if (tabel === 'werkinstructies' && soort === 'update') Object.assign(t.werkinstructies[0], { versie: 4, inhoud: 'van een ander' }) } })
  persoon('hoofdbeheerder', [])
  assert.equal(await post(TEKST), 409)
  assert.equal(t.werkinstructies[0].inhoud, 'van een ander')
  assert.equal(t.werkinstructie_versies.length, 1)
})

test('een haperende databank toont nooit een concept; vóór de migratie werkt lezen nog', async () => {
  const eerste = (melding: string) => { let keer = 0; return { fout: (tabel: string, soort: string, k: string) => tabel === 'werkinstructies' && soort === 'select' && /concept/.test(k) && ++keer === 1 && melding } }
  begin({ concept: true }, eerste('canceling statement due to statement timeout')); persoon('medewerker', ['bekijken'])
  assert.equal((await get(`versies=${ID}`)).status, 400)
  begin({ concept: true }, eerste('timeout'))
  assert.equal(await post({ actie: 'gelezen', id: ID }), 400)
  begin({ concept: true }, eerste('timeout'))
  // Een fout met een knop om opnieuw te proberen, geen lege lijst die op "nog geen werkinstructies" lijkt.
  const lijst = await get('')
  assert.deepEqual([lijst.status, lijst.body.instructies, !!lijst.body.error], [400, undefined, true])
  begin({ concept: undefined }, eerste('column werkinstructies.concept does not exist'))
  assert.equal((await get(`versies=${ID}`)).body.versies.length, 1)
  begin({ concept: undefined }, eerste('column werkinstructies.concept does not exist'))
  assert.equal((await get('')).body.instructies.length, 1)
})
