// Kaart verwijderen of samenvoegen: wat eraan hing verhuist, en bij een fout hangt contract of deal nog ergens.
// Uitvoeren: npx tsx --test tests/opdrachten-verhuizen.test.ts
import { stand, maakAdmin, type Db } from './hulp-pipeline-nep'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { verwijderPlan, type KaartKort } from '../lib/opdrachten-verwijderen'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { verwijderKaart } = require('../lib/opdrachten-verwijderen-server') as typeof import('../lib/opdrachten-verwijderen-server')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { voegKaartenSamen } = require('../lib/opdrachten-dubbel-server') as typeof import('../lib/opdrachten-dubbel-server')

const kaart = (id: string, extra: Record<string, unknown> = {}) => ({ id, titel: id, client_id: 'klant', klant_vrij: null, contract_id: null as string | null, ngs_deal_id: null as string | null, status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', diensten: [] as string[], created_at: '2026-12-01T10:00:00Z', ...extra })
const metDeal = { merk: 'nextgensolutions', bedrijf: 'nextgensolutions' }

beforeEach(() => { stand.faal = () => false })

const basis = (): Db => ({
  clients: [{ id: 'klant', company_name: 'Bakkerij Peeters' }],
  contracts: [{ id: 'c1', bedrijf: 'nextgenmedia', ngs_deal_id: null }],
  opdrachten: [kaart('weg', { contract_id: 'c1' }), kaart('blijft')],
  opdracht_taken: [{ id: 't1', opdracht_id: 'weg', ag_item_id: 'ag1' }],
  ag_items: [{ id: 'ag1', beschrijving: 'Zie /admin/opdrachten?opdracht=weg', beschrijving_json: null }],
  werk_bijlagen: [{ id: 'b1', opdracht_id: 'weg' }],
  doorverwijzingen: [{ id: 'd1', opdracht_id: 'weg' }],
  offertes: [{ id: 'o1', opdracht_id: 'weg', titel: 'Site', status: 'verstuurd' }],
  klant_meetings: [{ id: 'm1', project_id: 'weg' }],
  mail_opvolging_afgehandeld: [{ id: 'a1', opdracht_id: 'weg', sleutel: 'x' }],
})

test('verwijderen met een andere kaart: taken, bestanden, doorverwijzing en opgevolgd verhuizen mee', async () => {
  stand.db = basis()
  const uit = await verwijderKaart(maakAdmin(), 'weg', null)
  assert.deepEqual(uit, { ok: true, naar: { id: 'blijft', titel: 'blijft' } })
  for (const t of ['opdracht_taken', 'werk_bijlagen', 'doorverwijzingen', 'offertes', 'mail_opvolging_afgehandeld']) assert.equal(stand.db[t][0].opdracht_id, 'blijft', t)
  assert.equal(stand.db.opdrachten.length, 1)
  assert.equal(stand.db.opdrachten[0].contract_id, 'c1')
  assert.match(String(stand.db.ag_items[0].beschrijving), /opdracht=blijft$/)
})

test('heeft de andere kaart al een doorverwijzing, dan blijft die (hoogstens één per kaart)', async () => {
  stand.db = basis()
  stand.db.doorverwijzingen.push({ id: 'd2', opdracht_id: 'blijft' })
  assert.equal((await verwijderKaart(maakAdmin(), 'weg', null)).ok, true)
  assert.equal(stand.db.doorverwijzingen.filter((d) => d.opdracht_id === 'blijft').length, 1)
})

test('zonder andere kaart werkt verwijderen zoals vroeger, ook met taken', async () => {
  stand.db = { opdrachten: [kaart('weg')], opdracht_taken: [{ id: 't1', opdracht_id: 'weg', ag_item_id: null }] }
  assert.deepEqual(await verwijderKaart(maakAdmin(), 'weg', null), { ok: true, naar: null })
})

test('lukt een verhuis niet, dan blijft de kaart staan met haar contract', async () => {
  stand.db = basis()
  stand.faal = (modus, tabel) => modus === 'update' && tabel === 'werk_bijlagen'
  await assert.rejects(() => verwijderKaart(maakAdmin(), 'weg', null))
  assert.deepEqual(stand.db.opdrachten.map((o) => o.contract_id), ['c1', null])
})

test('lukte het verwijderen wel maar kwam er een fout terug, dan blijft het contract op de andere kaart', async () => {
  stand.db = basis()
  stand.faal = (modus, tabel) => { if (modus !== 'delete' || tabel !== 'opdrachten') return false; stand.db.opdrachten = stand.db.opdrachten.filter((o) => o.id !== 'weg'); return true }
  await assert.rejects(() => verwijderKaart(maakAdmin(), 'weg', null))
  assert.deepEqual(stand.db.opdrachten.map((o) => [o.id, o.contract_id]), [['blijft', 'c1']])
})

test('kreeg de andere kaart intussen een contract, dan blijft alles staan', async () => {
  stand.db = basis()
  let bezet = false
  // Iemand anders koppelt net een contract aan de andere kaart, vlak nadat het plan gemaakt is.
  stand.faal = (modus, tabel) => { if (modus === 'update' && tabel === 'opdrachten' && !bezet) { bezet = true; stand.db.opdrachten[1].contract_id = 'c9' } return false }
  const uit = await verwijderKaart(maakAdmin(), 'weg', null)
  assert.equal(uit.ok, false)
  assert.deepEqual(stand.db.opdrachten.map((o) => o.contract_id), ['c1', 'c9'])
  assert.equal(stand.db.opdracht_taken[0].opdracht_id, 'weg')
})

test('contract of offerte van Media verhuist nooit naar een kaart van Solutions', async () => {
  const media = kaart('a', { contract_id: 'c1' }) as KaartKort
  const solutions = kaart('s', metDeal) as KaartKort
  const lopend = [{ id: 'o', titel: 'Site', status: 'verstuurd' }]
  assert.equal(verwijderPlan(media, [solutions], [], { bedrijf: 'nextgenmedia' }).ok, false)
  assert.equal(verwijderPlan(kaart('a') as KaartKort, [solutions], lopend).ok, false)
  assert.deepEqual(verwijderPlan(kaart('a') as KaartKort, [solutions, kaart('b') as KaartKort], lopend), { ok: true, contractNaar: null, restNaar: 'b' })
  // Een contract zonder duidelijk bedrijf volgt het bedrijf van de kaart.
  for (const bedrijf of [null, 'algemeen']) {
    assert.equal(verwijderPlan(media, [solutions], [], { bedrijf }).ok, false)
    assert.deepEqual(verwijderPlan(media, [solutions, kaart('b') as KaartKort], [], { bedrijf }), { ok: true, contractNaar: 'b', restNaar: 'b' })
  }
  // Staat een contract van Media verkeerd op een kaart van Solutions, dan gaat enkel het contract naar de kaart van Media.
  assert.deepEqual(verwijderPlan(kaart('s', { ...metDeal, contract_id: 'c1' }) as KaartKort, [kaart('b') as KaartKort], [], { bedrijf: 'nextgenmedia' }), { ok: true, contractNaar: 'b', restNaar: null })
  assert.deepEqual(verwijderPlan(kaart('s', { ...metDeal, contract_id: 'c1' }) as KaartKort, [kaart('b') as KaartKort, kaart('s2', metDeal) as KaartKort], lopend, { bedrijf: 'nextgenmedia' }), { ok: true, contractNaar: 'b', restNaar: 's2' })
  assert.equal(verwijderPlan(kaart('s', { ...metDeal, contract_id: 'c1' }) as KaartKort, [kaart('b') as KaartKort], lopend, { bedrijf: 'nextgenmedia' }).ok, false)
  stand.db = basis()
  Object.assign(stand.db.opdrachten[1], metDeal)
  assert.equal((await verwijderKaart(maakAdmin(), 'weg', null)).ok, false)
  assert.equal(stand.db.opdrachten.length, 2)
})

const samen = (): Db => ({
  clients: [{ id: 'klant', company_name: 'Bakkerij Peeters' }],
  contracts: [{ id: 'c1', bedrijf: 'nextgensolutions', ngs_deal_id: null }],
  opdrachten: [kaart('contract', { ...metDeal, contract_id: 'c1', status: 'getekend' }), kaart('deal', { ...metDeal, ngs_deal_id: 'deal-1' })],
  offertes: [{ id: 'o1', opdracht_id: 'deal' }],
})

test('samenvoegen: mislukt een stap onderweg, dan hangt de deal nog aan haar kaart en lukt opnieuw proberen', async () => {
  stand.db = samen()
  stand.faal = (modus, tabel) => modus === 'update' && tabel === 'offertes'
  await assert.rejects(() => voegKaartenSamen(maakAdmin(), 'contract', 'deal', null))
  assert.equal(stand.db.opdrachten.find((o) => o.id === 'deal')?.ngs_deal_id, 'deal-1')
  stand.faal = () => false
  assert.equal((await voegKaartenSamen(maakAdmin(), 'contract', 'deal', null)).ok, true)
  assert.deepEqual(stand.db.opdrachten.map((o) => [o.id, o.contract_id, o.ngs_deal_id]), [['contract', 'c1', 'deal-1']])
})

test('samenvoegen: weigert de databank de blijvende kaart, dan komt de deal terug op haar kaart', async () => {
  stand.db = samen()
  stand.faal = (modus, tabel, w) => modus === 'update' && tabel === 'opdrachten' && w.ngs_deal_id === 'deal-1' && 'updated_at' in w
  await assert.rejects(() => voegKaartenSamen(maakAdmin(), 'contract', 'deal', null))
  assert.equal(stand.db.opdrachten.find((o) => o.id === 'deal')?.ngs_deal_id, 'deal-1')
})

// Een storing is niet "er hangt niets aan": een kaart gaat pas weg als zeker is dat alles mee is.
const stuk = (modus: string, tabel: string) => { stand.faal = (m, t) => m === modus && t === tabel }

test('verwijderen: zijn de offertes niet te lezen, dan blijft de kaart staan met wat eraan hangt', async () => {
  stand.db = { ...basis(), opdrachten: [kaart('weg'), kaart('blijft')] }
  stuk('select', 'offertes')
  await assert.rejects(() => verwijderKaart(maakAdmin(), 'weg', null))
  assert.equal(stand.db.opdrachten.length, 2)
  assert.equal(stand.db.opdracht_taken[0].opdracht_id, 'weg')
  // Zonder storing verhuist alles zoals altijd mee met de offerte.
  stand.faal = () => false
  assert.equal((await verwijderKaart(maakAdmin(), 'weg', null)).ok, true)
  assert.equal(stand.db.opdracht_taken[0].opdracht_id, 'blijft')
})

for (const [wat, modus, tabel] of [
  ['zijn de taken niet te lezen', 'select', 'opdracht_taken'], ['zijn de agendataken niet te lezen', 'select', 'ag_items'], ['is de link in een agendataak niet aan te passen', 'update', 'ag_items'],
]) test(`${wat}, dan blijft de kaart staan en lukt opnieuw proberen (verwijderen en samenvoegen)`, async () => {
  const metTaak = (db: Db, id: string): Db => ({ ...db, opdracht_taken: [{ id: 't1', opdracht_id: id, ag_item_id: 'ag1' }], ag_items: [{ id: 'ag1', beschrijving: `Zie /admin/opdrachten?opdracht=${id}`, beschrijving_json: null }] })
  for (const [db, doe, naar] of [
    [metTaak(basis(), 'weg'), () => verwijderKaart(maakAdmin(), 'weg', null), 'blijft'],
    [metTaak(samen(), 'deal'), () => voegKaartenSamen(maakAdmin(), 'contract', 'deal', null), 'contract'],
  ] as [Db, () => Promise<{ ok: boolean }>, string][]) {
    stand.db = db
    stuk(modus, tabel)
    await assert.rejects(doe, naar)
    assert.equal(stand.db.opdrachten.length, 2, naar)
    stand.faal = () => false
    assert.equal((await doe()).ok, true, naar)
    assert.equal(stand.db.opdracht_taken[0].opdracht_id, naar)
    assert.equal(stand.db.ag_items[0].beschrijving, `Zie /admin/opdrachten?opdracht=${naar}`)
  }
})

for (const [tabel, rij] of [['uitvoering_kaarten', { soort: 'webdesign' }], ['doorverwijzingen', {}]] as [string, object][]) {
  test(`samenvoegen: wat maar één keer per kaart mag en niet te lezen is, houdt het samenvoegen tegen (${tabel})`, async () => {
    stand.db = { ...samen(), [tabel]: [{ id: 'a', opdracht_id: 'contract', ...rij }, { id: 'b', opdracht_id: 'deal', ...rij }] }
    stuk('select', tabel)
    await assert.rejects(() => voegKaartenSamen(maakAdmin(), 'contract', 'deal', null))
    assert.equal(stand.db.opdrachten.length, 2)
    assert.deepEqual(stand.db[tabel].map((r) => r.opdracht_id), ['contract', 'deal'])
    // Zonder storing zegt de app gewoon waarom het niet kan.
    stand.faal = () => false
    assert.equal((await voegKaartenSamen(maakAdmin(), 'contract', 'deal', null)).ok, false)
  })
}
