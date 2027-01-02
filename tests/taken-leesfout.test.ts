/**
 * De app vinkt taken in de agenda zelf af als er niets meer te doen is. Kon ze iets even niet
 * lezen, dan is dat geen "alles getekend" of "niets te factureren": alles blijft zoals het is.
 * Uitvoeren: npx tsx --test tests/taken-leesfout.test.ts
 */
import { BRAM, CHIARA, KLANT, MARCO, U, dag, wereld, wieOp, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { FOUNDER_EMAILS } from '../lib/founders'
import { stopBijLeesfout } from '../lib/leesfout'
import { vestingRegelsTekst } from '../lib/regels-akkoord'
import { extraTekst, regelsTekst, terugkerendTekst, uitgaveTekst } from '../lib/vennoot-uitgaven'
import { factuurOpvolging, leesInstellingen, nieuweRij, type FiscaleTaak } from '../lib/fiscaal/model'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
// Wie een aankoop goedkeurt, leest ook de instellingen van Werking.
const M = Module as any
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  const m = vorige.call(this, req, parent, isMain)
  const lees = async () => ({ ...(await m.leesInstellingen()), werking: STANDAARD_WERKING })
  return /instellingen\/laden(\.ts)?$/.test(req) ? { ...m, leesInstellingen: lees, leesInstellingenStrikt: lees } : m
}
const { syncAkkoordTaken } = require('../lib/agenda/akkoord-taken-server') as typeof import('../lib/agenda/akkoord-taken-server')
const { syncFactuurTaken } = require('../lib/facturatie/factuur-taken-server') as typeof import('../lib/facturatie/factuur-taken-server')
const { laadVestingData } = require('../lib/vesting-data-server') as typeof import('../lib/vesting-data-server')
const { laadVestingRegels } = require('../lib/vesting-regels-server') as typeof import('../lib/vesting-regels-server')
const { laadVennotenData } = require('../lib/vennoot-uitgaven-server') as typeof import('../lib/vennoot-uitgaven-server')
const { teTekenenOverzicht } = require('../lib/te-tekenen-server') as typeof import('../lib/te-tekenen-server')
const { aankoopRegels } = require('../lib/aankopen/goedkeuring-server') as typeof import('../lib/aankopen/goedkeuring-server')
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { zetAgenda } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

// Traag onder drukte, of de API die haar tabellen even niet kent: geen van beide is "er is niets".
const FOUTEN = ['canceling statement due to statement timeout', 'Could not query the database for the schema cache. Retrying.']
const OP = '2026-12-20T10:00:00+00:00'

