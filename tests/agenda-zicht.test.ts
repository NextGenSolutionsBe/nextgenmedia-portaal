// Wie ziet wat in de agenda: privé blijft dicht als iets niet gelezen kan worden, een doc volgt zijn taak,
// het abonnement (iCal) volgt het account, en wie beslist over een space, map of lijst.
//   npx tsx --test tests/agenda-zicht.test.ts
import { nepDb as hulpDb, tabellen as hulpTabellen } from './hulp-meetings-nep'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'

// `cache` van React bestaat enkel in de serveromgeving van Next.
const react = createRequire(__filename)('react') as { cache?: unknown }
react.cache ??= (f: unknown) => f
// De nagebootste databank kent geen range(): alles past in één keer.
const hulp = { from: (t: string) => { const q = (hulpDb as unknown as { from: (t: string) => Record<string, unknown> }).from(t); q.range ??= () => q; return q } }
// Ook de medewerkersrij uit die databank, voor wie aan één bedrijf vastzit.
const M = Module as unknown as { _load: (req: string, ...r: unknown[]) => unknown }
const laad = M._load
M._load = function (req, ...r) {
  if (req !== '@/lib/supabase/server') return laad.call(this, req, ...r)
  return { createAdminSupabaseClient: () => hulp, getStaffRow: async (id: string) => ((hulpTabellen as Record<string, { auth_user_id?: string }[]>).staff_members ?? []).find((x) => x.auth_user_id === id) ?? null }
}

const IK = 'p-ik', COL = 'p-col', DERDE = 'p-derde'
type Rij = Record<string, unknown>

/** Een databank in het geheugen die enkel leest, hoogstens `max` rijen per vraag zoals de echte. */
function nep(t: Record<string, Rij[]>, o: { fout?: string[]; max?: number; user?: Rij | null; userFout?: { status: number } } = {}) {
  const from = (tabel: string) => {
    let rijen = [...(t[tabel] ?? [])], een = false, van = 0, tot = (o.max ?? 1000) - 1
    const uit = () => (o.fout?.includes(tabel) ? { data: null, error: { message: 'stuk' } } : { data: een ? rijen[0] ?? null : rijen.slice(van, Math.min(tot + 1, van + (o.max ?? 1000))), error: null })
    const q: Record<string, unknown> = {
      select: () => q, order: () => q, limit: () => q,
      is: (k: string, v: unknown) => { rijen = rijen.filter((r) => (r[k] ?? null) === v); return q },
      eq: (k: string, v: unknown) => { rijen = rijen.filter((r) => r[k] === v); return q },
      in: (k: string, v: unknown[]) => { rijen = rijen.filter((r) => v.includes(r[k])); return q },
      or: (f: string) => {
        const delen = [...f.matchAll(/(\w+)\.(is\.null|neq\.([\w-]+)|in\.\(([^)]*)\))/g)]
        rijen = rijen.filter((r) => delen.some(([, kol, op, ne, lijst]) => (op === 'is.null' ? (r[kol] ?? null) === null : ne ? r[kol] != null && r[kol] !== ne : lijst.split(',').includes(String(r[kol])))))
        return q
      },
      range: (a: number, b: number) => { van = a; tot = b; return q },
      maybeSingle: () => { een = true; return q },
      then: (ok: (x: unknown) => unknown) => Promise.resolve(uit()).then(ok),
    }
    return q
  }
  return { from, auth: { admin: { getUserById: async () => ({ data: { user: o.user === undefined ? { id: 'u' } : o.user }, error: o.userFout ?? null }) } } } as never
}
const k = { persoonId: IK, userId: 'u', naam: 'Ik', isAdmin: true }
const space = (id: string, x: Rij = {}) => ({ id, naam: id, prive: false, verantwoordelijke_id: null, ...x })
const map = (id: string, x: Rij = {}) => ({ id, naam: id, space_id: 's', parent_id: null, client_id: null, prive: false, ...x })
const lijst = (id: string, x: Rij = {}) => ({ id, naam: id, space_id: 's', map_id: null, client_id: null, prive: false, ...x })
const lid = (soort: string, doel_id: string, persoon_id: string) => ({ soort, doel_id, persoon_id })

