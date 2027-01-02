/**
 * Hetzelfde werk staat maar één keer bij Te factureren, in welke volgorde het ook gaat: de facturen van een contract naast het
 * betaalschema van de brandingofferte, en naast de audit en de workflows van een deal van NextGenSolutions. Wat er eerst is
 * blijft, en wie tweede is zegt waarom er niets bij kwam. Echte routes, verzonnen gegevens.
 * Uitvoeren: npx tsx --test tests/contract-naast.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen, type Db } from './hulp-factuurroutes'
import Module from 'node:module'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { legeInhoud } from '../lib/offerte-fiche'
import { brandingInOfferte } from '../lib/offerte-presets'

const KLANT = '22222222-2222-4222-8222-222222222222', KAART = '33333333-3333-4333-8333-333333333333', OFFERTE = '11111111-1111-4111-8111-111111111111', DEAL = '55555555-5555-4555-8555-555555555555', PROJECT = '66666666-6666-4666-8666-666666666666'
const CONTRACT = '44444444-4444-4444-8444-444444444441', TWEEDE = '44444444-4444-4444-8444-444444444442', W1 = '77777777-7777-4777-8777-777777777771', W2 = '77777777-7777-4777-8777-777777777772'
const HAPERT = 'geen verbinding vrij'
let db: Db
delete process.env.ANTHROPIC_API_KEY
console.error = console.warn = () => {}
const wie = { id: 'u', userId: 'u', email: null }
const nep: Record<string, unknown> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireStaff: async () => wie },
  '@/lib/instellingen/laden': { magIk: async () => wie, leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 }, werking: STANDAARD_WERKING }) },
  '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
}
const M = Module as any, laad = M._load
M._load = function (req: string, ...r: unknown[]) { return req in nep ? nep[req] : laad.call(this, req, ...r) }
const { planFacturenUitContract, voegFacturenToe } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')
const { naOfferteAkkoord } = require('../lib/opdrachten-offertes') as typeof import('../lib/opdrachten-offertes')
const { laadTraject } = require('../lib/branding/server') as typeof import('../lib/branding/server')
const { verplaatsDeal } = require('../lib/ngs/server') as typeof import('../lib/ngs/server')
const { workflowActie } = require('../lib/ngs/workflow-levering-server') as typeof import('../lib/ngs/workflow-levering-server')
const { projectDetail } = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')
const { buildOpvolging } = require('../lib/notifications') as typeof import('../lib/notifications')
const route = require('../app/api/admin/contracts/[id]/facturen-plannen/route') as typeof import('../app/api/admin/contracts/[id]/facturen-plannen/route')
const periodes = require('../app/api/admin/contracts/[id]/factuurvoorstellen/route') as typeof import('../app/api/admin/contracts/[id]/factuurvoorstellen/route')

const plan = (id = CONTRACT) => planFacturenUitContract(db as never, id) as Promise<any>
const staan = () => db.tabellen.invoices.filter((f) => f.status !== 'geannuleerd')
const samen = () => staan().reduce((s, f) => s + Number(f.amount_excl), 0)
const metId = (id: string) => ({ params: Promise.resolve({ id }) })
const scherm = async (qs = '', id = CONTRACT) => (await route.GET(new NextRequest(`https://app.test/api${qs}`), metId(id))).json() as Promise<any>
const opTeVolgen = async () => (await buildOpvolging(['contracts'])).find((g) => g.key === 'facturen')?.items.map((i) => i.id) ?? []
/** Een contract met één factuur over heel het bedrag. */
const contract = (id: string, waarde: number, d: Rij = {}): Rij => ({ id, title: 'Overeenkomst', status: 'signed', client_id: KLANT, signed_at: '2026-12-01T10:00:00Z', bedrijf: 'nextgensolutions', ngs_soort: null, ngs_deal_id: null, contract_waarde_excl: waarde, invoice_frequency: 'eenmalig', expected_invoice_count: 1, expected_invoice_amount_excl: waarde, ...d })
const klanten = [{ id: KLANT, company_name: 'Garage', btw_nummer: 'BE0403170701' }]
const reeks = (d: Rij = {}): Rij => ({ id: 'reeks', contract_id: CONTRACT, active: true, deleted_at: null, start_month: '2027-01', end_month: null, invoice_day: 'last', amount_excl: 500, ...d })

