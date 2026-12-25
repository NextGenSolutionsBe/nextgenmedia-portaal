/**
 * Taken die de app zelf bijwerkt (facturen, Boekhouding & Fiscaal, akkoorden, voorstellen):
 * wat iemand in de beschrijving typte, blijft staan bij elke automatische wijziging.
 * Uitvoeren: npx tsx --test tests/taak-eigen-tekst.test.ts
 */
import { BRAM, CHIARA, KLANT, KLANT2, MARCO, U, dag, opmaak, wereld, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { metEigenTekst, nieuweBeschrijving } from '../lib/agenda/eigen-tekst'
import { markdownVanDoc } from '../lib/agenda/doc-opmaak'
import { SLOT as FACTUUR_SLOT } from '../lib/facturatie/factuur-taken'
import { SLOT as AKKOORD_SLOT } from '../lib/agenda/akkoord-taken'
import { factuurOpvolging, bijwerking, leesInstellingen, nieuweRij, spiegelSlot, type FiscaleTaak } from '../lib/fiscaal/model'
/* eslint-disable @typescript-eslint/no-require-imports */
const { syncFactuurTaken } = require('../lib/facturatie/factuur-taken-server') as typeof import('../lib/facturatie/factuur-taken-server')
const { syncAkkoordTaken } = require('../lib/agenda/akkoord-taken-server') as typeof import('../lib/agenda/akkoord-taken-server')
const { zetAgenda } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')
const { zetVoorstel } = require('../lib/uitvoering/werk-server') as typeof import('../lib/uitvoering/werk-server')
/* eslint-enable @typescript-eslint/no-require-imports */

const NOTITIE = '26 dec: klant B wil eerst een bestelbon.'
/** Tussen de regels van de app getypt, dus boven de vaste laatste regel. */
const boven = (tekst: string, slot: string, regel: string) => tekst.replace(slot, `${regel}\n\n${slot}`)

test('regels: onder en boven de vaste regel blijft staan, de tekst van de app komt nooit dubbel', () => {
  const slot = 'Vaste regel.', v1 = `Lijst:\n- [Een](/a)\n- Twee\n\n${slot}`, v2 = `Lijst:\n- Twee\n\nAl gedaan: Een.\n\n${slot}`
  assert.equal(metEigenTekst(v2, v1, slot, v1), v2)
  assert.equal(metEigenTekst(v2, `${v1}\n\nEigen regel`, slot, v1), `${v2}\n\nEigen regel`)
  // Erboven getypt, ook achter een regel van de app.
  assert.equal(metEigenTekst(v2, `Lijst:\n- [Een](/a)\n- Twee (morgen bellen)\n\nNog iets\n\n${slot}\n\nEn onder`, slot, v1), `${v2}\n\n- Twee (morgen bellen)\n\nNog iets\n\nEn onder`)
  // De editor laat streepjes, sterretjes of links soms anders terugkomen: dat is geen eigen tekst.
  assert.equal(metEigenTekst(v2, `Lijst:\n* [Een](/a "x")\n* **Twee**\n\n${slot}`, slot, v1), v2)
  // De vaste regel weggehaald: niets gaat verloren. Zonder de vorige tekst enkel wat eronder stond.
  assert.equal(metEigenTekst(v2, 'Lijst:\n- Twee\nEigen regel', slot, v1), `${v2}\n\nEigen regel`)
  assert.equal(metEigenTekst(v2, 'Alles zelf geschreven', slot), `${v2}\n\nAlles zelf geschreven`)
  assert.equal(metEigenTekst(v2, `${v1}\n\nEigen regel`, slot), `${v2}\n\nEigen regel`)
  assert.equal(metEigenTekst(v2, null, slot, v1), v2)
  // Dezelfde tekst van de app = de beschrijving niet aanraken.
  assert.deepEqual(nieuweBeschrijving(v1, 'iets anders', slot, v1), {})
  assert.deepEqual(nieuweBeschrijving(v2, v1, slot, v1), { beschrijving: v2, beschrijving_json: null })
})

const factuur = (id: number, klant: string, bedrag: number, omschrijving: string): Rij => ({
  id: U(id), client_id: klant, invoice_date: dag(5), status: 'te_versturen', amount_excl: bedrag, vat_pct: 21, amount_incl: bedrag * 1.21, description: omschrijving, kind: 'client',
})
const metFacturen = () => wereld({
  invoices: [factuur(30, KLANT, 100, 'Dienst 1'), factuur(31, KLANT2, 200, 'Dienst 2')],
  recurring_invoices: [], recurring_invoice_months: [], contracts: [],
})

test('Factuur sturen: een notitie blijft staan als een andere factuur van die dag gefactureerd is', async () => {
  const db = metFacturen()
  await syncFactuurTaken(db as never)
  const [t] = db.tabellen.ag_items
  assert.match(t.titel, /2 facturen sturen/)
  // Eén regel via Dag afsluiten (onderaan), één tussen de tekst van de app getypt in het taakvenster.
  t.beschrijving = `${boven(t.beschrijving, FACTUUR_SLOT, 'Klant A belt nog terug.')}\n\n${NOTITIE}`
  t.beschrijving_json = opmaak('oud')
  db.tabellen.invoices[0].status = 'verstuurd'
  await syncFactuurTaken(db as never)
  assert.equal(t.titel, 'Factuur sturen: Klant B')
  assert.equal(t.status, 'open')
  assert.match(t.beschrijving, /Al gefactureerd: Klant A\./)
  assert.ok(t.beschrijving.endsWith(`${FACTUUR_SLOT}\n\nKlant A belt nog terug.\n\n${NOTITIE}`), t.beschrijving)
  // Het taakvenster toont eerst de opmaak: die moet dan leeg zijn, anders blijft de oude tekst te zien.
  assert.equal(t.beschrijving_json, null)
  // Ook bij de volgende wijziging, en nooit twee keer.
  db.tabellen.invoices[1].amount_excl = 250
  await syncFactuurTaken(db as never)
  assert.match(t.beschrijving, /€\s?250,00/)
  for (const r of ['Klant A belt nog terug.', NOTITIE, FACTUUR_SLOT, 'Al gefactureerd: Klant A.']) assert.equal(t.beschrijving.split(r).length, 2, r)
  // Alles gefactureerd: de app vinkt af, de notitie staat er nog.
  db.tabellen.invoices[1].status = 'verstuurd'
  await syncFactuurTaken(db as never)
  assert.equal(t.status, 'klaar')
  assert.ok(t.beschrijving.includes(NOTITIE))
})

test('Factuur sturen: taken van vroeger (zonder bewaarde tekst) houden wat eronder staat', async () => {
  const db = metFacturen()
  await syncFactuurTaken(db as never)
  const [t] = db.tabellen.ag_items
  delete t.velden.facturen.tekst
  t.beschrijving += `\n\n${NOTITIE}`
  db.tabellen.invoices[0].amount_excl = 150
  await syncFactuurTaken(db as never)
  assert.ok(t.beschrijving.endsWith(`${FACTUUR_SLOT}\n\n${NOTITIE}`), t.beschrijving)
  assert.equal(t.beschrijving.split(FACTUUR_SLOT).length, 2)
})

test('Factuur sturen: bleef de tekst dezelfde, dan blijft de beschrijving met haar opmaak onaangeroerd', async () => {
  const db = metFacturen()
  db.tabellen.invoices[0].description = 'x'.repeat(200)
  await syncFactuurTaken(db as never)
  const [t] = db.tabellen.ag_items
  Object.assign(t, { beschrijving: 'Zelf herschreven', beschrijving_json: opmaak('Zelf herschreven') })
  // Enkel het stuk dat de taak niet toont, verandert.
  db.tabellen.invoices[0].description = `${'x'.repeat(200)} extra`
  await syncFactuurTaken(db as never)
  assert.equal(t.beschrijving, 'Zelf herschreven')
  assert.deepEqual(t.beschrijving_json, opmaak('Zelf herschreven'))
})

const INST = leesInstellingen({})
const fiscaal = () => wereld({
  app_settings: [{ key: 'fiscaal_agenda', value: { space_id: U(40), lijsten: { eenmanszaak: U(41), bv: U(42), beide: U(43) } } }],
  ag_spaces: [{ id: U(40), naam: 'Boekhouding & Fiscaal', verwijderd_op: null }],
  ag_lijsten: [41, 42, 43].map((n) => ({ id: U(n), space_id: U(40), naam: String(n), map_id: null, verwijderd_op: null })),
  fiscale_taken: [],
})
const OPVOLGING = { id: U(50), nummer: '2027-0099', klant: 'Klant A', vervaldag: '2027-01-20', factuurdatum: '2026-12-21', bedrag_incl: 121 }
async function metOpvolging(): Promise<{ db: Db; rij: Rij; item: Rij; ronde: () => Promise<number> }> {
  const db = fiscaal()
  const rij: Rij = { id: U(51), ...nieuweRij(factuurOpvolging(OPVOLGING, '2027-01-20', INST), 'Bram Reinquin'), aangepast: [], ag_item_id: null, agenda_afdruk: null }
  db.tabellen.fiscale_taken.push(rij)
  const ronde = () => zetAgenda(db as never, [{ ...rij } as unknown as FiscaleTaak])
  await ronde()
  return { db, rij, item: db.tabellen.ag_items[0], ronde }
}

test('Boekhouding & Fiscaal: de opvolgdatum schuift vanzelf op, de notitie op de taak blijft', async () => {
  const { rij, item, ronde } = await metOpvolging()
  const slot = spiegelSlot(rij.id)
  assert.ok(item.beschrijving.endsWith(slot))
  // Getypt in het taakvenster: tekst en opmaak.
  const json = opmaak(...boven(item.beschrijving, slot, 'Rekening 4 nakijken.').split('\n').filter(Boolean), 'Gebeld, betaalt volgende week.')
  Object.assign(item, { beschrijving: markdownVanDoc(json as never), beschrijving_json: json })
  const eerst = item.deadline_op
  // De dag erna rekent de uursync het volgende moment uit, zonder dat iemand klikt.
  Object.assign(rij, bijwerking(rij as FiscaleTaak, factuurOpvolging(OPVOLGING, '2027-01-21', INST)))
  await ronde()
  assert.notEqual(item.deadline_op, eerst)
  assert.match(item.beschrijving, /Volgende opvolging: .*27 januari 2027/)
  assert.ok(item.beschrijving.endsWith(`${slot}\n\nRekening 4 nakijken.\n\nGebeld, betaalt volgende week.`), item.beschrijving)
  assert.equal(item.beschrijving.split('Volgende opvolging').length, 2)
  assert.equal(item.beschrijving_json, null)
})

test('Boekhouding & Fiscaal: een andere verantwoordelijke laat de beschrijving met rust', async () => {
  const { db, rij, item, ronde } = await metOpvolging()
  Object.assign(item, { beschrijving: `${item.beschrijving}\n\nGebeld.`, beschrijving_json: opmaak('Gebeld.') })
  const vooraf = { beschrijving: item.beschrijving, beschrijving_json: item.beschrijving_json }
  rij.verantwoordelijke = 'Marco Castermans'
  assert.equal(await ronde(), 1)
  assert.deepEqual(db.tabellen.ag_toegewezen.map((r) => r.persoon_id), [MARCO])
  assert.deepEqual({ beschrijving: item.beschrijving, beschrijving_json: item.beschrijving_json }, vooraf)
})

test('Boekhouding & Fiscaal: kon de taak even niet gelezen of bewaard worden, dan volgt ze de volgende ronde', async () => {
  for (const soort of ['select', 'update'] as const) {
    const { db, rij, item, ronde } = await metOpvolging()
    item.beschrijving += '\n\nGebeld.'
    const vooraf = structuredClone(item)
    Object.assign(rij, bijwerking(rij as FiscaleTaak, factuurOpvolging(OPVOLGING, '2027-01-21', INST)))
    db.fout = (t, s) => (t === 'ag_items' && s === soort ? 'canceling statement due to statement timeout' : undefined)
    const melding = console.error
    console.error = () => {}
    try { assert.equal(await ronde(), 0) } finally { console.error = melding }
    assert.deepEqual(item, vooraf)
    db.fout = null
    assert.equal(await ronde(), 1)
    assert.notEqual(item.deadline_op, vooraf.deadline_op)
    assert.ok(item.beschrijving.endsWith('\n\nGebeld.'))
    assert.equal(await ronde(), 0)
  }
})

test('akkoorden: ook wat boven de vaste regel getypt werd, blijft staan', async () => {
  const contract = (id: number, titel: string) => ({ id: U(id), title: titel, client_id: KLANT, signed_at: '2026-12-20', status: 'signed', tegengetekend_op: null, enkel_ons: false })
  const db = wereld({
    contracts: [contract(60, 'Contract een'), contract(61, 'Contract twee')], opdracht_taken: [],
    opdrachten: [60, 61].map((n) => ({ id: U(n + 10), contract_id: U(n), verantwoordelijke: 'Chiara' })),
  })
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  const [t] = db.tabellen.ag_items
  assert.equal(db.tabellen.ag_toegewezen[0].persoon_id, CHIARA)
  t.beschrijving = `${boven(t.beschrijving, AKKOORD_SLOT, 'Eerst bijlage 2 lezen.')}\n\n${NOTITIE}`
  db.tabellen.contracts[0].tegengetekend_op = '2026-12-26'
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  assert.equal(t.titel, 'Contract tegentekenen: Klant A, Contract twee')
  assert.ok(t.beschrijving.endsWith(`${AKKOORD_SLOT}\n\nEerst bijlage 2 lezen.\n\n${NOTITIE}`), t.beschrijving)
  assert.equal(t.beschrijving.split('Contract twee').length, 2)
})

test('Voorstel maken: enkel een andere dag of persoon laat de beschrijving met rust', async () => {
  const db = wereld({ opdrachten: [{ id: U(80), status: 'open' }], opdracht_notities: [] })
  const zet = (b: Rij) => zetVoorstel(db as never, U(80), b, { bedrijf: 'nextgensolutions', klant: 'Klant A', client_id: null, door: 'Bram' })
  await zet({ door: 'Marco', briefing: 'Chatbot voor de site.', deadline: '2026-12-29' })
  const [t] = db.tabellen.ag_items
  const slot = `Pipelinekaart: /admin/opdrachten?opdracht=${U(80)}`
  assert.equal(t.beschrijving, `Chatbot voor de site.\n\n${slot}`)
  const json = opmaak('Chatbot voor de site.', 'Richtprijs besproken.', slot, 'Nodig (Marco, 26 dec): de login.')
  Object.assign(t, { beschrijving: markdownVanDoc(json as never), beschrijving_json: json })
  const vooraf = t.beschrijving
  await zet({ door: 'Marco', briefing: 'Chatbot voor de site.', deadline: '2026-12-30' })
  await zet({ door: 'Bram', briefing: 'Chatbot voor de site.', deadline: '2026-12-30' })
  assert.equal(db.tabellen.ag_items.length, 1)
  assert.equal(t.beschrijving, vooraf)
  assert.deepEqual(t.beschrijving_json, json)
  assert.match(t.deadline_op, /^2026-12-30/)
  assert.deepEqual(db.tabellen.ag_toegewezen.map((r) => r.persoon_id), [BRAM])
  // Een nieuwe briefing: die staat er, met de eigen tekst eronder, en het taakvenster toont ze ook.
  await zet({ door: 'Bram', briefing: 'Enkel video, geen website.', deadline: '2026-12-30' })
  assert.equal(t.beschrijving, `Enkel video, geen website.\n\n${slot}\n\nRichtprijs besproken.\n\nNodig (Marco, 26 dec): de login.`)
  assert.equal(t.beschrijving_json, null)
})
