// Zoeken, het blok Taken en het belletje: wie ziet en wijzigt wat (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/agenda-taken-routes.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rij = Record<string, any>
const IK = 'ik', MEDIA = 'nextgenmedia', SOL = 'nextgensolutions'
let actor: { userId: string; isAdmin: boolean; modules: string[] | null }
let vast: string | null = null
let rol = 'medewerker'
let tabellen: Record<string, Rij[]> = {}
let ors: string[] = []
const afgevinkt: [string, string, string | null][] = []

// Een vraag aan de databank: enkel eq, in en limit (hoogstens 1000, zoals PostgREST) tellen echt mee.
function vraag(tabel: string): any {
  let rijen = [...(tabellen[tabel] ?? [])]
  const q: any = new Proxy({}, {
    get(_t, m: string) {
      if (m === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve({ data: rijen, error: null }).then(ok)
      if (m === 'maybeSingle') return async () => ({ data: rijen[0] ?? null, error: null })
      return (...a: any[]) => {
        if (m === 'eq') rijen = rijen.filter((r) => r[a[0]] === a[1])
        if (m === 'in') rijen = rijen.filter((r) => a[1].includes(r[a[0]]))
        if (m === 'limit') rijen = rijen.slice(0, Math.min(a[0], 1000))
        if (m === 'or') ors.push(a[0])
        return q
      }
    },
  })
  return q
}

const nep: Record<string, Rij> = {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => ({ from: vraag }), getSessionUser: async () => ({ id: IK, email: ['ik', 'voorbeeld.test'].join('@') }), requireStaff: async () => ({ id: IK, email: null }), requireAdmin: async () => (actor.isAdmin ? { id: IK } : null) },
  '@/lib/actor-modules': { getActor: async () => actor, actorCanSee: (a: typeof actor, m: string) => a.modules === null || a.modules.includes(m) },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => vast, vanVast: (v: string | null, b: string | null) => !v || v === b, klantenVoor: async () => new Set(['k-sol']) },
  '@/lib/bedrijven/weergave': { leesBedrijfFilter: async () => vast ?? 'alles' },
  '@/lib/instellingen/laden': {
    leesPersoon: async () => ({ isAdmin: actor.isAdmin, rol }),
    magIk: async (m: string) => (actor.modules === null || actor.modules.includes(m) ? {} : null),
  },
  '@/lib/agenda/personen-server': { persoonVanGebruiker: async () => ({ id: 'p-ik' }) },
  '@/lib/te-tekenen-server': { teTekenenOverzicht: async () => [] },
  '@/lib/contracten/tegenhandtekening-server': { tegentekenSleutel: (x: string) => x },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ naam: 'Jan' }) },
  '@/lib/sales/lead-taken-server': {
    LeadTaakFout: class extends Error {}, leadTaakOpties: async () => ({}),
    takenOverzicht: async () => ({ taken: [...(tabellen.team_taken ?? []).map((t) => ({ ...t, soort: 'team' })), ...(tabellen.opdracht_taken ?? []).map((t) => ({ ...t, soort: 'opdracht' }))], statusFout: null, teVerversen: 0 }),
    taakAfvinken: async (_a: unknown, soort: string, id: string, door: string | null = null) => { afgevinkt.push([soort, id, door]); return { omschrijving: 'x' } },
    maakTeamTaak: async () => ({ taak: { id: 'nieuw', omschrijving: 'x' }, herhaald: false }),
    opdrachtTaakVerantwoordelijke: async () => ({}), teamTaakVerantwoordelijke: async () => ({}), teamTaakOpnieuw: async () => ({}),
  },
}
const orig = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  const sleutel = naam in nep ? naam : Object.keys(nep).find((k) => k.startsWith('@/') && naam.replace(/\.tsx?$/, '').endsWith(k.slice(1)))
  return sleutel ? nep[sleutel] : orig.call(this, naam, ...rest)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const zoek = require('../app/api/admin/search/route') as { GET: (r: unknown) => Promise<Response> }
const taken = require('../app/api/admin/taken/route') as Record<'GET' | 'POST' | 'PATCH', (r: unknown) => Promise<Response>>

const mijn = require('../lib/agenda/mijn-taken-server') as typeof import('../lib/agenda/mijn-taken-server')