test('privé blijft dicht als de leden niet (volledig) gelezen konden worden', async () => {
  const { laadZicht } = await import('../lib/agenda/server')
  const t = { ag_spaces: [space('s')], ag_mappen: [map('m-col', { prive: true })], ag_lijsten: [lijst('l', { map_id: 'm-col' })], ag_leden: [lid('map', 'm-col', COL)] }
  const z = await laadZicht(nep(t), k)
  assert.deepEqual([...z.zichtbaar.mappen, ...z.zichtbaar.lijsten], [])
  for (const tabel of ['ag_leden', 'ag_spaces', 'ag_mappen', 'ag_lijsten', 'ag_delen']) await assert.rejects(laadZicht(nep(t, { fout: [tabel] }), k), Error, tabel)
  // Privé zonder leden: niemand, niet iedereen.
  assert.equal((await laadZicht(nep({ ...t, ag_leden: [] }), k)).zichtbaar.mappen.size, 0)
  // Meer leden dan de databank in één keer geeft: ook de laatste telt.
  const veel = [...Array.from({ length: 7 }, (_, i) => lid('lijst', `x${i}`, COL)), ...t.ag_leden]
  assert.equal((await laadZicht(nep({ ...t, ag_mappen: [map('m-col')], ag_leden: Array.from({ length: 1000 }, (_, i) => lid('lijst', `y${i}`, COL)).concat(veel) }), k)).zichtbaar.mappen.size, 0)
})

test('een doc bij een taak volgt de taak, privé blijft van de eigenaar', async () => {
  const { laadZicht, zichtbareDocs } = await import('../lib/agenda/server')
  const doc = (id: string, x: Rij) => ({ id, space_id: null, map_id: null, lijst_id: 'open', item_id: null, prive: false, eigenaar_id: COL, kijkers: null, ...x }) as never
  const item = (id: string, x: Rij) => ({ id, lijst_id: 'open', clickup_lijst_id: null, prive: false, eigenaar_id: COL, ...x })
  const db = nep({
    ag_spaces: [space('s')], ag_lijsten: [lijst('open'), lijst('dicht', { prive: true })], ag_leden: [lid('lijst', 'dicht', COL)],
    ag_items: [item('verhuisd', { lijst_id: 'dicht' }), item('prive', { prive: true }), item('vanmij', { lijst_id: 'dicht' }), item('gewoon', {})],
    ag_toegewezen: [{ item_id: 'vanmij', persoon_id: IK }],
  })
  const z = await laadZicht(db, k)
  const zien = await zichtbareDocs(db, [
    doc('a', { item_id: 'verhuisd' }), doc('b', { item_id: 'prive' }), doc('c', { item_id: 'vanmij', lijst_id: 'dicht' }), doc('d', { item_id: 'gewoon' }),
    doc('e', { item_id: 'gewoon', prive: true }), doc('f', { item_id: 'gewoon', prive: true, kijkers: [IK] }), doc('g', {}), doc('h', { lijst_id: 'dicht' }), doc('i', { item_id: 'verhuisd', eigenaar_id: IK }),
  ], z)
  assert.deepEqual(zien.map((d) => (d as unknown as { id: string }).id), ['c', 'd', 'f', 'g', 'i'])
})

test('agenda-abonnement: volgt het account', async () => {
  const { kijkerVanLink } = await import('../lib/agenda/server')
  const p = { id: IK, naam: 'Ik', user_id: 'u' }
  const staff = (x: Rij = {}) => ({ user_roles: [], staff_members: [{ auth_user_id: 'u', active: true, verwijderd_at: null, permissions: ['agenda'], rol: 'medewerker', bedrijven: ['nextgensolutions'], ...x }] })
  assert.equal((await kijkerVanLink(nep(staff()), p))?.vast, 'nextgensolutions')
  assert.equal((await kijkerVanLink(nep(staff({ bedrijven: [] })), p))?.vast, null)
  for (const x of [{ active: false }, { verwijderd_at: '2026-12-01' }, { permissions: ['clients'] }]) assert.equal(await kijkerVanLink(nep(staff(x)), p), null, JSON.stringify(x))
  assert.equal(await kijkerVanLink(nep(staff(), { user: { banned_until: '2999-01-01T00:00:00Z' } }), p), null)
  assert.equal(await kijkerVanLink(nep(staff(), { user: null, userFout: { status: 404 } }), p), null)
  assert.equal(await kijkerVanLink(nep({}), p), null) // geen team meer
  assert.equal(await kijkerVanLink(nep(staff()), { ...p, user_id: null }), null)
  assert.equal((await kijkerVanLink(nep({ user_roles: [{ user_id: 'u', role: 'admin' }] }), p))?.vast, null)
  // Een storing is geen "geen toegang".
  await assert.rejects(kijkerVanLink(nep(staff(), { fout: ['staff_members'] }), p))
  await assert.rejects(kijkerVanLink(nep(staff(), { userFout: { status: 500 } }), p))
})

