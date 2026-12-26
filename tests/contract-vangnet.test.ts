/**
 * Het vangnet voor facturen uit een contract: de planner maakt een plan af dat bij het tekenen niet bewaard raakte. Enkel het
 * laatste plan van een contract telt, en staat er nog niets van, dan enkel zolang er helemaal nog geen facturen zijn. Zo komen
 * er nooit twee reeksen naast elkaar, komt niets terug dat iemand weghaalde, en zegt het contract nooit dat er iets gepland is
 * wat er niet staat. Echte routes, verzonnen gegevens.
 * Uitvoeren: npx tsx --test tests/contract-vangnet.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, type Db } from './hulp-factuurroutes'
import Module from 'node:module'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { maakPlan } from '../lib/facturatie/contract-plan'

const CONTRACT = '44444444-4444-4444-8444-444444444444', KLANT = '22222222-2222-4222-8222-222222222222', KAART = '33333333-3333-4333-8333-333333333333', OFFERTE = '11111111-1111-4111-8111-111111111111'
const HAPERT = 'geen verbinding vrij'
let db: Db
delete process.env.ANTHROPIC_API_KEY
console.error = console.warn = () => {}
const wie = { id: 'u', userId: 'u', email: null }
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => wie },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
  '@/lib/sales/doorverwijzing-server': { cadeauNaTekenen: async () => 0 },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...r: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...r) }
const { planFacturenUitContract, planNaOndertekening, planNietGelukteFacturen } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')
const route = require('../app/api/admin/contracts/[id]/facturen-plannen/route') as typeof import('../app/api/admin/contracts/[id]/facturen-plannen/route')

const DRIE_MAANDEN = { invoice_frequency: 'maandelijks', expected_invoice_count: 3, expected_invoice_amount_excl: 500, contract_waarde_excl: 1500, first_invoice_date: '2027-01-01', start_date: '2027-01-01' }
beforeEach(() => {
  db = metKolommen(nepDatabank({
    clients: [{ id: KLANT, company_name: 'Garage', btw_nummer: 'BE0403170701' }], invoices: [], invoice_lines: [], recurring_invoices: [], contract_facturatie_log: [],
    contracts: [{ id: CONTRACT, title: 'Social media', status: 'signed', client_id: KLANT, signed_at: '2026-12-10T10:00:00Z', bedrijf: 'nextgenmedia', ...DRIE_MAANDEN }],
  }))
  // Zoals de databank: elke rij krijgt het tijdstip waarop ze er kwam. Alles hier is van een half uur geleden, in volgorde.
  let tijd = Date.now() - 30 * 60_000
  const nu = (r: Rij) => ({ created_at: new Date(tijd += 1000).toISOString(), ...r }), from = db.from
  db.from = (t: string) => { const q = from(t), { insert } = q; q.insert = (d: any) => insert(Array.isArray(d) ? d.map(nu) : nu(d)); return q }
})
const contract = () => db.tabellen.contracts[0]
const plan = () => planFacturenUitContract(db as never, CONTRACT) as Promise<any>
const planner = () => planNietGelukteFacturen(db as never)
const er = () => db.tabellen.invoices.filter((f) => f.contract_id === CONTRACT && f.status === 'te_versturen')
const maanden = () => er().map((f) => String(f.voorstel_sleutel).slice(CONTRACT.length + 1)).sort()
const samen = () => er().reduce((s, f) => s + Number(f.amount_excl), 0)
const log = () => db.tabellen.contract_facturatie_log
const scherm = async () => (await route.GET(new NextRequest('https://app.test/api'), { params: Promise.resolve({ id: CONTRACT }) })).json() as Promise<any>
/** Wat er in het groen staat: "Facturen automatisch gepland uit het contract: …" (zoals facturen-uit-contract.tsx beslist). */
const groen = async () => { const s = await scherm(); return s.facturen > 0 && s.laatste?.sync_status === 'ok' ? String(s.laatste.details?.samenvatting) : null }
/** Het plan is opgeschreven, en dan valt de databank weg: er staat nog geen enkele factuur. */
async function planBleefSteken() {
  let weg = false
  db.fout = (t, s) => { if (weg) return HAPERT; if (t === 'contract_facturatie_log' && s === 'insert') weg = true }
  await plan().catch(() => null)
  db.fout = null
  assert.deepEqual([er().length, log().at(-1)?.sync_status], [0, 'bezig'])
}
/** Deze keren (1 = de eerste) mislukt het bewaren in deze tabel. */
const mislukt = (tabel: string, soort: string, keren: number[]) => { let n = 0; db.fout = (t, s) => (t === tabel && s === soort && keren.includes(++n) ? HAPERT : undefined) }

