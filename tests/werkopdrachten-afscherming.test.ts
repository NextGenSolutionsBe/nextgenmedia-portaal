// Werkopdrachten voor wie aan één bedrijf vastzit: enkel die van zijn bedrijf (en wat hij zelf maakte zonder bedrijf), in de
// lijst, het detail, elke actie en Op te volgen; koppelen enkel wat hij elders ook ziet. Zonder vast bedrijf verandert niets.
// Uitvoeren: npx tsx --test tests/werkopdrachten-afscherming.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [SOL, MED, EIGEN, LEEG] = [1, 2, 3, 4].map(U), K_SOL = U(11), K_MED = U(12), JAN = 'u-jonas'
let bank: any, vast: string | null
const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => bank }
  if (req === '@/lib/instellingen/laden') return { magIk: async () => ({ userId: JAN, email: '', naam: 'Jonas' }), leesInstellingen: async () => ({}) }
  if (req === '@/lib/actor-namen') return { leesActorNamen: async () => ({ [JAN]: { kort: 'Jonas' } }) }
  if (req === '@/lib/personeel/server') return { meld: async () => {} }
  if (/(^\.|bedrijven)\/weergave$/.test(req)) return { vastBedrijfVan: async () => vast }
  if (req === 'react') { const m = vorige.call(this, req, ...rest); return { ...m, cache: (f: unknown) => f } }
  return vorige.call(this, req, ...rest)
}
const { GET, POST } = require('../app/api/admin/werkopdrachten/route') as typeof import('../app/api/admin/werkopdrachten/route')
const lees = async (qs: string) => { const r = await GET(new NextRequest(`https://app.test/api${qs}`)); return { status: r.status, j: await r.json() as any } }
const doe = async (body: object) => { const r = await POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify(body) })); return [r.status, (await r.json()).error ?? null] }
const wo = (id: string, bedrijf: string | null, over: object = {}) => ({ id, titel: `Opdracht ${id.slice(-1)}`, bedrijf, status: 'opgeleverd', versie: 1, client_id: null, opdracht_id: null, contract_id: null, links: [], verwijderd_op: null, aangemaakt_door_id: 'u-bram', opgeleverd_op: '2026-12-20T10:00:00Z', ...over })
const titel = (id: string) => bank.tabellen.werkopdrachten.find((w: any) => w.id === id).titel

beforeEach(() => {
  vast = 'nextgensolutions'
  bank = nepDatabank({
    werkopdrachten: [wo(SOL, 'nextgensolutions'), wo(MED, 'nextgenmedia'), wo(EIGEN, null, { aangemaakt_door_id: JAN }), wo(LEEG, null)],
    opdrachten: [{ id: U(21), titel: 'Automatisatie', client_id: K_SOL, merk: 'nextgensolutions', diensten: [], status: 'open' }, { id: U(22), titel: 'Reels', client_id: K_SOL, merk: 'nextgenmedia', diensten: [], status: 'open' }, { id: U(23), titel: 'Branding', client_id: K_MED, merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: [], status: 'open' }],
    contracts: [{ id: U(31), title: 'Audit', client_id: K_SOL, bedrijf: 'nextgensolutions' }, { id: U(32), title: 'Social media', client_id: K_SOL, bedrijf: 'nextgenmedia' }],
    clients: [{ id: K_SOL, company_name: 'Een' }, { id: K_MED, company_name: 'Twee' }], personeel: [],
  })
  for (const o of bank.tabellen.opdrachten) o.bedrijf ??= o.merk
  const van = bank.from
  bank.from = (tabel: string) => Object.assign(van(tabel), { gte() { return this } })
})

test('lijst, detail en Op te volgen: enkel zijn bedrijf en wat hij zelf maakte', async () => {
  const ids = async (qs: string, k: string) => ((await lees(qs)).j[k] as any[]).map((w) => w.id).sort()
  assert.deepEqual(await ids('', 'werkopdrachten'), [SOL, EIGEN])
  assert.deepEqual(await ids('?opvolgen=1', 'items'), [SOL, EIGEN])
  assert.equal((await lees(`?id=${SOL}`)).status, 200)
  // Van het andere bedrijf, zonder bedrijf en onbekend: hetzelfde antwoord.
  for (const id of [MED, LEEG, U(99)]) for (const qs of ['', '&bestand=x&json=1']) assert.deepEqual(await lees(`?id=${id}${qs}`), { status: 400, j: { error: 'Werkopdracht niet gevonden.' } })
  vast = null
  assert.equal((await ids('', 'werkopdrachten')).length, 4)
  assert.ok(!('aangemaakt_door_id' in (await lees('')).j.werkopdrachten[0]))
  assert.equal((await lees(`?id=${MED}`)).status, 200)
})