// ── Branding ─────────────────────────────────────────────────────────────────

/** Een project met een brandingofferte van € 3.950 die de klant net aanvaardde, en een getekend contract. */
function branding() {
  db = metKolommen(nepDatabank({
    clients: klanten, invoices: [], invoice_lines: [], recurring_invoices: [], opdracht_notities: [], offerte_events: [],
    offertes: [{ id: OFFERTE, client_id: KLANT, opdracht_id: KAART, merk: 'nextgenmedia', status: 'geaccepteerd', bron: 'opgemaakt', titel: 'Branding', geaccepteerd_op: '2026-12-10T09:00:00Z', inhoud: brandingInOfferte(legeInhoud('2026-11-28', '2026-12-28'), 'compleet', STANDAARD_WERKING.presets.branding) }],
    opdrachten: [{ id: KAART, client_id: KLANT, contract_id: CONTRACT, status: 'voorstel_voorgelegd', auto_status: null }],
    contracts: [contract(CONTRACT, 3950, { bedrijf: 'nextgenmedia' })],
  }))
}
const naAkkoord = () => naOfferteAkkoord(db as never, OFFERTE)
const opKaart = () => db.tabellen.opdracht_notities.filter((n) => /betaalschema/.test(n.tekst)).map((n) => [n.opdracht_id, n.tekst])
const AL_IN_CONTRACT = [[KAART, 'Het contract van dit project heeft al facturen, het betaalschema van de offerte is niet klaargezet.']]

test('eerst het contract, dan de brandingofferte: het betaalschema komt er niet naast, en de kaart zegt waarom', async () => {
  branding()
  assert.equal((await plan()).status, 'gepland')
  await naAkkoord()
  assert.deepEqual([staan().length, samen(), opKaart()], [1, 3950, AL_IN_CONTRACT])
  // Het akkoord zelf gaat gewoon door: de kaart staat in Offerte geaccepteerd.
  assert.equal(db.tabellen.opdrachten[0].status, 'interesse')
  // Ook met een maandreeks, of als de factuur van het contract samengevoegd is met een andere.
  branding(); db.tabellen.recurring_invoices.push(reeks())
  await naAkkoord()
  assert.deepEqual([staan().length, opKaart()], [0, AL_IN_CONTRACT])
  branding(); db.tabellen.invoices.push({ id: 'x', contract_id: CONTRACT, status: 'geannuleerd', gebundeld_in: 'y', amount_excl: 3950 })
  await naAkkoord()
  assert.deepEqual([staan().length, opKaart()], [0, AL_IN_CONTRACT])
})

test('heeft het contract nog geen facturen (meer), of is er geen contract, dan komt het betaalschema er zoals altijd', async () => {
  const zonder: [string, () => unknown][] = [
    ['nog niet gepland', () => {}], ['geen contract op de kaart', () => { db.tabellen.opdrachten[0].contract_id = null }],
    ['geannuleerd', async () => { await plan(); staan().forEach((f) => { f.status = 'geannuleerd' }) }],
    ['een verwijderde reeks', () => { db.tabellen.recurring_invoices.push(reeks({ deleted_at: '2026-12-02T10:00:00Z' })) }],
  ]
  for (const [wat, doe] of zonder) {
    branding(); await doe()
    await naAkkoord()
    assert.deepEqual([staan().length, samen(), opKaart()], [3, 3950, []], wat)
  }
})

test('een half klaargezet betaalschema wordt nog altijd aangevuld, ook als het contract intussen getekend is', async () => {
  branding()
  let keer = 0
  db.fout = (t, s) => (t === 'invoices' && s === 'insert' && [2, 3].includes(++keer) ? HAPERT : undefined)
  await naAkkoord(); db.fout = null
  assert.deepEqual([staan().length, (await plan()).status], [2, 'al_gepland'])
  // Ook als het team die facturen intussen aan het contract hing: ze komen uit de offerte, niet uit het contract.
  staan().forEach((f) => { f.contract_id = CONTRACT })
  await naAkkoord()
  assert.deepEqual([staan().length, samen()], [3, 3950])
})