const zoekOp = async (q: string) => ((await (await zoek.GET(new NextRequest(`http://x/api?q=${encodeURIComponent(q)}`))).json()) as { results: { type: string; title: string }[] }).results
const patch = async (b: Rij) => (await taken.PATCH(new NextRequest('http://x/api', { method: 'PATCH', body: JSON.stringify(b) }))).status
const buitenAanhaling = (s: string) => s.replace(/"(?:\\.|[^"\\])*"/g, '·')

test('zoeken: een komma, haakje of aanhalingsteken blijft tekst, nooit een eigen voorwaarde', async () => {
  actor = { userId: IK, isAdmin: true, modules: null }; vast = null; tabellen = {}
  for (const q of ['Peeters, Jan', 'Bakkerij (sociale media)', 'zz,and(id.eq.1,status.eq.x),title.ilike.zz', 'x"),status.eq.y', 'a\\"b,c']) {
    ors = []
    await zoekOp(q)
    assert.ok(ors.length >= 10)
    for (const o of ors) for (const deel of buitenAanhaling(o).split(',')) assert.match(deel, /^[a-z_]+\.ilike\.·$/, `${q} -> ${o}`)
  }
})

test('zoeken: vast aan één bedrijf ziet in elke soort enkel dat bedrijf, ook achter de eerste zes', async () => {
  const zeven = (maak: (i: number) => Rij): Rij[] => Array.from({ length: 7 }, (_, i) => ({ id: `m${i}`, created_by: 'ander', ...maak(i) }))
  tabellen = {
    contracts: [...zeven(() => ({ title: 'fout', bedrijf: MEDIA })), { id: 'c', title: 'goed', bedrijf: SOL }, { id: 'c2', title: 'goed eigen', bedrijf: null, created_by: IK }],
    invoices: [...zeven(() => ({ description: 'fout', bedrijf: MEDIA })), { id: 'f', description: 'goed', bedrijf: SOL }],
    offertes: [...zeven(() => ({ titel: 'fout', merk: MEDIA, bedrijf: null })), { id: 'o', titel: 'goed', bedrijf: SOL }],
    opleveringen: [...zeven(() => ({ titel: 'fout', bedrijf: MEDIA })), { id: 'o', titel: 'goed', bedrijf: SOL }],
    shoot_briefings: zeven(() => ({ titel: 'fout', bedrijf: MEDIA })),
    formulieren: [{ id: 'x', titel: 'fout' }],
    opdrachten: [...zeven(() => ({ titel: 'fout', merk: MEDIA, bedrijf: MEDIA })), { id: 'o', titel: 'goed', merk: SOL, bedrijf: null, status: 'open' }],
    klant_meetings: [...zeven(() => ({ titel: 'fout', klant_naam: 'fout', bedrijf: MEDIA, starts_at: '2027-01-05T10:00:00Z' })), { id: 'm', titel: 'goed', klant_naam: 'goed', bedrijf: SOL, starts_at: '2027-01-05T10:00:00Z' }],
    clients: [...zeven(() => ({ company_name: 'fout' })), { id: 'k-sol', company_name: 'goed' }],
    klant_aanvragen: [{ id: 'a', client_id: 'k-sol', soort: 'dienst', type_label: 'fout', status: 'nieuw', created_at: '2027-01-05T10:00:00Z', bedrijf: MEDIA }],
  }
  const modules = ['contracts', 'invoices', 'offertes', 'opleveringen', 'shoots', 'formulieren', 'opdrachten', 'meetings', 'clients', 'aanvragen']
  actor = { userId: IK, isAdmin: false, modules }; vast = SOL
  const r = await zoekOp('goed')
  assert.deepEqual(r.filter((x) => /fout/.test(x.title)), [])
  assert.deepEqual([...new Set(r.map((x) => x.type))].sort(), ['client', 'contract', 'invoice', 'meeting', 'offerte', 'opdracht', 'oplevering'])
  // Zonder vast bedrijf verandert er niets: hoogstens zes per soort, van beide bedrijven.
  vast = null
  const alles = await zoekOp('goed')
  assert.equal(alles.filter((x) => x.type === 'contract').length, 6)
  assert.equal(alles.filter((x) => x.type === 'formulier').length, 1)
})