test('bleef het plan steken en deed niemand iets, dan maakt de planner het af', async () => {
  await planBleefSteken()
  assert.equal((await scherm()).facturen, 0)
  assert.deepEqual([await planner(), maanden(), samen()], [3, ['2027-01', '2027-02', '2027-03'], 1500])
  assert.match(await groen() ?? '', /3 facturen/)
  assert.equal(await planner(), 0)
})

const reeks = (r: Rij) => () => { db.tabellen.recurring_invoices.push({ id: 'reeks', contract_id: CONTRACT, active: true, deleted_at: null, start_month: '2027-01', end_month: null, invoice_day: 'last', amount_excl: 500, ...r }) }
const INTUSSEN: [string, () => void][] = [
  ['een maandreeks met een ander bedrag', reeks({ amount_excl: 550 })],
  ['een maandreeks op een andere dag', reeks({ invoice_day: 'mid' })],
  ['de aanvaarde brandingofferte van het project', () => {
    db.tabellen.opdrachten = [{ id: KAART, contract_id: CONTRACT }]
    db.tabellen.offertes = [{ id: OFFERTE, opdracht_id: KAART, status: 'geaccepteerd', bedrag_excl: 1500 }]
    for (const n of [1, 2]) db.tabellen.invoices.push({ id: `b${n}`, contract_id: null, voorstel_sleutel: `branding:${OFFERTE}:${n}-start`, status: 'te_versturen', amount_excl: 750 })
  }],
  ['de auditfactuur van zijn deal', () => {
    contract().ngs_deal_id = KAART
    db.tabellen.invoices.push({ id: 'audit', contract_id: null, voorstel_sleutel: `ngs-audit:${KAART}`, status: 'te_versturen', amount_excl: 1500 })
  }],
  ['één losse factuur', () => { db.tabellen.invoices.push({ id: 'los', contract_id: CONTRACT, invoice_month: '2027-01', amount_excl: 120, status: 'te_versturen' }) }],
]
for (const [wat, doe] of INTUSSEN) test(`nog niets van het plan bewaard en intussen staat er ${wat}: er komt niets bij, en niets zegt dat het gepland is`, async () => {
  await planBleefSteken()
  doe()
  const voor = db.tabellen.invoices.length
  for (const ronde of [1, 2]) assert.deepEqual([await planner(), db.tabellen.invoices.length], [0, voor], `ronde ${ronde}`)
  assert.ok((await scherm()).facturen > 0)
  assert.equal(await groen(), null)
})

test('haalde het team alles weg en maakte het zelf een factuur, dan zegt het contract niet dat ze vanzelf gepland zijn', async () => {
  mislukt('invoices', 'insert', [2, 3])
  await plan(); db.fout = null
  for (const f of er()) f.status = 'geannuleerd'
  assert.equal(await planner(), 0)
  assert.equal((await scherm()).facturen, 0, 'het contract vraagt weer om facturen')
  db.tabellen.invoices.push({ id: 'los', contract_id: CONTRACT, invoice_month: '2027-01', amount_excl: 120, status: 'te_versturen' })
  assert.deepEqual([await planner(), er().length, await groen()], [0, 1, null])
})