test('is niet te lezen wat er op het contract staat, dan komt er niets bij en zegt de kaart dat je moet nakijken', async () => {
  for (const [tabel, vanaf] of [['opdrachten', 1], ['recurring_invoices', 1]] as const) {
    branding(); await plan()
    let keer = 0
    db.fout = (t, s) => (t === tabel && s === 'select' && ++keer === vanaf ? HAPERT : undefined)
    await naAkkoord(); db.fout = null
    assert.deepEqual([staan().length, opKaart().length, db.tabellen.opdrachten[0].status], [1, 1, 'interesse'], tabel)
    assert.match(String(opKaart()[0][1]), /Kijk in Facturen/)
  }
})

test('wordt het akkoord nog eens verwerkt, dan zegt de kaart het nog altijd één keer', async () => {
  branding(); await plan()
  for (let i = 0; i < 3; i++) await naAkkoord()
  assert.deepEqual([staan().length, opKaart()], [1, AL_IN_CONTRACT])
  // Is niet te lezen of het er al staat, dan liever nog een keer dan nooit.
  branding(); await plan()
  db.fout = (t, s) => (t === 'opdracht_notities' && s === 'select' ? HAPERT : undefined)
  await naAkkoord(); db.fout = null
  assert.deepEqual(opKaart(), AL_IN_CONTRACT)
})

test('eerst het contract: het traject wacht niet op een voorschotfactuur die niet komt, want het voorschot zit in die van het contract', async () => {
  const stand = async () => { const t = (await laadTraject(db as never, OFFERTE))!; const { label, klaar, op, uitleg } = t.stappen[1]; return [label, klaar, op, uitleg, t.start, t.verwacht] }
  const ingevuld = (dag: string) => { db.tabellen.formulier_inzendingen = [{ client_id: KLANT, created_at: `${dag}T10:00:00Z`, formulieren: { titel: 'Intake huisstijl & logo', doel: null } }] }
  const VIA = ['Voorschot', true, null, 'Het voorschot zit in de facturen van het contract.'], GEWOON = ['Voorschot betaald', false, null]
  for (const wat of ['facturen', 'een maandreeks']) {
    branding(); if (wat === 'facturen') await plan(); else db.tabellen.recurring_invoices.push(reeks())
    await naAkkoord()
    assert.deepEqual(await stand(), [...VIA, null, null], `${wat}: de vragenlijst is nog niet terug`)
    // De start is de laatste van het akkoord (10 december) en de vragenlijst, de oplevering acht weken later.
    ingevuld('2026-12-18'); assert.deepEqual(await stand(), [...VIA, '2026-12-18', '2027-02-12'], wat)
    ingevuld('2026-12-05'); assert.deepEqual(await stand(), [...VIA, '2026-12-10', '2027-02-04'], wat)
  }
  // Heeft het contract geen facturen (meer), of staat het betaalschema er, dan wacht het traject op het voorschot zoals altijd.
  branding(); await plan(); staan().forEach((f) => { f.status = 'geannuleerd' }); ingevuld('2026-12-18')
  assert.deepEqual(await stand(), [...GEWOON, 'De voorschotfactuur staat nog niet bij Te factureren.', null, null])
  await naAkkoord()
  assert.deepEqual(await stand(), [...GEWOON, 'Klik op Voorschot ontvangen zodra de factuur verstuurd is en het geld er is.', null, null])
  // Niet te lezen wat er op het contract staat: dan een fout, geen verkeerde stand.
  for (const tabel of ['opdrachten', 'recurring_invoices']) {
    branding(); await plan()
    db.fout = (t, s) => (t === tabel && s === 'select' ? HAPERT : undefined)
    await assert.rejects(stand(), { message: HAPERT }, tabel)
    db.fout = null
  }
})

// ── NextGenSolutions ─────────────────────────────────────────────────────────