/** Van elke soort wacht er iets op Marco; Bram en Chiara tekenden of keurden alles goed. */
async function volleWereld(): Promise<Db> {
  const uitgave = { id: U(100), vennoot: 'bram', datum: '2026-12-10', omschrijving: 'Fiets', doel: null, bedrag: 250, bewijs_pad: null, bewijs_naam: null }
  const extra = { id: U(101), vennoten: ['bram'], maand: '2026-12', bedrag: 200, reden: 'Afgesproken op kantoor', soort: 'eenmalig', bewijs_pad: null, bewijs_naam: null }
  const terug = { id: U(102), vennoot: 'bram', omschrijving: 'Lease', doel: null, bedrag: 100, frequentie: 'maand', start_datum: '2026-12-01', eind_datum: null, bewijs_pad: null, bewijs_naam: null }
  const regelsV = { id: U(103), versie: 1, regels: ['Een bon bij elke uitgave'], maandbudget: 250, start_maand: '2026-11' }
  const regelsVesting = { id: U(104), versie: 1, regels: ['Alle drie tekenen'] }
  const zij = (['bram', 'chiara'] as const)
  const akkoord = (basis: number, kolom: string, id: string, inhoud_tekst: string): Rij[] => zij.map((vennoot, i) => ({ id: U(basis + i), [kolom]: id, vennoot, naam: vennoot, akkoord_op: OP, getekend_op: OP, inhoud_tekst }))
  const db = wereld({
    vennoot_uitgaven: [uitgave], vennoot_uitgave_akkoorden: akkoord(110, 'uitgave_id', uitgave.id, uitgaveTekst(uitgave as never)),
    vennoot_budget_extra: [extra], vennoot_budget_extra_akkoorden: akkoord(112, 'extra_id', extra.id, extraTekst(extra as never)),
    vennoot_terugkerend: [terug], vennoot_terugkerend_akkoorden: akkoord(114, 'terugkerend_id', terug.id, terugkerendTekst(terug as never)),
    vennoot_regels: [regelsV], vennoot_regels_handtekeningen: akkoord(116, 'regels_id', regelsV.id, regelsTekst(regelsV)),
    vesting_regels: [regelsVesting], vesting_regels_handtekeningen: akkoord(118, 'regels_id', regelsVesting.id, vestingRegelsTekst(regelsVesting)),
    contracts: [
      { id: U(120), title: 'Getekend door de klant', client_id: KLANT, signed_at: OP, status: 'signed', tegengetekend_op: null, enkel_ons: false },
      { id: U(121), title: 'Enkel wij tekenen', client_id: KLANT, signed_at: null, status: 'draft', tegengetekend_op: null, enkel_ons: true, pdf_path: 'x.pdf', signed_pdf_path: null },
    ],
    opdrachten: [120, 121].map((n) => ({ id: U(n + 10), contract_id: U(n), verantwoordelijke: 'Marco' })), opdracht_taken: [],
    algemene_contracten: [{ id: U(140), titel: 'Huur', tegenpartij: 'Verhuurder', ons_nodig: true, ondertekenaar: null, ons_tekenaars: ['Marco'], ons_handtekeningen: [], ons_getekend_op: null, ons_getekend_door: null, ons_zone: null, gearchiveerd_op: null }],
    vesting_instellingen: [{ id: 1 }],
    vesting_contracten: [{ id: U(150), nr: 'C-001', klant: 'Klant A', contract_id: U(120), ondertekend_op: '2026-12-20', handmatige_totaalwaarde: 5000, facturatiemodel: 'eenmalig', appointment_door_marco: true, closed_door_marco: true }],
    vesting_kosten: [{ id: U(151), vesting_contract_id: U(150), soort: 'hosting', omschrijving: null, bedrag: 100 }],
    vesting_registraties: [{ id: U(152), soort: 'inkomst', datum: '2026-12-01', omschrijving: 'Overschrijving', bedrag: 1000, verantwoording: 'WAM' }],
    vesting_wam: [{ id: U(153), nr: 'CW-1', klant: 'Klant A', contractwaarde: 900, netto_ontvangen: 0, status: 'actief' }],
    vesting_wam_termijnen: [{ id: U(154), wam_id: U(153), volgnr: 1, periode: '2026-12', factuurdatum: '2026-12-01', bedrag_excl: 300, status: 'betaald' }],
    vesting_revenue: [], vesting_contract_termijnen: [], vesting_certificaten: [], vesting_handtekeningen: [], invoices: [], invoice_costs: [],
    purchases: [], purchase_approvals: [], personeel_afwezigheid: [], personeel: [],
  })
  const d = await laadVestingData(db as never)
  for (const [onderwerp, kaarten] of [['contract', d.akkoordContract], ['wam', d.akkoordWam], ['inkomst', d.akkoordRegistratie]] as const) {
    for (const [id, a] of kaarten) for (const vennoot of zij) db.tabellen.vesting_handtekeningen.push({ id: U(160 + db.tabellen.vesting_handtekeningen.length), onderwerp, onderwerp_id: id, vennoot, naam: vennoot, getekend_op: OP, inhoud_tekst: a.tekst })
  }
  return db
}
const foto = (db: Db) => structuredClone({ taken: db.tabellen.ag_items, wie: db.tabellen.ag_toegewezen })
const stil = async <T>(doe: () => Promise<T>): Promise<T> => { const w = console.warn; console.warn = () => {}; try { return await doe() } finally { console.warn = w } }