test('meetings op de takenlijst: vast aan één bedrijf enkel dat bedrijf of waar je bij bent', async () => {
  const { meetingsVoorKijker } = await import('../lib/agenda/server')
  const m = [{ id: 1, bedrijf: 'nextgensolutions', toegewezen: [] }, { id: 2, bedrijf: 'nextgenmedia', toegewezen: [COL] }, { id: 3, bedrijf: null, toegewezen: [IK] }] as never[]
  assert.deepEqual(meetingsVoorKijker({ vast: 'nextgensolutions', persoonId: IK }, m).map((x) => x.id as never), [1, 3])
  assert.equal(meetingsVoorKijker({ vast: null, persoonId: IK }, m).length, 3)
})

test('space, map of lijst: wie beslist wie hem ziet', async () => {
  const { redenContainerNiet, nieuweLeden } = await import('../lib/agenda/container-recht')
  const z = (leden: Record<string, string[]>, x: Rij = {}) => ({
    ik: IK, leden: new Map(Object.entries(leden)), spaces: [space('s'), space('s-ik', { verantwoordelijke_id: IK })],
    mappen: [map('m'), map('sub', { parent_id: 'm' })], lijsten: [lijst('l', { map_id: 'sub' }), lijst('los')],
    zichtbaar: { spaces: new Set(['s', 's-ik']), mappen: new Set(['m', 'sub']), lijsten: new Set(['l', 'los']) }, ...x,
  }) as never
  const admin = { isAdmin: true }, gewoon = { isAdmin: false }
  const prive = (zz: never, soort: 'space' | 'map' | 'lijst', id: string, aan: boolean, gekozen: string[] = []) => ({ wat: 'wijzig' as const, leden: nieuweLeden(zz, soort, id, aan, gekozen) })

  // Een gedeelde agenda van een collega: naam mag, wie hem ziet, verplaatsen en verwijderen niet (ook niet als zaakvoerder).
  const gedeeld = z({ 'map:m': [COL] })
  for (const [soort, id] of [['map', 'm'], ['map', 'sub'], ['lijst', 'l']] as const) {
    assert.equal(redenContainerNiet(gedeeld, admin, soort, id, { wat: 'wijzig' }), null)
    assert.ok(redenContainerNiet(gedeeld, admin, soort, id, { wat: 'verwijder' }), id)
    assert.ok(redenContainerNiet(gedeeld, admin, soort, id, { wat: 'wijzig', verplaatst: true }), id)
  }
  assert.ok(redenContainerNiet(gedeeld, admin, 'map', 'm', prive(gedeeld, 'map', 'm', false)))
  assert.ok(redenContainerNiet(gedeeld, admin, 'map', 'm', prive(gedeeld, 'map', 'm', true, [COL, IK])))
  assert.equal(redenContainerNiet(gedeeld, gewoon, 'lijst', 'los', { wat: 'verwijder' }), null)

  // Het venster van een space stuurt alles mee: enkel de naam aanpassen verandert de leden niet.
  const priveSpace = z({ 'space:s': [IK, COL] })
  assert.equal(nieuweLeden(priveSpace, 'space', 's', true, [COL, IK]).anders, false)
  assert.equal(nieuweLeden(z({ 'space:s': [COL] }), 'space', 's', true, [COL]).anders, false)
  assert.deepEqual(nieuweLeden(priveSpace, 'space', 's', true, [DERDE]), { leden: [IK, DERDE], anders: true })
  assert.equal(redenContainerNiet(priveSpace, gewoon, 'space', 's', prive(priveSpace, 'space', 's', false)), null)

  // Een space voor iedereen privé maken: zaakvoerder of verantwoordelijke, en je maakt jezelf niet verantwoordelijk.
  const open = z({})
  assert.ok(redenContainerNiet(open, gewoon, 'space', 's', prive(open, 'space', 's', true)))
  assert.equal(redenContainerNiet(open, admin, 'space', 's', prive(open, 'space', 's', true)), null)
  assert.equal(redenContainerNiet(open, gewoon, 'space', 's-ik', { ...prive(open, 'space', 's-ik', true), verantwoordelijke: IK }), null)
  assert.ok(redenContainerNiet(open, gewoon, 'space', 's', { wat: 'wijzig', verantwoordelijke: IK }))
  assert.equal(redenContainerNiet(open, gewoon, 'space', 's', { ...prive(open, 'space', 's', false), verantwoordelijke: null }), null)
  assert.equal(redenContainerNiet(open, gewoon, 'map', 'm', prive(open, 'map', 'm', true)), null)

  // Een map voor iedereen met werk van collega's: enkel een zaakvoerder maakt ze privé.
  const metWerk = { ...prive(open, 'map', 'm', true), werkVanAnderen: true }
  assert.ok(redenContainerNiet(open, gewoon, 'map', 'm', metWerk))
  assert.equal(redenContainerNiet(open, admin, 'map', 'm', metWerk), null)
  const vanMij = z({ 'map:m': [IK, COL] })
  assert.equal(redenContainerNiet(vanMij, gewoon, 'map', 'm', { ...prive(vanMij, 'map', 'm', true), werkVanAnderen: true }), null)

  // Naar een privéplek slepen is hetzelfde als privé maken: met werk van collega's enkel een zaakvoerder.
  const { gaatNaarPrive } = await import('../lib/agenda/container-recht')
  const eigen = z({ 'map:p': [IK] }, { mappen: [map('m'), map('sub', { parent_id: 'm' }), map('p'), map('p-sub', { parent_id: 'p' })] })
  assert.equal(gaatNaarPrive(eigen, 'map', 'm', { map_id: 'p' }), true)
  assert.equal(gaatNaarPrive(eigen, 'lijst', 'l', { map_id: 'p-sub' }), true)
  assert.equal(gaatNaarPrive(eigen, 'map', 'm', { space_id: 's-ik' }), false)
  assert.equal(gaatNaarPrive(eigen, 'map', 'p-sub', { map_id: 'p' }), false, 'stond al in een privémap')
  assert.equal(gaatNaarPrive(eigen, 'map', 'p', { space_id: 's' }), false, 'is zelf al privé')
  assert.ok(redenContainerNiet(eigen, gewoon, 'map', 'm', { wat: 'wijzig', verplaatst: true, naarPrive: true, werkVanAnderen: true }))
  assert.equal(redenContainerNiet(eigen, gewoon, 'map', 'm', { wat: 'wijzig', verplaatst: true, naarPrive: true, werkVanAnderen: false }), null)
  assert.equal(redenContainerNiet(eigen, admin, 'map', 'm', { wat: 'wijzig', verplaatst: true, naarPrive: true, werkVanAnderen: true }), null)

  // Vast aan één bedrijf: niet aan een mapje erboven of een space, wel aan de eigen map; alles eronder moet mee zichtbaar zijn.
  const vast = (x: Rij) => z({}, { vast: 'nextgensolutions', ...x })
  const mapje = vast({ volledig: new Set(['sub']) })
  assert.ok(redenContainerNiet(mapje, gewoon, 'map', 'm', { wat: 'wijzig' }))
  assert.ok(redenContainerNiet(mapje, gewoon, 'space', 's', { wat: 'wijzig' }))
  assert.equal(redenContainerNiet(mapje, gewoon, 'map', 'sub', { wat: 'verwijder' }), null)
  const half = vast({ volledig: new Set(['m']) })
  assert.equal(redenContainerNiet(half, gewoon, 'map', 'm', { wat: 'wijzig' }), null)
  assert.ok(redenContainerNiet(half, gewoon, 'map', 'm', { wat: 'wijzig', verplaatst: true }))
  assert.ok(redenContainerNiet(half, gewoon, 'map', 'm', prive(half, 'map', 'm', true)))
})