/** Een deal vlak voor de audit (€ 1.040 voor twee processen), met een project met twee workflows van € 3.000. */
function solutions(contracten: Rij[], anders: Record<string, Rij[]> = {}) {
  const wf = (id: string, naam: string, volgorde: number): Rij => ({ id, deal_id: DEAL, project_id: PROJECT, naam, oplossing: null, prijs: 3000, volgorde, fase: 'bouw', interface_of_logboek: true, opname_link: 'https://voorbeeld.test/opname', video_link: 'https://voorbeeld.test/video', video_gestuurd_op: '2026-12-20T10:00:00Z' })
  db = metKolommen(nepDatabank({
    clients: klanten, invoices: [], invoice_lines: [], recurring_invoices: [], opdrachten: [], contracts: contracten,
    ngs_deals: [{ id: DEAL, bedrijf: 'Voorbeeld', client_id: KLANT, fase: 'opvolgen', created_at: '2026-12-01T10:00:00Z', beslist_alleen: true }],
    ngs_projecten: [{ id: PROJECT, deal_id: DEAL, client_id: KLANT, fase: 'in_bouw' }],
    ngs_workflows: [wf(W1, 'Offertes opmaken', 1), wf(W2, 'Planning', 2)], ...anders,
  }))
}
const deal = () => db.tabellen.ngs_deals[0]
/** Naar Audit, met het getekende voorstel uit de app of buiten de app getekend. */
const naarAudit = (contractId: string | null = null) => verplaatsDeal(db as never, DEAL, { naar: 'audit', processen: 2, audit_contract_id: contractId, audit_buiten_app: !contractId, auditdag_op: '2027-01-11', presentatie_op: '2027-01-13' }, 'Test')
const terug = () => verplaatsDeal(db as never, DEAL, { naar: 'opvolgen' }, 'Test')
const wfNaar = (id: string, naar: string) => workflowActie(db as never, { actie: 'wf.fase', workflow: id, naar }, 'Test') as Promise<any>
const fase = (id: string) => db.tabellen.ngs_workflows.find((w) => w.id === id)!.fase
const titels = () => staan().map((f) => [f.description, Number(f.amount_excl)])
const GEEN_AUDIT = /^Er kwam geen auditfactuur bij: het contract van deze deal heeft al facturen\./, GEEN_WORKFLOW = /^Er kwam geen factuur voor deze workflow bij: het contract van deze deal heeft al facturen\./
const VAN_DEAL = { ngs_deal_id: DEAL }

test('het getekende voorstel plande zijn factuur al: de deal gaat naar Audit, zonder tweede factuur en met de reden', async () => {
  // Hoe het contract bij de deal hoort: op het contract zelf, gekozen als getekend voorstel, of via de kaart van de deal.
  const kaart = { opdrachten: [{ id: KAART, client_id: KLANT, contract_id: CONTRACT, ngs_deal_id: DEAL }] }
  for (const [wat, d, anders, gekozen] of [['op het contract', VAN_DEAL, {}, null], ['gekozen', {}, {}, CONTRACT], ['via de kaart', {}, kaart, null]] as const) for (const ngs_soort of ['audit', null]) {
    solutions([contract(CONTRACT, 1040, { ...d, ngs_soort })], anders)
    assert.equal((await plan()).status, 'gepland')
    const r = await naarAudit(gekozen)
    assert.deepEqual([r.deal.fase, titels()], ['audit', [['Overeenkomst', 1040]]], `${wat}, ${ngs_soort}`)
    assert.match(r.waarschuwing ?? '', GEEN_AUDIT)
    assert.ok(r.waarschuwing!.length < 200)
  }
  // Ook als het contract een maandreeks heeft in plaats van facturen.
  solutions([contract(CONTRACT, 1040, VAN_DEAL)], { recurring_invoices: [reeks()] })
  assert.match((await naarAudit()).waarschuwing ?? '', GEEN_AUDIT)
  assert.deepEqual(titels(), [])
})