test('akkoorden: welke lezing er ook mislukt, geen taak wordt afgevinkt, verplaatst of bijgemaakt', async () => {
  const eerst = await volleWereld()
  assert.deepEqual((await syncAkkoordTaken(eerst as never)).mislukt, [])
  assert.deepEqual(eerst.tabellen.ag_items.map((t) => [t.bron_ref.split(':')[1], wieOp(eerst, t.id).join()]).sort(), ['bibliotheek', 'regels', 'tegentekenen', 'uitgaven', 'vesting'].map((s) => [s, 'Marco']))
  // Nog eens zonder fout verandert er niets.
  const na = foto(eerst)
  await syncAkkoordTaken(eerst as never)
  assert.deepEqual(foto(eerst), na)

  const per: Record<string, string[]> = {
    app_settings: ['uitgaven', 'aankopen', 'tegentekenen', 'bibliotheek', 'vesting', 'regels', 'verlof'],
    vennoot_uitgaven: ['uitgaven', 'regels'], vennoot_uitgave_akkoorden: ['uitgaven', 'regels'], vennoot_budget_extra: ['uitgaven', 'regels'], vennoot_budget_extra_akkoorden: ['uitgaven', 'regels'],
    vennoot_terugkerend: ['uitgaven', 'regels'], vennoot_terugkerend_akkoorden: ['uitgaven', 'regels'], vennoot_regels: ['uitgaven', 'regels'], vennoot_regels_handtekeningen: ['uitgaven', 'regels'],
    vesting_regels: ['regels'], vesting_regels_handtekeningen: ['regels'], algemene_contracten: ['bibliotheek'],
    contracts: ['tegentekenen', 'vesting'], clients: ['tegentekenen'], opdrachten: ['tegentekenen'], opdracht_taken: ['tegentekenen'],
    vesting_instellingen: ['vesting'], vesting_contracten: ['vesting'], vesting_kosten: ['vesting'], vesting_registraties: ['vesting'], vesting_wam: ['vesting'], vesting_wam_termijnen: ['vesting'], vesting_handtekeningen: ['vesting'],
  }
  for (const [tabel, soorten] of Object.entries(per)) for (const tekst of FOUTEN) {
    const db = await volleWereld()
    await syncAkkoordTaken(db as never)
    const vooraf = foto(db)
    db.fout = (t, s) => (t === tabel && s === 'select' ? tekst : undefined)
    const { mislukt } = await stil(() => syncAkkoordTaken(db as never))
    assert.deepEqual(foto(db), vooraf, `${tabel}: ${tekst}`)
    for (const s of soorten) assert.ok((mislukt as string[]).includes(s), `${tabel} (${tekst}): ${s} hoort bij mislukt`)
  }
})

test('akkoorden: enkel de contracten waar alleen wij tekenen niet gelezen, of niemand uit het team', async () => {
  const db = await volleWereld()
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  const vooraf = foto(db)
  let n = 0
  db.fout = (t, s) => (t === 'contracts' && s === 'select' && ++n === 2 ? FOUTEN[0] : undefined)
  assert.deepEqual((await stil(() => syncAkkoordTaken(db as never, ['tegentekenen']))).mislukt, ['tegentekenen'])
  assert.equal(n, 2)
  assert.deepEqual(foto(db), vooraf)
  db.fout = (t, s) => (['ag_personen', 'user_roles', 'staff_members'].includes(t) && s === 'select' ? FOUTEN[0] : undefined)
  assert.deepEqual((await stil(() => syncAkkoordTaken(db as never, ['tegentekenen']))).mislukt, ['tegentekenen'])
  assert.deepEqual(foto(db), vooraf)
  // Daarna gewoon verder: Marco tekent één contract tegen, het andere blijft in zijn taak staan.
  db.fout = null
  db.tabellen.contracts[0].tegengetekend_op = OP
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  const [t] = db.tabellen.ag_items
  assert.equal(t.status, 'open')
  assert.match(t.beschrijving, /Al gedaan: Klant A, Getekend door de klant\./)
  db.tabellen.contracts[1].tegengetekend_op = OP
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  assert.equal(t.status, 'klaar')
})

test('akkoorden: kan de schakelaar niet gelezen worden, dan gebeurt er deze ronde niets (ze kan uit staan)', async () => {
  const db = await volleWereld()
  db.tabellen.app_settings.push({ key: 'akkoord_taken', value: { aan: false } })
  let n = 0
  db.fout = (t, s) => (t === 'app_settings' && s === 'select' && ++n === 1 ? FOUTEN[0] : undefined)
  assert.deepEqual((await syncAkkoordTaken(db as never, ['bibliotheek'])).mislukt, ['bibliotheek'])
  assert.deepEqual([n, db.tabellen.ag_items], [1, []])
  db.fout = null
  assert.deepEqual([(await syncAkkoordTaken(db as never, ['bibliotheek'])).mislukt, db.tabellen.ag_items], [[], []])
  db.tabellen.app_settings.pop()
  assert.equal((await syncAkkoordTaken(db as never, ['bibliotheek'])).gemaakt, 1)
})

