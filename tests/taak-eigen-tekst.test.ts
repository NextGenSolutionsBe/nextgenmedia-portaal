/**
 * Taken die de app zelf bijwerkt (facturen, Boekhouding & Fiscaal, akkoorden, voorstellen, werkblokken,
 * verkoopafspraken): wat iemand in de beschrijving typte, blijft staan bij elke automatische wijziging.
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
const { synchroniseer, wijzigTaak, zetAgenda, zetHerhaling } = require('../lib/fiscaal/server') as typeof import('../lib/fiscaal/server')
const { zetVoorstel } = require('../lib/uitvoering/werk-server') as typeof import('../lib/uitvoering/werk-server')
const { syncWerkblokNaarClickup } = require('../lib/personeel/planning-clickup') as typeof import('../lib/personeel/planning-clickup')
const { maakClickupTaak, taakOmschrijving, werkClickupTaakBij } = require('../lib/sales/afspraak-sync') as typeof import('../lib/sales/afspraak-sync')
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

test('regels: een lijn, een los streepje of een emoji van de app komt nooit als eigen tekst terug', () => {
  const slot = 'Vaste regel.', app = (t: string) => `${t}\n\n---\n\n--\n\n\u{1F44D}\n\n${slot}`
  let tekst = `${app('Een')}\n\nEigen regel`
  for (const [van, naar] of [['Een', 'Twee'], ['Twee', 'Drie'], ['Drie', 'Vier']]) tekst = metEigenTekst(app(naar), tekst, slot, app(van))
  assert.equal(tekst, `${app('Vier')}\n\nEigen regel`)
  // Typte iemand zelf een regel zonder letters, dan blijft die wel staan.
  assert.equal(metEigenTekst(app('Twee'), boven(app('Een'), slot, '\u{1F389}'), slot, app('Een')), `${app('Twee')}\n\n\u{1F389}`)
})

test('regels: een tekst zonder vaste laatste regel houdt alles wat niet van de app was', () => {
  const v1 = 'Dinsdag 10:00\n\nIn de app: https://x.test/a_b?c=1', v2 = 'Woensdag 10:00\n\nIn de app: https://x.test/a_b?c=1'
  assert.equal(metEigenTekst(v2, v1, null, v1), v2)
  assert.equal(metEigenTekst(v2, 'Dinsdag 10:00\n\nBel vooraf.\n\nIn de app: [https://x.test/a\\_b?c=1](https://x.test/a_b?c=1)\n\nEn onder', null, v1), `${v2}\n\nBel vooraf.\n\nEn onder`)
  // Een taak van vroeger (zonder bewaarde tekst): wat al in de nieuwe tekst staat, komt niet nog eens.
  assert.equal(metEigenTekst(v1, `${v1}\n\nEigen regel`, null), `${v1}\n\nEigen regel`)
  assert.equal(metEigenTekst(v2, `${v1}\n\nEigen regel`, null), `${v2}\n\nDinsdag 10:00\n\nEigen regel`)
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

/** Net voor de app de taak bijwerkt, bewaart iemand er een notitie en "Nog nodig" bij. */
const tussendoor = (db: Db, t: Rij) => {
  db.voor = (tabel, soort) => {
    if (tabel !== 'ag_items' || soort !== 'update') return
    db.voor = null
    Object.assign(t, { beschrijving: `${t.beschrijving}\n\n${NOTITIE}`, velden: { ...t.velden, nodig: { tekst: 'De login' } }, updated_at: db.tijd() })
  }
}