test('een contract zonder facturen, of dat voor de implementatie: de auditfactuur komt er zoals altijd', async () => {
  const zonder: [string, Rij, () => unknown][] = [
    ['nog niet gepland', { ngs_soort: 'audit' }, () => {}], ['geannuleerd', { ngs_soort: 'audit' }, async () => { await plan(); staan().forEach((f) => { f.status = 'geannuleerd' }) }],
    ['implementatie', { ngs_soort: 'implementatie' }, () => plan()], ['van een andere deal', { ngs_deal_id: PROJECT }, () => plan()],
  ]
  for (const [wat, d, doe] of zonder) {
    solutions([contract(CONTRACT, 1040, { ...VAN_DEAL, ...d })]); await doe()
    const voor = titels()
    assert.equal((await naarAudit()).waarschuwing, null, wat)
    assert.deepEqual(titels(), [...voor, ['Audit Voorbeeld', 1040]], wat)
  }
})

test('haalde het team de factuur van het contract weg, dan komt de auditfactuur er bij een volgende keer naar Audit wel', async () => {
  solutions([contract(CONTRACT, 1040, { ...VAN_DEAL, ngs_soort: 'audit' })]); await plan()
  for (const ronde of [1, 2]) { assert.match((await naarAudit()).waarschuwing ?? '', GEEN_AUDIT, `ronde ${ronde}`); await terug() }
  staan()[0].status = 'geannuleerd'
  assert.equal((await naarAudit()).waarschuwing, null)
  assert.deepEqual(titels(), [['Audit Voorbeeld', 1040]])
})

test('het contract van de implementatie plande heel zijn bedrag: opgeleverde workflows zetten er niets naast', async () => {
  for (const ngs_soort of ['implementatie', null]) {
    solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort })])
    assert.equal((await plan()).status, 'gepland')
    for (const w of [W1, W2]) {
      const r = await wfNaar(w, 'oplevering')
      assert.deepEqual([r.ok, r.factuur, fase(w)], [true, undefined, 'oplevering'])
      assert.match(r.waarschuwing, GEEN_WORKFLOW)
      assert.ok(r.waarschuwing.length < 200)
    }
    assert.deepEqual(titels(), [['Overeenkomst', 6000]], String(ngs_soort))
    assert.equal((await wfNaar(W1, 'nazorg')).ok, true)
    assert.equal(staan().length, 1)
  }
})

test('hing het team de factuur van de audit of een workflow aan het contract, dan komt die van de volgende workflow er zoals altijd', async () => {
  for (const ngs_soort of ['implementatie', null]) {
    solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort })]); await naarAudit()
    for (const w of [W1, W2]) {
      staan().forEach((f) => { f.contract_id = CONTRACT })
      assert.equal((await wfNaar(w, 'oplevering')).waarschuwing, undefined, String(ngs_soort))
    }
    assert.deepEqual(titels(), [['Audit Voorbeeld', 1040], ['Offertes opmaken', 1960], ['Planning', 3000]])
  }
})

test('een deal met twee contracten: dat van de audit houdt de workflows niet tegen, en de eerste workflow verrekent de audit', async () => {
  solutions([contract(CONTRACT, 1040, { ...VAN_DEAL, ngs_soort: 'audit' }), contract(TWEEDE, 6000, { ...VAN_DEAL, ngs_soort: 'implementatie' })])
  await plan(CONTRACT)
  assert.match((await naarAudit(CONTRACT)).waarschuwing ?? '', GEEN_AUDIT)
  assert.deepEqual([(await wfNaar(W1, 'oplevering')).waarschuwing, (await wfNaar(W2, 'oplevering')).waarschuwing], [undefined, undefined])
  assert.deepEqual([titels(), samen()], [[['Overeenkomst', 1040], ['Offertes opmaken', 1960], ['Planning', 3000]], 6000])
  // Staat de audit niet meer op het contract, dan is er niets te verrekenen; meer dan de prijs van de audit ook nooit.
  for (const [bedrag, status, verwacht] of [[1040, 'geannuleerd', 3000], [1500, 'te_versturen', 1960]] as const) {
    solutions([contract(CONTRACT, bedrag, { ...VAN_DEAL, ngs_soort: 'audit' })]); await plan(); await naarAudit(CONTRACT)
    db.tabellen.invoices[0].status = status
    await wfNaar(W1, 'oplevering')
    assert.equal(titels().at(-1)![1], verwacht, status)
  }
})