test('verbeterde iemand het contract en plande die opnieuw, dan telt enkel dat laatste plan', async () => {
  const eenmalig = { invoice_frequency: 'eenmalig', expected_invoice_count: 1, expected_invoice_amount_excl: 1500 }, vanafFebruari = { first_invoice_date: '2027-02-01', start_date: '2027-02-01' }
  for (const [anders, aantal, som] of [[eenmalig, 1, 1500], [vanafFebruari, 3, 1500]] as const) {
    db.tabellen.invoices = []; log().length = 0; Object.assign(contract(), DRIE_MAANDEN)
    await planBleefSteken()
    Object.assign(contract(), anders)
    assert.deepEqual([(await plan()).aantal, er().length], [aantal, aantal])
    const voor = maanden()
    assert.deepEqual([await planner(), maanden(), samen()], [0, voor, som])
    assert.match(await groen() ?? '', aantal === 1 ? /1 factuur/ : /3 facturen/)
  }
})

test('raakte dat laatste plan zelf half bewaard, dan maakt de planner dat af en niet het vorige', async () => {
  await planBleefSteken()
  Object.assign(contract(), { first_invoice_date: '2027-02-01', start_date: '2027-02-01', expected_invoice_amount_excl: 600, contract_waarde_excl: 1800 })
  mislukt('invoices', 'insert', [2, 3])
  assert.deepEqual([(await plan()).nietGelukt.length, er().length], [1, 2])
  db.fout = null
  assert.deepEqual([await planner(), maanden(), samen()], [1, ['2027-02', '2027-03', '2027-04'], 1800])
  assert.equal(await planner(), 0)
})

test('lukt er bij het opnieuw plannen niets, of ontbreekt er nu iets, dan komt het vorige plan ook niet meer', async () => {
  for (const wat of ['niets bewaard', 'onvolledig']) {
    log().length = 0; Object.assign(contract(), DRIE_MAANDEN)
    await planBleefSteken()
    if (wat === 'onvolledig') {
      Object.assign(contract(), { expected_invoice_amount_excl: null, contract_waarde_excl: null })
      assert.equal((await plan()).status, 'onvolledig')
    } else {
      contract().expected_invoice_amount_excl = 700
      db.fout = (t, s) => (t === 'invoices' && s === 'insert' ? HAPERT : undefined)
      await assert.rejects(plan(), /geen verbinding/)
      db.fout = null
    }
    assert.deepEqual([await planner(), er().length], [0, 0], wat)
    assert.equal((await scherm()).facturen, 0, 'het contract blijft om facturen vragen')
  }
})

test('strandde een latere poging voor er een plan was, dan wordt het half bewaarde plan toch afgemaakt', async () => {
  let gelukt = 0, weg = false
  db.voor = (t, s) => { if (gelukt >= 1) weg = true; if (t === 'invoices' && s === 'insert') gelukt++ }
  // Het logboek is er het eerst terug: de app schrijft nog op dat het plannen mislukte, zonder plan erbij.
  db.fout = (t, s) => (weg && !(t === 'contract_facturatie_log' && s === 'insert') ? HAPERT : undefined)
  await planNaOndertekening(db as never, CONTRACT)
  db.fout = null; db.voor = null
  assert.deepEqual([er().length, log().map((l) => [l.sync_status, 'niet_gelukt' in l.details])], [1, [['bezig', true], ['fout', false]]])
  await planner()
  assert.deepEqual([maanden(), samen()], [['2027-01', '2027-02', '2027-03'], 1500])
})

test('alles bewaard maar de stand van het plan niet: wat iemand annuleerde of crediteerde, komt niet terug', async () => {
  for (const status of ['geannuleerd', 'gecrediteerd']) {
    db.tabellen.invoices = []; log().length = 0
    mislukt('contract_facturatie_log', 'update', [1, 2])
    assert.equal((await plan()).aantal, 3)
    db.fout = null
    assert.equal(log().at(-1)!.sync_status, 'bezig')
    db.tabellen.invoices.find((f) => f.voorstel_sleutel === `${CONTRACT}:2027-02`)!.status = status
    for (const ronde of [1, 2]) assert.deepEqual([await planner(), maanden(), log().at(-1)!.sync_status], [0, ['2027-01', '2027-03'], 'ok'], `${status}, ronde ${ronde}`)
  }
})