test('Factuur sturen: wat iemand typt terwijl de app bezig is, wordt nooit overschreven', async () => {
  const db = metFacturen()
  await syncFactuurTaken(db as never)
  const [t] = db.tabellen.ag_items
  const eerst = t.beschrijving
  db.tabellen.invoices[0].status = 'verstuurd'
  tussendoor(db, t)
  assert.equal((await syncFactuurTaken(db as never)).bijgewerkt, 0)
  assert.deepEqual([t.beschrijving, t.velden.nodig], [`${eerst}\n\n${NOTITIE}`, { tekst: 'De login' }])
  // De volgende ronde werkt de taak bij, met de notitie erbij.
  assert.equal((await syncFactuurTaken(db as never)).bijgewerkt, 1)
  assert.equal(t.titel, 'Factuur sturen: Klant B')
  assert.ok(t.beschrijving.endsWith(`${FACTUUR_SLOT}\n\n${NOTITIE}`), t.beschrijving)
  assert.deepEqual(t.velden.nodig, { tekst: 'De login' })
  // Ook als er op die dag niets meer te factureren staat: afvinken met de reden, één keer.
  for (const f of db.tabellen.invoices) f.invoice_date = dag(6)
  db.tabellen.invoices[0].status = 'te_versturen'
  tussendoor(db, t)
  await syncFactuurTaken(db as never)
  assert.equal(t.status, 'open')
  assert.ok(!t.beschrijving.includes('niets meer te factureren'))
  await syncFactuurTaken(db as never)
  assert.equal(t.status, 'klaar')
  assert.equal(t.beschrijving.split(NOTITIE).length, 3)
  assert.equal(t.beschrijving.split('niets meer te factureren').length, 2)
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

/** Wat de app onderaan over aan en uit zette, zonder de datum ervoor. */
const AANUIT = /(Niet meer|Weer) actief in Boekhouding & Fiscaal/
const aanUit = (t: Rij) => (t.beschrijving as string).split('\n').filter((r) => AANUIT.test(r)).map((r) => r.replace(/^.*?: /, ''))
const UIT = 'Niet meer actief in Boekhouding & Fiscaal (instelling aangepast).', AAN = 'Weer actief in Boekhouding & Fiscaal.'

test('Boekhouding & Fiscaal: een reeks stoppen en weer aanzetten, dan leest een lopende deadline niet als niet actief', async () => {
  const db = fiscaal()
  await synchroniseer(db as never)
  // De verste van de reeks: een aangifte waarvan de deadline al voorbij is, blijft ook na het stoppen staan.
  const rij = db.tabellen.fiscale_taken.filter((t) => t.serie === 'btw:bv').sort((a, b) => a.sleutel.localeCompare(b.sleutel)).at(-1)!
  const item = db.tabellen.ag_items.find((t) => t.id === rij.ag_item_id)!
  item.beschrijving += `\n\n${NOTITIE}`
  await zetHerhaling(db as never, 'btw:bv', false)
  assert.deepEqual([rij.actief, item.status, aanUit(item)], [false, 'klaar', [UIT]])
  await zetHerhaling(db as never, 'btw:bv', true)
  assert.deepEqual([rij.actief, item.status, aanUit(item)], [true, 'open', [UIT, AAN]])
  // De uursync laat het zo; nog eens uit en aan geeft weer één regel van elk.
  const na = item.beschrijving
  await synchroniseer(db as never)
  assert.equal(item.beschrijving, na)
  await zetHerhaling(db as never, 'btw:bv', false)
  await zetHerhaling(db as never, 'btw:bv', true)
  assert.deepEqual(aanUit(item), [UIT, AAN, UIT, AAN])
  assert.equal(item.beschrijving.split(NOTITIE).length, 2)
})

test('Boekhouding & Fiscaal: onderaan de taak staat waarom ze dicht ging', async () => {
  for (const [aangepast, reden] of [[[], 'factuur niet meer vervallen'], [['actief'], 'instelling aangepast']] as const) {
    const { rij, item, ronde } = await metOpvolging()
    Object.assign(rij, { actief: false, aangepast })
    assert.equal(await ronde(), 1)
    assert.deepEqual([item.status, aanUit(item)], ['klaar', [`Niet meer actief in Boekhouding & Fiscaal (${reden}).`]])
  }
})

test('Boekhouding & Fiscaal: één taak uit en weer aan, ook als de regel de eerste keer niet bewaard raakt', async () => {
  const { db, rij, item } = await metOpvolging()
  const zet = (actief: boolean) => wijzigTaak(db as never, rij.id, { actief }, 'Bram')
  await zet(false)
  assert.deepEqual([item.status, aanUit(item)], ['klaar', [UIT]])
  let n = 0
  db.fout = (t, s) => (t === 'ag_items' && s === 'select' && ++n === 2 ? 'canceling statement due to statement timeout' : undefined)
  const melding = console.error
  console.error = () => {}
  try { await zet(true) } finally { console.error = melding }
  db.fout = null
  assert.deepEqual([n, item.status, aanUit(item)], [2, 'open', [UIT]])
  await synchroniseer(db as never)
  assert.deepEqual([item.status, aanUit(item)], ['open', [UIT, AAN]])
  // Haalde iemand de regel zelf weg, dan hoeft er ook niets bij.
  await zet(false)
  item.beschrijving = item.beschrijving.split('\n').filter((r: string) => !AANUIT.test(r)).join('\n')
  await zet(true)
  assert.deepEqual([item.status, aanUit(item)], ['open', []])
})

const metContracten = () => {
  const contract = (id: number, titel: string) => ({ id: U(id), title: titel, client_id: KLANT, signed_at: '2026-12-20', status: 'signed', tegengetekend_op: null, enkel_ons: false })
  return wereld({
    contracts: [contract(60, 'Contract een'), contract(61, 'Contract twee')], opdracht_taken: [],
    opdrachten: [60, 61].map((n) => ({ id: U(n + 10), contract_id: U(n), verantwoordelijke: 'Chiara' })),
  })
}

test('akkoorden: wat iemand typt terwijl de app bezig is, wordt nooit overschreven', async () => {
  const db = metContracten()
  await syncAkkoordTaken(db as never, ['tegentekenen'])
  const [t] = db.tabellen.ag_items
  for (const [i, status] of [[0, 'open'], [1, 'klaar']] as const) {
    db.tabellen.contracts[i].tegengetekend_op = '2026-12-26'
    const eerst = t.beschrijving
    tussendoor(db, t)
    const mis = await syncAkkoordTaken(db as never, ['tegentekenen'])
    assert.deepEqual([mis.bijgewerkt, mis.afgevinkt, t.status, t.beschrijving], [0, 0, 'open', `${eerst}\n\n${NOTITIE}`])
    await syncAkkoordTaken(db as never, ['tegentekenen'])
    assert.equal(t.status, status)
    assert.equal(t.beschrijving.split(NOTITIE).length, i + 2)
    assert.deepEqual(t.velden.nodig, { tekst: 'De login' })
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

test('Voorstel maken: een notitie die enkel in het taakvenster staat, overleeft een nieuwe briefing', async () => {
  const slot = `Pipelinekaart: /admin/opdrachten?opdracht=${U(80)}`
  const db = wereld({
    opdrachten: [{ id: U(80), status: 'open', voorstel_door: 'Marco', voorstel_briefing: 'Tweede briefing.', voorstel_deadline: null, voorstel_klaar_op: null, voorstel_taak_id: U(81) }], opdracht_notities: [],
    // Een taak van vroeger: de app paste enkel de tekst aan, de notitie staat in de opmaak.
    ag_items: [{ id: U(81), titel: 'Voorstel maken voor Klant A', status: 'open', verwijderd_op: null, beschrijving: `Tweede briefing.\n\n${slot}`, beschrijving_json: opmaak('Eerste briefing.', slot, 'Klant wil ook een app.') }],
  })
  const [t] = db.tabellen.ag_items
  await zetVoorstel(db as never, U(80), { door: 'Marco', briefing: 'Derde briefing.', deadline: null }, { bedrijf: 'nextgensolutions', klant: 'Klant A', client_id: null, door: 'Bram' })
  assert.ok(t.beschrijving.startsWith(`Derde briefing.\n\n${slot}\n\n`), t.beschrijving)
  assert.ok(t.beschrijving.endsWith('Klant wil ook een app.'), t.beschrijving)
  assert.ok(!t.beschrijving.includes('Tweede briefing.'))
  assert.equal(t.beschrijving_json, null)
})

/** De tekst zoals de editor ze na het typen bewaart: van een webadres maakt hij een link. */
const uitDeEditor = (tekst: string) => {
  const json = { type: 'doc', content: tekst.split('\n').filter(Boolean).map((r) => ({ type: 'paragraph', content: r.split(/(https?:\/\/\S+)/).filter(Boolean).map((t) => ({ type: 'text', text: t, ...(t.startsWith('http') ? { marks: [{ type: 'link', attrs: { href: t } }] } : {}) })) })) }
  return { beschrijving: markdownVanDoc(json as never), beschrijving_json: json as unknown }
}

test('werkblok: verzet en opnieuw bevestigd, dan staat de notitie van de medewerker er nog', async () => {
  const db = wereld({
    personeel_planning: [{ id: U(90), personeel_id: U(91), datum: '2027-01-12', start_tijd: '09:00', eind_tijd: '12:00', taak: 'Montage', briefing: 'Drie reels\n---\nMuziek zelf kiezen', client_id: KLANT }],
    personeel: [{ id: U(91), voornaam: 'Marco', achternaam: 'Castermans', email: null, auth_user_id: U(12) }],
  })
  const blok = db.tabellen.personeel_planning[0]
  assert.equal((await syncWerkblokNaarClickup(db as never, blok.id)).fout, null)
  const [t] = db.tabellen.ag_items
  const eerst = t.beschrijving as string
  Object.assign(t, uitDeEditor(`${eerst}\n\n${NOTITIE}`), { velden: { ...t.velden, nodig: { tekst: 'De login' } } })
  const [getypt, opgemaakt] = [t.beschrijving, t.beschrijving_json]
  // Niets veranderd aan het blok: de beschrijving met haar opmaak blijft zoals ze is.
  await syncWerkblokNaarClickup(db as never, blok.id)
  assert.deepEqual([t.beschrijving, t.beschrijving_json], [getypt, opgemaakt])
  for (const [datum, nl] of [['2027-01-13', '13/01/2027'], ['2027-01-14', '14/01/2027']]) {
    blok.datum = datum
    assert.equal((await syncWerkblokNaarClickup(db as never, blok.id)).fout, null)
    assert.equal(t.beschrijving, `${eerst.replace('12/01/2027', nl)}\n\n${NOTITIE}`)
    assert.deepEqual([t.beschrijving_json, t.velden.nodig, t.start_op.slice(0, 10)], [null, { tekst: 'De login' }, datum])
  }
  // Zette iemand er in de agenda een collega bij, dan blijft die staan als het blok weer verandert.
  const erop = () => db.tabellen.ag_toegewezen.filter((r) => r.item_id === t.id).map((r) => r.persoon_id)
  const [medewerker] = erop()
  assert.ok(medewerker)
  db.tabellen.ag_toegewezen.push({ item_id: t.id, persoon_id: U(77) })
  blok.briefing = 'Vier reels'
  assert.equal((await syncWerkblokNaarClickup(db as never, blok.id)).fout, null)
  assert.deepEqual(erop(), [medewerker, U(77)])
  // Kan de taak even niet gelezen worden, dan zegt het werkblok dat en blijft alles staan.
  const vooraf = structuredClone(t)
  blok.datum = '2027-01-15'
  let n = 0
  db.fout = (tabel, soort) => (tabel === 'ag_items' && soort === 'select' && ++n === 2 ? 'canceling statement due to statement timeout' : undefined)
  assert.equal((await syncWerkblokNaarClickup(db as never, blok.id)).status, 'fout')
  assert.deepEqual(t, vooraf)
})

test('verkoopafspraak: verzet, dan staat wat de closer erbij typte er nog', async () => {
  const db = wereld()
  const lijst = { key: 'nextgenmedia', name: 'NextGenMedia' } as never
  const uur = 3_600_000, start = Date.parse('2027-01-12T09:00:00Z')
  const g = (dagen: number) => ({ apptId: U(95), startMs: start + dagen * 24 * uur, endMs: start + dagen * 24 * uur + uur, bedrijf: 'Klant A', contact: 'Jan', telefoon: '0400 00 00 00', email: ['jan', 'voorbeeld.test'].join('@'), adres: null, meetUrl: 'https://meet.google.com/abc-defg-hij', notities: 'Wil een nieuwe site.', agendaNaam: null, setterEmail: null })
  assert.equal(await maakClickupTaak(lijst, null, g(0)), null)
  const [t] = db.tabellen.ag_items
  assert.equal(t.beschrijving, taakOmschrijving(g(0), 'NextGenMedia'))
  Object.assign(t, uitDeEditor(`${t.beschrijving}\n\nBudget is 5000.`))
  for (const n of [1, 2]) {
    assert.equal(await werkClickupTaakBij(null, lijst, g(n)), null)
    assert.equal(t.beschrijving, `${taakOmschrijving(g(n), 'NextGenMedia')}\n\nBudget is 5000.`)
    assert.equal(t.beschrijving_json, null)
  }
  assert.equal(db.tabellen.ag_items.length, 1)
})