test('eerst de auditfactuur, dan een contract voor de audit: dat plant niets meer en zegt wat er al staat', async () => {
  for (const [ngs_soort, via] of [['audit', 'deal'], [null, 'deal'], ['audit', 'kaart'], ['audit', 'gekozen']] as const) {
    // Gekozen: het getekende voorstel van deze deal, dat eerder al bij een andere deal hoorde.
    solutions([contract(CONTRACT, 1040, { ngs_deal_id: via === 'deal' ? DEAL : via === 'gekozen' ? PROJECT : null, ngs_soort })], via === 'kaart' ? { opdrachten: [{ id: KAART, client_id: KLANT, contract_id: CONTRACT, ngs_deal_id: DEAL }] } : {})
    assert.equal((await naarAudit(via === 'gekozen' ? CONTRACT : null)).waarschuwing, null)
    assert.deepEqual([await plan(), titels()], [{ status: 'al_gepland', aantal: 1 }, [['Audit Voorbeeld', 1040]]])
    assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [1, []], 'niets vraagt nog om facturen')
    const v = await scherm('?voorstel=1')
    assert.ok(v.facturen.length > 0 && v.facturen.every((f: any) => f.bestaat), 'niets staat vanzelf aangevinkt')
    assert.match(v.opmerkingen[0], /deze deal al 1 factuur klaar \(Audit Voorbeeld\)/)
    assert.deepEqual(Object.keys(((await (await periodes.GET(new NextRequest('https://app.test/api'), metId(CONTRACT))).json()) as any).bestaand), ['eenmalig'])
  }
  // Een contract voor enkel de audit, waarvan het bedrag nog niet ingevuld is: meer dan de audit zit er niet in.
  solutions([contract(CONTRACT, 1040, { ...VAN_DEAL, ngs_soort: 'audit', contract_waarde_excl: null })]); await naarAudit()
  assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [1, []])
})

test('de auditfactuur houdt het contract voor de implementatie niet tegen', async () => {
  solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort: 'implementatie' })]); await naarAudit()
  assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [0, [CONTRACT]])
  assert.ok((await scherm('?voorstel=1')).facturen.every((f: any) => !f.bestaat), 'Slim invullen stelt ze gewoon voor')
  assert.equal((await plan()).status, 'gepland')
  assert.deepEqual(titels(), [['Audit Voorbeeld', 1040], ['Overeenkomst', 6000]])
})

test('eerst workflows opgeleverd, dan het contract: nooit vanzelf erbovenop, en wat ontbreekt blijft een vraag', async () => {
  solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort: 'implementatie' })]); await naarAudit()
  assert.equal((await wfNaar(W1, 'oplevering')).factuur.verrekend, 1040)
  assert.deepEqual(await plan(), { status: 'al_gepland', aantal: 1 })
  assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [0, [CONTRACT]], 'de tweede workflow staat er nog niet')
  assert.ok((await scherm('?voorstel=1')).facturen.every((f: any) => f.bestaat))
  // De tweede workflow maakt het contract vol: wat van de audit verrekend werd, is al gefactureerd.
  await wfNaar(W2, 'oplevering')
  assert.deepEqual([samen(), (await scherm()).facturen, await opTeVolgen()], [6000, 2, []])
  assert.deepEqual([(await plan()).status, samen()], ['al_gepland', 6000])
  // Ook als het team de twee workflows op één factuur zette: die krijgt dan beide bedragen, ook van het deel uit het contract.
  const [eerste, tweede] = [W1, W2].map((w) => db.tabellen.invoices.find((f) => f.voorstel_sleutel === `ngs-workflow:${w}`)!)
  Object.assign(eerste, { status: 'geannuleerd', gebundeld_in: tweede.id }); for (const k of ['amount_excl', 'contract_bedrag_excl']) tweede[k] += eerste[k]
  assert.deepEqual([samen(), (await scherm()).facturen, await opTeVolgen()], [6000, 2, []])
})