test('werk van collega\'s in een map: taken, docs en bestanden, ook in submappen', async () => {
  const { laadZicht, werkVanAnderen } = await import('../lib/agenda/server')
  const basis = { ag_spaces: [space('s')], ag_mappen: [map('m'), map('sub', { parent_id: 'm' })], ag_lijsten: [lijst('l', { map_id: 'sub' }), lijst('los')] }
  const kijk = async (t: Record<string, Rij[]>, soort: 'map' | 'lijst', id: string, o = {}) => { const db = nep({ ...basis, ...t }, o); return werkVanAnderen(db, await laadZicht(nep(basis), k), soort, id) }
  assert.equal(await kijk({}, 'map', 'm'), false)
  assert.equal(await kijk({ ag_items: [{ id: 'i', lijst_id: 'l', eigenaar_id: IK }] }, 'map', 'm'), false)
  for (const eigenaar_id of [COL, null]) assert.equal(await kijk({ ag_items: [{ id: 'i', lijst_id: 'l', eigenaar_id }] }, 'map', 'm'), true)
  assert.equal(await kijk({ ag_items: [{ id: 'i', lijst_id: 'l', eigenaar_id: COL }] }, 'lijst', 'los'), false)
  assert.equal(await kijk({ ag_items: [{ id: 'i', lijst_id: 'l', eigenaar_id: COL, verwijderd_op: '2026-12-01' }] }, 'map', 'm'), false)
  assert.equal(await kijk({ ag_docs: [{ id: 'd', map_id: 'sub', eigenaar_id: COL }] }, 'map', 'm'), true)
  assert.equal(await kijk({ ag_bestanden: [{ id: 'b', lijst_id: 'los', persoon_id: COL }] }, 'lijst', 'los'), true)
  await assert.rejects(kijk({}, 'map', 'm', { fout: ['ag_items'] }))
})