test('een tabel die nog niet bestaat (vóór een migratie) telt als leeg, een andere fout nooit', async () => {
  assert.doesNotThrow(() => stopBijLeesfout({ error: null }, {}, { error: { message: 'relation "public.x" does not exist' } }, { error: { message: "Could not find the table 'public.x' in the schema cache" } }, { error: { message: "Could not find the 'y' column of 'x' in the schema cache" } }))
  for (const message of FOUTEN) assert.throws(() => stopBijLeesfout({ error: null }, { error: { message } }), { message })
  const db = await volleWereld()
  db.fout = (t) => (t === 'vennoot_terugkerend' || t === 'vesting_wam' ? `relation "public.${t}" does not exist` : undefined)
  const r = await stil(() => syncAkkoordTaken(db as never, ['uitgaven', 'vesting']))
  assert.deepEqual([r.mislukt, r.gemaakt], [[], 2])
})

test('schermen: wie tekende, welk certificaat er is en wat een bedrag of aandeel bepaalt, moet gelezen zijn; het Command Center mist enkel dat ene', async () => {
  const db = await volleWereld()
  const met = async <T>(tabel: string, doe: () => Promise<T>) => { db.fout = (t, s) => (t === tabel && s === 'select' ? FOUTEN[0] : undefined); try { return await stil(doe) } finally { db.fout = null } }
  assert.equal((await laadVennotenData(db as never, null)).uitgaven.length, 1)
  assert.equal((await laadVestingRegels(db as never, null)).versie?.versie, 1)
  assert.equal((await laadVestingData(db as never)).akkoordContract.size, 1)
  // Anders staat er dat nog niemand tekende, of dat het certificaat er nog niet is.
  await assert.rejects(met('vennoot_regels_handtekeningen', () => laadVennotenData(db as never, null)))
  await assert.rejects(met('vesting_regels_handtekeningen', () => laadVestingRegels(db as never, null)))
  for (const tabel of ['vesting_certificaten', 'vesting_kosten', 'vesting_contracten', 'vesting_wam_termijnen']) await assert.rejects(met(tabel, () => laadVestingData(db as never)), tabel)
  await assert.rejects(met('vennoot_regels', () => laadVennotenData(db as never, null)))
  // Command Center: enkel de contracten om tegen te tekenen ontbreken even, de rest staat er.
  const alles = (await teTekenenOverzicht(db as never)).map((t) => t.soort)
  assert.ok(alles.includes('tegentekenen'))
  assert.deepEqual((await met('opdrachten', () => teTekenenOverzicht(db as never))).map((t) => t.soort), alles.filter((s) => s !== 'tegentekenen'))
  // En het scherm krijgt te horen dat er iets ontbreekt, zodat er nooit "Niets te tekenen" staat.
  const nietGelezen: string[] = []
  await met('opdrachten', () => teTekenenOverzicht(db as never, nietGelezen))
  assert.deepEqual(nietGelezen, ['tegentekenen'])
  nietGelezen.length = 0; await teTekenenOverzicht(db as never, nietGelezen)
  assert.deepEqual(nietGelezen, [])
})

test('facturen: niemand uit het team of geen facturen gelezen, dan blijven de taken van nu staan', async () => {
  const db = wereld({
    invoices: [30, 31].map((n) => ({ id: U(n), client_id: KLANT, invoice_date: dag(n - 25), status: 'te_versturen', amount_excl: 100, vat_pct: 21, amount_incl: 121, description: 'Dienst', kind: 'client' })),
    recurring_invoices: [], recurring_invoice_months: [], contracts: [],
  })
  await syncFactuurTaken(db as never)
  assert.deepEqual(db.tabellen.ag_items.map((t) => [t.status, wieOp(db, t.id).join()]), [['open', 'Bram'], ['open', 'Bram']])
  const vooraf = foto(db)
  const nul = { gemaakt: 0, bijgewerkt: 0, afgevinkt: 0, heropend: 0 }
  db.fout = (t, s) => (['ag_personen', 'user_roles', 'staff_members'].includes(t) && s === 'select' ? FOUTEN[0] : undefined)
  assert.deepEqual(await syncFactuurTaken(db as never), nul)
  assert.deepEqual(foto(db), vooraf)
  db.fout = (t, s) => (t === 'invoices' && s === 'select' ? FOUTEN[0] : undefined)
  await assert.rejects(syncFactuurTaken(db as never), { message: FOUTEN[0] })
  assert.deepEqual(foto(db), vooraf)
  db.fout = null
  assert.deepEqual(await syncFactuurTaken(db as never), nul)
  assert.deepEqual([BRAM, MARCO, CHIARA].map((p) => db.tabellen.ag_toegewezen.filter((r) => r.persoon_id === p).length), [2, 0, 0])
})