test('wijzigen: een opdracht van het andere bedrijf blijft zoals ze was', async () => {
  for (const b of [{ actie: 'wijzig', titel: 'Overgenomen' }, { actie: 'goedkeuren' }, { actie: 'archiveer' }, { actie: 'bericht', tekst: 'Hoi' }, { actie: 'bestand.weg', bestand_id: U(40) }]) {
    assert.deepEqual(await doe({ id: MED, ...b }), [400, 'Werkopdracht niet gevonden.'], b.actie)
  }
  assert.deepEqual([titel(MED), bank.schrijf], ['Opdracht 2', []])
  assert.deepEqual(await doe({ id: SOL, actie: 'wijzig', titel: 'Aangepast', bedrijf: 'nextgenmedia' }), [200, null])
  assert.deepEqual([titel(SOL), bank.tabellen.werkopdrachten[0].bedrijf], ['Aangepast', 'nextgensolutions'])
})

test('koppelen: enkel klanten, kaarten en contracten die hij elders ook ziet, en wat hij maakt is van zijn bedrijf', async () => {
  assert.deepEqual((await lees(`?koppelen=${K_SOL}`)).j, { kaarten: [{ id: U(21), titel: 'Automatisatie', status: 'open' }], contracten: [{ id: U(31), titel: 'Audit' }] })
  assert.deepEqual((await lees(`?koppelen=${K_MED}`)).j, { kaarten: [], contracten: [] })
  for (const k of [{ client_id: K_MED }, { opdracht_id: U(23) }, { contract_id: U(32) }]) {
    assert.deepEqual(await doe({ actie: 'maak', titel: 'Nieuwe opdracht', ...k }), [400, 'Klant, project of contract niet gevonden.'], JSON.stringify(k))
    assert.deepEqual(await doe({ actie: 'wijzig', id: SOL, ...k }), [400, 'Klant, project of contract niet gevonden.'], JSON.stringify(k))
  }
  assert.equal(bank.tabellen.werkopdrachten.length, 4)
  assert.deepEqual(await doe({ actie: 'maak', titel: 'Nieuwe opdracht', client_id: K_SOL, opdracht_id: U(21) }), [200, null])
  assert.equal(bank.tabellen.werkopdrachten.at(-1).bedrijf, 'nextgensolutions')
  vast = null
  assert.equal((await lees(`?koppelen=${K_SOL}`)).j.kaarten.length, 2)
  assert.deepEqual(await doe({ actie: 'maak', titel: 'Nieuwe opdracht', client_id: K_MED }), [200, null])
})

test('een zaakvoerder maakt ze zonder projectkaart: het bedrijf komt van het contract, of van een klant van maar één bedrijf', async () => {
  vast = null
  const T = bank.tabellen
  const na = async (over: object) => { assert.deepEqual(await doe({ actie: 'maak', titel: 'Nieuwe opdracht', ...over }), [200, null]); return T.werkopdrachten.at(-1).bedrijf }
  assert.equal(await na({ client_id: K_SOL, contract_id: U(31) }), 'nextgensolutions')
  assert.equal(await na({ client_id: K_MED }), 'nextgenmedia')
  assert.equal(await na({ client_id: K_SOL }), null, 'klant van beide bedrijven: niet gokken')
  assert.equal(await na({}), null)
  // De medewerker van Solutions vindt die van het contract nu ook, die van Media niet.
  for (const w of T.werkopdrachten) w.aangemaakt_door_id = 'iemand-anders'
  vast = 'nextgensolutions'
  assert.deepEqual(((await lees('')).j.werkopdrachten as any[]).filter((w) => w.titel === 'Nieuwe opdracht').map((w) => w.bedrijf), ['nextgensolutions'])
  // Niet te lezen van wie het is: een fout, geen opdracht die niemand vindt.
  vast = null
  const aantal = T.werkopdrachten.length
  bank.fout = (t: string) => (t === 'contracts' ? 'canceling statement due to statement timeout' : undefined)
  assert.equal((await doe({ actie: 'maak', titel: 'Nieuwe opdracht', client_id: K_SOL, contract_id: U(31) }))[0], 400)
  assert.equal(T.werkopdrachten.length, aantal)
})