test('reeksen: een herhalende afspraak neemt ook tijd in, een taak niet', async () => {
  const { blokIntervallen } = await import('../lib/agenda/reeksen')
  const r = (id: string, soort: string, x: Rij = {}) => ({ id, soort, blok_type: null, titel: id, kleur: null, personen: [IK], lijst_id: null, prive: false, dagen: [1], interval_weken: 1, van: '09:00', tot: '10:00', start_datum: '2026-11-30', eind_datum: null, uitzonderingen: [], eigenaar_id: COL, ...x }) as never
  const uit = blokIntervallen([r('blok', 'blok'), r('gesprek', 'afspraak', { prive: true }), r('taak', 'taak')], IK, Date.parse('2026-11-30T00:00:00Z'), Date.parse('2026-12-01T00:00:00Z'))
  assert.deepEqual(uit.map((b) => [b.titel, b.prive, b.eigenaar_id]).sort(), [['blok', false, COL], ['gesprek', true, COL]])
})

test('Calendar: wat je niet mag zien blijft staan als Bezet, zonder iets van de inhoud', async () => {
  const { verbergItems } = await import('../lib/meetings/kalender')
  const i = (bron: string, id: string) => ({ key: `${bron}:${id}`, bron, id, titel: `Geheim ${id}`, start: '2026-12-01T09:00:00Z', eind: '2026-12-01T10:00:00Z', meetUrl: 'https://meet.google.com/abc', link: `/x/${id}`, verplaatsbaar: true, clickupTaskId: id, googleEventId: id, sub: 'Klant', locatie: 'Straat', gsm: 'ok' }) as never
  const alle = [i('clickup', 'a'), i('meeting', 'b'), i('google', 'c'), i('meeting', 'd')]
  const uit = verbergItems(alle, (x) => x.id !== 'd')
  assert.equal(uit.length, 4)
  assert.equal(uit[3], alle[3])
  assert.equal(new Set(uit.map((x) => x.key)).size, 4)
  for (const x of uit.slice(0, 3)) {
    assert.equal(x.titel, 'Bezet')
    assert.equal(x.start, '2026-12-01T09:00:00Z')
    assert.equal(x.verplaatsbaar, false)
    assert.doesNotMatch(JSON.stringify(x), /Geheim|Klant|Straat|meet\.google|\/x\//)
  }
  assert.deepEqual(uit.slice(0, 3).map((x) => x.bron), ['clickup', 'google', 'google'])
})

test('Calendar van een collega: zelfde regels als in de agenda, en een storing toont niets te veel', async () => {
  const { tabellen, agendaKlaarzetten, agendaItem, AG } = await import('./hulp-meetings-nep')
  const { kalenderData } = await import('../lib/meetings/kalender-server')
  agendaKlaarzetten()
  tabellen.sales_clients = [{ id: 'o', name: 'Test', status: 'active', timezone: 'Europe/Brussels' }]
  tabellen.sales_calendar_connections.push({ id: 'cal', name: 'Bram', sales_client_id: 'o', status: 'connected', active: true, provider: 'google', clickup_assignee_id: 200511713 })
  const u = (h: number) => new Date(Date.parse('2026-12-01T00:00:00Z') + h * 3600_000).toISOString()
  agendaItem(AG.BRAM, 'Gewone taak', u(9), u(10))
  agendaItem(AG.BRAM, 'Geheime taak', u(11), u(12), { prive: true, eigenaar_id: AG.BRAM })
  const samen = agendaItem(AG.BRAM, 'Prive met ons twee', u(13), u(14), { prive: true, eigenaar_id: AG.BRAM })
  tabellen.ag_toegewezen.push({ item_id: samen.id, persoon_id: AG.MARCO })
  const titels = async (kijker?: unknown) => (await kalenderData(hulp as never, { agendaId: 'cal', van: Date.parse(u(0)), tot: Date.parse(u(24)), kijker: kijker as never })).items.map((i) => i.titel)
  const marco = { userId: 'u-marco', naam: 'M', email: ['m', 'voorbeeld.test'].join('@'), isAdmin: true }
  assert.deepEqual(await titels(marco), ['Gewone taak', 'Bezet', 'Prive met ons twee'])
  assert.deepEqual(await titels({ ...marco, userId: 'u-onbekend' }), ['Bezet', 'Bezet', 'Bezet'])
  assert.deepEqual(await titels(), ['Gewone taak', 'Geheime taak', 'Prive met ons twee']) // zonder kijker (planner, klantboeking)
})

test('Calendar: een verkoopafspraak van het andere bedrijf is Bezet voor wie aan één bedrijf vastzit, en de waarschuwing noemt een vast blok en een herhalende afspraak apart', async () => {
  const { tabellen, agendaKlaarzetten, AG } = await import('./hulp-meetings-nep')
  const { kalenderData, controleerConflicten } = await import('../lib/meetings/kalender-server')
  agendaKlaarzetten()
  tabellen.sales_clients = [{ id: 'o', name: 'Test', status: 'active', timezone: 'Europe/Brussels' }]
  tabellen.sales_calendar_connections = [{ id: 'cal', name: 'Bram', sales_client_id: 'o', status: 'connected', active: true, provider: 'google', clickup_assignee_id: 200511713 }]
  tabellen.sales_pipelines = [{ id: 'p-ngm', key: 'nextgenmedia' }, { id: 'p-ngs', key: 'nextgensolutions' }]
  const u = (h: number) => new Date(Date.parse('2026-12-01T00:00:00Z') + h * 3600_000).toISOString()
  tabellen.sales_appointments = [['a-ngm', 'p-ngm', 9], ['a-ngs', 'p-ngs', 11], ['a-geen', null, 13]].map(([id, pipeline_id, h]) => ({ id, pipeline_id, sales_client_id: 'o', calendar_id: 'cal', lead_id: null, status: 'scheduled', titel: `Gesprek ${id}`, starts_at: u(h as number), ends_at: u((h as number) + 1) }))
  tabellen.staff_members = [{ id: 'st', auth_user_id: 'u-marco', active: true, verwijderd_at: null, permissions: ['agenda', 'sales'], rol: 'medewerker', bedrijven: ['nextgensolutions'] }]
  const reeks = (id: string, soort: string, x: Rij = {}) => ({ id, soort, blok_type: null, titel: id, kleur: null, personen: [AG.BRAM], lijst_id: null, prive: false, dagen: [2], interval_weken: 1, van: '17:00', tot: '18:00', start_datum: '2026-12-01', eind_datum: null, uitzonderingen: [], eigenaar_id: AG.BRAM, verwijderd_op: null, ...x })
  tabellen.ag_reeksen = [reeks('Sales', 'blok'), reeks('Weekreview', 'afspraak'), reeks('Geheim', 'afspraak', { prive: true })]
  const marco = { userId: 'u-marco', naam: 'M', email: ['m', 'voorbeeld.test'].join('@'), isAdmin: false }
  const titels = async (kijker: unknown, verkoopDetails = true) => (await kalenderData(hulp as never, { agendaId: 'cal', van: Date.parse(u(0)), tot: Date.parse(u(24)), verkoopDetails, kijker: kijker as never })).items.map((i) => i.titel)
  assert.deepEqual(await titels(marco), ['Bezet', 'Gesprek a-ngs', 'Bezet'])
  assert.deepEqual(await titels({ ...marco, isAdmin: true }), ['Gesprek a-ngm', 'Gesprek a-ngs', 'Gesprek a-geen'])
  assert.deepEqual(await titels(marco, false), ['Verkoopafspraak', 'Verkoopafspraak', 'Verkoopafspraak'])
  const c = await controleerConflicten(hulp as never, { agendaId: 'cal', start: Date.parse(u(16)), eind: Date.parse(u(17)), kijker: { ...marco, isAdmin: true } })
  assert.deepEqual(c.lijst.map((x) => x.titel).sort(), ['Bezet', 'Herhalende afspraak: Weekreview', 'Vast blok: Sales'])
})