test('facturen: lukt de taak van één dag niet, dan komen de andere dagen er wel, en de volgende ronde maakt ze volledig', async () => {
  const db = wereld({
    invoices: [30, 31].map((n) => ({ id: U(n), client_id: KLANT, invoice_date: dag(n - 25), status: 'te_versturen', amount_excl: 100, vat_pct: 21, amount_incl: 121, description: 'Dienst', kind: 'client' })),
    recurring_invoices: [], recurring_invoice_months: [], contracts: [],
  })
  const staan = () => db.tabellen.ag_items.filter((t) => !t.verwijderd_op).map((t) => `${t.bron_ref.split(':')[1]} ${wieOp(db, t.id).join()}`).sort()
  // De eerste taak krijgt haar persoon niet, ook niet bij de tweede poging.
  let keer = 0
  db.fout = (t, s) => (t === 'ag_toegewezen' && s === 'insert' && keer++ < 2 ? FOUTEN[0] : undefined)
  assert.equal((await stil(() => syncFactuurTaken(db as never))).gemaakt, 1)
  assert.deepEqual(staan(), [`${dag(6)} Bram`])
  assert.equal((await syncFactuurTaken(db as never)).gemaakt, 1)
  assert.deepEqual(staan(), [`${dag(5)} Bram`, `${dag(6)} Bram`])
})

test('aankopen: kon de app even niet lezen wie goedkeurt, dan krijgt niemand een taak die hem niet gevraagd is', async () => {
  // Marco keurt goed voor deze medewerker. Lukt een lezing niet, dan vraagt het scherm het aan de zaakvoerders.
  const MEDEWERKER = U(14), van = (naam: string) => [naam, 'voorbeeld.test'].join('@')
  const nieuw = () => {
    const db = wereld({
      purchases: [{ id: U(180), title: 'Laptop', amount_excl: 900, vat_pct: 21, status: 'pending', deleted_at: null, requester_user_id: MEDEWERKER, requester_email: van('medewerker'), version: 1 }], purchase_approvals: [],
      personeel: [{ id: U(181), auth_user_id: MEDEWERKER, een_op_een_door: U(12), verlof_goedkeurder: null }],
    })
    db.tabellen.ag_personen.forEach((p) => { p.email = p.id === MARCO ? van('marco') : FOUNDER_EMAILS[p.id === BRAM ? 0 : 1] })
    const auth = { antwoord: (): unknown => ({ data: { user: { email: van('marco') } }, error: null }) }
    return { db, auth, admin: Object.assign(db, { auth: { admin: { getUserById: async () => auth.antwoord() } } }) as never }
  }
  const sync = (w: ReturnType<typeof nieuw>) => stil(() => syncAkkoordTaken(w.admin, ['aankopen']))
  const wie = (db: Db) => db.tabellen.ag_items.map((t) => wieOp(db, t.id).join()).sort()
  const goed = nieuw()
  assert.deepEqual((await sync(goed)).mislukt, [])
  assert.deepEqual(wie(goed.db), ['Marco'])

  const storing = { data: { user: null }, error: { message: 'fetch failed', status: 0 } }
  const breek: [string, (w: ReturnType<typeof nieuw>) => void][] = [
    ...['user_roles', 'personeel'].map((tabel): (typeof breek)[number] => [tabel, (w) => { w.db.fout = (t, s) => (t === tabel && s === 'select' ? FOUTEN[0] : undefined) }]),
    ['account', (w) => { w.auth.antwoord = () => storing }],
    ['account niet bereikbaar', (w) => { w.auth.antwoord = () => { throw new Error('fetch failed') } }],
  ]
  for (const [wat, stuk] of breek) {
    for (const w of [nieuw(), goed]) {
      const vooraf = foto(w.db), heel = w.auth.antwoord
      stuk(w)
      assert.deepEqual((await sync(w)).mislukt, ['aankopen'], wat)
      assert.deepEqual(foto(w.db), vooraf, wat)
      // Het scherm van Aankopen werkt gewoon verder.
      assert.ok((await aankoopRegels(w.admin, { userId: MEDEWERKER, email: null })).goedkeurders.length, wat)
      Object.assign(w.db, { fout: null }); w.auth.antwoord = heel
    }
  }
  // Een account dat niet meer bestaat is een antwoord, geen storing: dan de zaakvoerders, zoals in Aankopen.
  const weg = nieuw()
  weg.auth.antwoord = () => ({ data: { user: null }, error: { message: 'User not found', status: 404 } })
  assert.deepEqual((await sync(weg)).mislukt, [])
  assert.deepEqual(wie(weg.db), ['Bram', 'Chiara'])
})