test('zegt het contract de prijs na aftrek van de audit, of gaat het over de audit en de workflows samen, dan is het ook in orde', async () => {
  // € 6.000 voor de workflows, waar de eerste de audit van € 1.040 van aftrekt: samen € 6.000 op drie facturen.
  for (const [ngs_soort, waarde, n] of [['implementatie', 6000, 2], ['implementatie', 4960, 2], [null, 6000, 3], [null, 7040, 3]] as const) {
    solutions([contract(CONTRACT, waarde, { ...VAN_DEAL, ngs_soort })])
    await naarAudit(); await wfNaar(W1, 'oplevering')
    assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [0, [CONTRACT]], `${ngs_soort} ${waarde}: de tweede workflow komt nog`)
    await wfNaar(W2, 'oplevering')
    assert.deepEqual([samen(), (await scherm()).facturen, await opTeVolgen()], [6000, n, []], `${ngs_soort} ${waarde}`)
  }
})

/** Naar Audit, en de twee workflows opgeleverd. */
const allesGeleverd = async () => { const m = [(await naarAudit()).waarschuwing]; for (const w of [W1, W2]) m.push((await wfNaar(w, 'oplevering')).waarschuwing ?? null); return m }
const VAN_WERK = [['Audit Voorbeeld', 1040], ['Offertes opmaken', 1960], ['Planning', 3000]]

test('een opleiding of een contract van NextGenMedia staat los van de audit en de workflows: elk zet zijn eigen facturen klaar', async () => {
  const kaart = { opdrachten: [{ id: KAART, client_id: KLANT, contract_id: CONTRACT, ngs_deal_id: DEAL }] }
  const los: [string, Rij, Record<string, Rij[]>][] = [
    ['opleiding', { ...VAN_DEAL, ngs_soort: 'anders' }, {}], ['opleiding, op de kaart van de deal', { ngs_soort: 'anders' }, kaart],
    ['NextGenMedia, op de kaart van de deal', { bedrijf: 'nextgenmedia' }, kaart],
  ]
  for (const [wat, d, anders] of los) {
    solutions([contract(CONTRACT, 1500, d)], anders)
    assert.deepEqual(await allesGeleverd(), [null, null, null])
    assert.deepEqual([(await scherm()).facturen, await opTeVolgen()], [0, [CONTRACT]], wat)
    assert.ok((await scherm('?voorstel=1')).facturen.every((f: any) => !f.bestaat), wat)
    assert.equal((await plan()).status, 'gepland', wat)
    assert.deepEqual(titels(), [...VAN_WERK, ['Overeenkomst', 1500]], wat)
    // En omgekeerd: eerst het contract, dan de audit en de workflows.
    solutions([contract(CONTRACT, 1500, d)], anders); await plan()
    assert.deepEqual(await allesGeleverd(), [null, null, null], wat)
    assert.deepEqual(titels(), [['Overeenkomst', 1500], ...VAN_WERK], wat)
  }
  // Gaat de auditfactuur niet door, dan verrekent een workflow de audit niet met de facturen van de opleiding.
  solutions([contract(CONTRACT, 1500, los[0][1])]); await plan(); await naarAudit()
  staan().at(-1)!.status = 'geannuleerd'
  await wfNaar(W1, 'oplevering')
  assert.deepEqual(titels(), [['Overeenkomst', 1500], ['Offertes opmaken', 3000]])
})

test('een eigen contract voor meer werk op dezelfde deal: nooit vanzelf erbovenop, maar de app vraagt om de facturen', async () => {
  for (const [ngs_soort, waarde, meer, al] of [['implementatie', 6000, 1500, /al 2 facturen klaar \(Offertes opmaken, Planning\)/], ['audit', 1040, 590, /al 1 factuur klaar \(Audit Voorbeeld\)/]] as const) {
    solutions([contract(CONTRACT, waarde, { ...VAN_DEAL, ngs_soort }), contract(TWEEDE, meer, { ...VAN_DEAL, ngs_soort })]); await allesGeleverd()
    for (const id of [CONTRACT, TWEEDE]) assert.equal((await plan(id)).status, 'al_gepland')
    const stand = async () => [(await scherm()).facturen > 0, (await scherm('', TWEEDE)).facturen > 0, await opTeVolgen()]
    assert.deepEqual([samen(), ...await stand()], [6000, true, false, [TWEEDE]], ngs_soort)
    const v = await scherm('?voorstel=1', TWEEDE)
    assert.match(v.opmerkingen[0], al)
    await voegFacturenToe(db as never, TWEEDE, v.facturen)
    assert.deepEqual([samen(), ...await stand()], [6000 + meer, true, true, []], ngs_soort)
    // Kilometers en andere extra kosten op een factuur van de deal maken het werk zelf niet meer waard: het eerste contract blijft in orde.
    staan().forEach((f) => { f.amount_excl += 68.8 })
    assert.deepEqual(await stand(), [true, true, []], ngs_soort)
  }
  // Bij een brandingofferte verandert er niets: haar betaalschema dekt ook een contract dat minder waard is.
  branding(); db.tabellen.contracts[0].contract_waarde_excl = 3000; await naAkkoord()
  assert.deepEqual([samen(), (await scherm()).facturen, await opTeVolgen()], [3950, 3, []])
})