test('lukt de stand van het plan de eerste keer niet, dan probeert de app het meteen nog eens', async () => {
  mislukt('contract_facturatie_log', 'update', [1])
  assert.equal((await plan()).aantal, 3)
  assert.deepEqual([log().at(-1)!.sync_status, log().at(-1)!.details.invoice_ids?.length], ['ok', 3])
})

test('wat er in het contract ontbreekt, raakt bewaard en gelezen, ook als de databank één keer hapert', async () => {
  Object.assign(contract(), { contract_waarde_excl: null, expected_invoice_amount_excl: null, expected_invoice_count: null, invoice_frequency: null })
  let n = 0
  db.fout = (t, s) => (t === 'contract_facturatie_log' && s === 'insert' && ++n === 1 ? HAPERT : undefined)
  assert.equal((await plan()).status, 'onvolledig')
  assert.deepEqual(log().map((l) => l.sync_status), ['onvolledig'])
  // Een lezing die mislukt, is geen contract waar nog nooit iets voor gepland is.
  db.fout = (t, s) => (t === 'contract_facturatie_log' && s === 'select' ? HAPERT : undefined)
  assert.ok((await scherm()).error)
  db.fout = null
  assert.equal((await scherm()).laatste.sync_status, 'onvolledig')
})

test('een vroeger plan dat het team annuleerde, houdt de facturen van het nieuwe plan niet tegen', async () => {
  await plan()
  for (const f of er()) f.status = 'geannuleerd'
  contract().expected_invoice_amount_excl = 600
  // Zelfde maanden, dus dezelfde sleutels. De factuur van februari raakt niet bewaard, of de databank valt ervoor weg.
  for (const steken of [false, true]) {
    if (steken) { await planBleefSteken(); assert.equal(await planner(), 3) } else { mislukt('invoices', 'insert', [2, 3]); await plan(); db.fout = null; assert.equal(await planner(), 1) }
    assert.deepEqual([maanden(), samen(), log().at(-1)!.sync_status], [['2027-01', '2027-02', '2027-03'], 1800, 'ok'])
    for (const f of er()) f.status = 'geannuleerd'
  }
})

test('een plan van meer dan 60 facturen komt er helemaal; op het scherm kies je er hoogstens 60 per keer', async () => {
  const post = (naam: string, bedrag: number) => ({ naam, soort: 'terugkerend' as const, frequentie: 'maandelijks' as const, bedrag, perioden: 36, start: '2027-01-01', inbegrepen: [] })
  const { facturen } = maakPlan({ contractTitel: 'Social media', getekendOp: '2026-12-10', posten: [post('Beheer', 500), post('Advertenties', 300)], btwPct: 21, moment: 'laatste' })
  assert.equal(facturen.length, 72)
  await db.from('contract_facturatie_log').insert({ contract_id: CONTRACT, gebeurtenis: 'facturen_plannen', sync_status: 'bezig', details: { samenvatting: '72 facturen', niet_gelukt: facturen } })
  assert.deepEqual([await planner(), er().length, samen(), log().at(-1)!.sync_status], [72, 72, 36 * 800, 'ok'])

  db.tabellen.invoices = []
  const kies = async (n: number) => { const r = await route.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify({ facturen: facturen.slice(0, n) }) }), { params: Promise.resolve({ id: CONTRACT }) }); return [r.status, await r.json() as any] }
  assert.deepEqual([await kies(72), er().length], [[400, { error: 'Kies hoogstens 60 facturen per keer.' }], 0])
  assert.deepEqual([await kies(60), er().length], [[200, { toegevoegd: 60, overgeslagen: 0 }], 60])
})