test('facturen: kan de stand van een contract niet gelezen worden, dan komt er geen taak voor wat nog niet getekend is', async () => {
  const db = wereld({
    invoices: [{ id: U(30), client_id: KLANT, contract_id: U(190), invoice_date: dag(5), status: 'te_versturen', amount_excl: 100, vat_pct: 21, amount_incl: 121, description: 'Dienst', kind: 'client' }],
    recurring_invoices: [], recurring_invoice_months: [], contracts: [{ id: U(190), title: 'Nog niet getekend', status: 'sent' }],
  })
  const nul = { gemaakt: 0, bijgewerkt: 0, afgevinkt: 0, heropend: 0 }
  assert.deepEqual(await syncFactuurTaken(db as never), nul)
  db.fout = (t, s) => (t === 'contracts' && s === 'select' ? FOUTEN[0] : undefined)
  await assert.rejects(syncFactuurTaken(db as never), { message: FOUTEN[0] })
  assert.deepEqual(db.tabellen.ag_items, [])
  // Het scherm van Facturen zegt dan ook dat het niet lukte: zonder de contracten leek deze factuur gewoon te factureren.
  const scherm = () => laadMomenten(db as never, dag(0), dag(30), dag(0))
  await assert.rejects(scherm(), { message: FOUTEN[0] })
  db.fout = null
  assert.deepEqual((await scherm()).momenten.map((m) => [m.invoice_id, m.contract_titel, m.status]), [[U(30), 'Nog niet getekend', 'wacht_op_contract']])
  // Getekend: dan komt de taak er wel.
  db.tabellen.contracts[0].status = 'signed'
  assert.deepEqual(await syncFactuurTaken(db as never), { ...nul, gemaakt: 1 })
})

test('Boekhouding & Fiscaal: niemand uit het team gelezen, dan komt er geen taak zonder iemand en verliest er geen haar persoon', async () => {
  const db = wereld({
    app_settings: [{ key: 'fiscaal_agenda', value: { space_id: U(40), lijsten: { eenmanszaak: U(41), bv: U(42), beide: U(43) } } }],
    ag_spaces: [{ id: U(40), naam: 'Boekhouding & Fiscaal', verwijderd_op: null }],
    ag_lijsten: [41, 42, 43].map((n) => ({ id: U(n), space_id: U(40), naam: String(n), map_id: null, verwijderd_op: null })),
    fiscale_taken: [],
  })
  const opvolging = (n: number): Rij => ({
    id: U(n + 1), aangepast: [], ag_item_id: null, agenda_afdruk: null,
    ...nieuweRij(factuurOpvolging({ id: U(n), nummer: `2027-0${n}`, klant: 'Klant A', vervaldag: '2027-01-20', factuurdatum: '2026-12-21', bedrag_incl: 121 }, '2027-01-20', leesInstellingen({})), 'Bram Reinquin'),
  })
  const ronde = () => zetAgenda(db as never, db.tabellen.fiscale_taken.map((t) => ({ ...t })) as unknown as FiscaleTaak[])
  db.tabellen.fiscale_taken.push(opvolging(200))
  await ronde()
  assert.deepEqual(db.tabellen.ag_items.map((t) => wieOp(db, t.id)), [['Bram']])
  // Een andere verantwoordelijke en een nieuwe taak, net als de personen twee keer na elkaar niet te lezen zijn.
  db.tabellen.fiscale_taken[0].verantwoordelijke = 'Marco Castermans'
  db.tabellen.fiscale_taken.push(opvolging(210))
  const vooraf = structuredClone(db.tabellen)
  db.fout = (t, s) => (t === 'ag_personen' && s === 'select' ? FOUTEN[0] : undefined)
  await assert.rejects(ronde(), { message: 'De personen konden niet gelezen worden.' })
  assert.deepEqual(db.tabellen, vooraf)
  // De volgende ronde zet het recht.
  db.fout = null
  assert.equal(await ronde(), 2)
  assert.deepEqual(db.tabellen.ag_items.map((t) => wieOp(db, t.id)), [['Marco'], ['Bram']])
})