test('taken: wijzigen kan enkel wat je ook te zien krijgt', async () => {
  tabellen = {
    team_taken: [{ id: 't-media', merk: MEDIA, persoon_id: 'p2', created_by: 'ander' }, { id: 't-sol', merk: SOL, persoon_id: 'p2', created_by: 'ander' }, { id: 't-mijn', merk: MEDIA, persoon_id: 'p-ik', created_by: 'ander' }],
    opdracht_taken: [{ id: 'o-media', opdracht_id: 'k', merk: MEDIA, persoon_id: 'p2', created_by: 'ander' }, { id: 'o-sol', opdracht_id: 'k', merk: SOL, persoon_id: 'p2', created_by: 'ander' }, { id: 'o-mijn', opdracht_id: 'k', merk: MEDIA, persoon_id: 'p2', created_by: IK }],
  }
  const alle = [['team', 't-media'], ['team', 't-sol'], ['team', 't-mijn'], ['opdracht', 'o-media'], ['opdracht', 'o-sol'], ['opdracht', 'o-mijn']]
  const kan = async () => {
    const uit: string[] = []
    for (const [soort, id] of alle) if (await patch({ taak_id: id, soort, actie: 'af' }) === 200) uit.push(id)
    const lijst = ((await (await taken.GET(new NextRequest('http://x/api'))).json()) as { taken: Rij[] }).taken.map((t) => t.id)
    assert.deepEqual(lijst, uit)
    return uit
  }
  rol = 'medewerker'
  actor = { userId: IK, isAdmin: true, modules: null }; vast = null
  assert.equal((await kan()).length, 6)
  assert.equal(afgevinkt[0][2], 'Jan') // wie het afvinkte, niet "De app"
  actor = { userId: IK, isAdmin: false, modules: ['opdrachten'] }; vast = SOL
  assert.deepEqual(await kan(), ['t-sol', 't-mijn', 'o-sol', 'o-mijn'])
  actor = { userId: IK, isAdmin: false, modules: ['agenda'] }; vast = null
  assert.deepEqual(await kan(), ['t-media', 't-sol', 't-mijn', 'o-mijn'])
  assert.equal(await patch({ taak_id: 'bestaat-niet', soort: 'opdracht', actie: 'af' }), 404)
})

test('taken: "Alleen lezen" maakt niets aan en past niets aan', async () => {
  actor = { userId: IK, isAdmin: false, modules: ['opdrachten'] }; vast = null; rol = 'alleen_lezen'
  assert.equal(await patch({ taak_id: 't-mijn', soort: 'team', actie: 'af' }), 403)
  assert.equal((await taken.POST(new NextRequest('http://x/api', { method: 'POST', body: '{}' }))).status, 403)
  rol = 'medewerker'
  assert.equal((await taken.POST(new NextRequest('http://x/api', { method: 'POST', body: '{}' }))).status, 200)
})

test('belletje: elke soort melding heeft een module of is enkel voor zaakvoerders', () => {
  const lees = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8')
  const route = lees('app/api/admin/notifications/route.ts')
  const kaart = route.slice(route.indexOf('const KIND_MODULE'), route.indexOf('const gefilterd'))
  for (const [, soort] of lees('lib/notifications.ts').matchAll(/kind: '([a-z_]+)'/g)) {
    assert.ok(new RegExp(`\\b${soort}: '`).test(kaart) || ['opslag', 'leadbron'].includes(soort), soort)
  }
  assert.doesNotMatch(route, /!mod \|\|/)
})

test('mijn taken en het belletje: ook met meer dan 1000 toewijzingen valt een open taak niet weg', async () => {
  const taak = { id: 'open', titel: 'Bellen', soort: 'taak', status: 'open', gemaakt_door: 'Jan', created_at: '2027-01-05T10:00:00Z', 'ag_toegewezen.persoon_id': 'p-ik' }
  tabellen = {
    ag_toegewezen: [...Array.from({ length: 1200 }, (_, i) => ({ item_id: `oud${i}`, persoon_id: 'p-ik', 'ag_items.soort': 'taak', 'ag_items.status': 'klaar' })), { item_id: 'open', persoon_id: 'p-ik', 'ag_items.soort': 'taak', 'ag_items.status': 'open', ag_items: taak }],
    ag_items: [taak],
  }
  const db = { from: vraag } as never
  assert.deepEqual((await mijn.mijnTaken(db, IK)).map((t) => t.id), ['open'])
  assert.deepEqual((await mijn.takenMeldingenVoor(db, IK)).map((n) => n.id), ['nieuwe-taak:open'])
})