test('een contract dat je vanuit het leveringsproject opmaakt, hangt aan de deal; is die weg of van een andere klant, dan kan het zoals altijd zonder', async () => {
  const mag = async () => (await projectDetail(db as never, PROJECT)).deal?.koppelbaar
  solutions([])
  assert.equal(await mag(), true)
  deal().client_id = null; assert.equal(await mag(), true, 'een deal zonder klant krijgt die van het contract')
  deal().client_id = KAART; assert.equal(await mag(), false, 'andere klant')
  Object.assign(deal(), { client_id: KLANT, verwijderd_op: '2026-12-20T10:00:00Z' }); assert.equal(await mag(), false, 'verwijderd')
  db.tabellen.ngs_projecten[0].deal_id = null; assert.equal(await mag(), undefined, 'geen deal')
  const venster = readFileSync('app/admin/nextgensolutions/levering/project-venster.tsx', 'utf8')
  assert.ok(venster.includes("/admin/contracts/templates?client=${p.client_id}${d.deal?.koppelbaar ? `&deal=${d.deal.id}` : ''}"))
})

test('kiest iemand zelf een factuur uit het contract, dan kan dat nog altijd', async () => {
  solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort: 'implementatie' })]); await wfNaar(W1, 'oplevering')
  const { facturen: [f] } = await scherm('?voorstel=1')
  assert.deepEqual(await voegFacturenToe(db as never, CONTRACT, [{ ...f, titel: 'Rest', bedrag: 3000 }]), { toegevoegd: 1, overgeslagen: 0 })
  assert.match((await wfNaar(W2, 'oplevering')).waarschuwing, GEEN_WORKFLOW)
  assert.equal(samen(), 6000)
})

test('is niet te lezen wat er op het contract of bij de deal staat, dan komt er niets naast; de deal en de workflow gaan wel verder', async () => {
  for (const tabel of ['contracts', 'opdrachten', 'recurring_invoices']) {
    solutions([contract(CONTRACT, 7040, VAN_DEAL)]); await plan()
    const hapert = () => { db.fout = (t, s) => (t === tabel && s === 'select' ? HAPERT : undefined) }
    hapert()
    const audit = await naarAudit()
    assert.deepEqual([audit.deal.fase, titels().length], ['audit', 1], tabel)
    assert.match(audit.waarschuwing ?? '', /auditfactuur kon niet klaargezet worden/)
    const r = await wfNaar(W1, 'oplevering')
    assert.deepEqual([fase(W1), titels().length], ['oplevering', 1], tabel)
    assert.match(r.waarschuwing, /factuur kon niet klaargezet worden/)
    db.fout = null
  }
  for (const tabel of ['contracts', 'opdrachten', 'ngs_deals', 'ngs_workflows', 'invoices']) {
    solutions([contract(CONTRACT, 6000, { ...VAN_DEAL, ngs_soort: 'implementatie' })]); await wfNaar(W1, 'oplevering')
    let keer = 0
    // Van het contract en de facturen zelf lukt de eerste lezing: het is die van de deal die hapert.
    db.fout = (t, s) => (t === tabel && s === 'select' && ++keer > (t === 'contracts' || t === 'invoices' ? 1 : 0) ? HAPERT : undefined)
    await assert.rejects(plan(), { message: HAPERT }, tabel)
    db.fout = null
    assert.equal(staan().length, 1, tabel)
  }
})
