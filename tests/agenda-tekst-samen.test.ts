// De tekst van een taak of document terwijl een collega (of de app zelf) er ook in schrijft: nooit stil overschreven,
// en wat jij typte blijft staan. Uitvoeren: npx tsx --test tests/agenda-tekst-samen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { BRAM, CHIARA, MARCO, U, opmaak, wereld, wieOp, type Rij } from './hulp-taken'
import { nep, open, meldingen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import * as React from 'react'

const h = React.createElement
const IK = { bram: { userId: U(11), naam: 'Bram R', email: null, isAdmin: true, rol: 'admin' }, chiara: { userId: U(13), naam: 'Chiara W', email: null, isAdmin: true, rol: 'admin' } }
let wie: any = IK.bram
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), magIk: async () => wie, leesPersoon: async () => wie }
  return vorige.call(this, req, parent, isMain)
}
const par = (t: string) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })
const lees = (d: any): string => (d?.content ?? []).map((p: any) => (p.content ?? []).map((x: any) => x.text ?? '').join('')).join(' / ')
/** De editor zoals TipTap: `json` telt enkel bij het openen, daarna is de tekst die van de editor zelf. */
function Editor(p: any) {
  const doc = React.useRef<any>(null)
  doc.current ??= structuredClone(p.json ?? { type: 'doc', content: p.markdown ? [par(p.markdown)] : [] })
  return h('textarea', { 'aria-label': 'Tekst', title: lees(doc.current), value: '', onChange: (e: any) => { doc.current = { type: 'doc', content: [...doc.current.content, par(e.target.value)] }; p.onWijzig(doc.current, lees(doc.current), { isFocused: true }) } }, lees(doc.current))
}
const leeg = () => null
Object.assign(nep, {
  'next/dynamic': { __esModule: true, default: () => Editor },
  sonner: { toast: { success: (t: string) => meldingen.push(t), warning: (t: string) => meldingen.push(t), error: (t: string, o?: any) => meldingen.push(`fout: ${t}${o?.action ? ` [${o.action.label}]` : ''}`) } },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg },
  '@/app/admin/bellijsten/verstuurde-mails': { VerstuurdeMails: leeg },
  '@/components/admin/deadline-verschuiven': { DeadlineVerschuiven: leeg },
  './pipeline-keuze': { PipelineVeld: leeg },
  './bijlagen': { laadTaakBestandOp: leeg, voegTaakLinkToe: leeg, LinkInvoer: leeg, uitPlaksel: leeg },
})
const venster = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, { window: { ...venster, matchMedia: () => ({ matches: false, ...venster }) }, document: { ...venster, body: { style: {} } } })
const { NextRequest } = require('next/server') as typeof import('next/server')
const { GET, POST } = require('../app/api/admin/agenda/route') as typeof import('../app/api/admin/agenda/route')
const { ItemVenster } = require('../app/admin/agenda/item-venster') as typeof import('../app/admin/agenda/item-venster')
const { DocWeergave } = require('../app/admin/agenda/doc') as typeof import('../app/admin/agenda/doc')
let stuk: ((b: any) => boolean) | null = null, valtWeg: ((b: any) => boolean) | null = null
let geenNet = false, onderweg: Promise<void> | null = null, lezing: Promise<void> | null = null
globalThis.fetch = (async (url: string, init?: any) => {
  const b = init?.body ? JSON.parse(init.body) : null, traag = b ? onderweg : lezing
  if (geenNet) throw new TypeError('Failed to fetch')
  if (b && stuk?.(b)) return Response.json({ error: 'Er ging iets mis.' }, { status: 500 })
  const r = await (b ? POST(new NextRequest(`http://x${url}`, { method: 'POST', body: init.body })) : GET(new NextRequest(`http://x${url}`)))
  if (b && valtWeg?.(b)) throw new TypeError('Failed to fetch') // bewaard, maar het antwoord raakte niet terug
  await traag
  return r
}) as any
const doe = (naam: keyof typeof IK, body: Rij) => { wie = IK[naam]; return fetch('/api/admin/agenda', { method: 'POST', body: JSON.stringify(body) } as any) }

const DOC = U(80)
let db: ReturnType<typeof wereld>
const boom: any = { ik: BRAM, isAdmin: true, personen: [{ id: BRAM, naam: 'Bram R', user_id: U(11) }, { id: CHIARA, naam: 'Chiara W', user_id: U(13) }], zaakvoerders: [BRAM, CHIARA], labels: [], klanten: [], klantKleuren: {}, klantBedrijf: {}, spaces: [], mappen: [], lijsten: [], docs: [], leden: {}, rechten: { toevoegen: true, aanpassen: true, verwijderen: true }, pipeline: {} }
let teller = 0
beforeEach(() => {
  meldingen.length = 0; stuk = null; valtWeg = null; geenNet = false; onderweg = null; lezing = null; wie = IK.bram; teller++
  db = wereld({
    ag_items: [{ id: U(700 + teller), titel: 'Folder klant', soort: 'taak', status: 'open', eigenaar_id: BRAM, lijst_id: null, prive: false, labels: [], verwijderd_op: null, start_op: null, eind_op: null, heel_dag: false, deadline_op: null, urgent: false, client_id: null, parent_id: null, kleur: null, locatie: null, meet_url: null, herhaling: null, velden: {}, bron_ref: null, created_at: '2026-12-20T10:00:00Z', updated_at: '2026-12-20T10:00:00.000Z', beschrijving: 'Folder maken.', beschrijving_json: opmaak('Folder maken.') }],
    ag_toegewezen: [BRAM, CHIARA].map((persoon_id) => ({ item_id: U(700 + teller), persoon_id })),
    ag_docs: [{ id: DOC, titel: 'Verslag', inhoud: '', inhoud_json: null, space_id: null, map_id: null, lijst_id: null, item_id: null, prive: false, eigenaar_id: BRAM, kijkers: [], bijgewerkt_door: 'Bram R', verwijderd_op: null, updated_at: '2026-12-20T10:00:00.000Z', created_at: '2026-12-20T10:00:00Z' }],
    ag_spaces: [], ag_mappen: [], ag_leden: [], ag_delen: [], ag_bijlagen: [], opdracht_taken: [], ngs_deal_taken: [], team_taken: [], fiscale_taken: [], ag_reistijden: [],
  } as Record<string, Rij[]>)
})
const ID = () => db.tabellen.ag_items[0].id as string
const tekst = () => db.tabellen.ag_items[0].beschrijving as string
const openTaak = async (naam: keyof typeof IK, meer: Rij = {}) => { wie = IK[naam]; return open(h(ItemVenster, { id: ID(), boom, onSluit() {}, onDoc() {}, onGewijzigd() {}, onVerwijderd() {}, onOpen() {}, ...meer } as any)) }
const typ = async (naam: keyof typeof IK, s: Awaited<ReturnType<typeof openTaak>>, t: string) => { wie = IK[naam]; await s.typ('Tekst', t); await new Promise((r) => setTimeout(r, 1000)); await s.rust() }
const BANNER = /Iemand anders paste deze tekst intussen aan/
/** Wat je nu doet, wordt bewaard maar het antwoord blijft onderweg tot je de teruggegeven functie oproept. */
const vertraag = () => { let door = () => {}; onderweg = new Promise((r) => { door = r }); return async (s: { rust: () => Promise<void> }) => { door(); await s.rust() } }
/** Wat nu gelezen wordt, krijgt het antwoord van dit moment, maar pas als je de teruggegeven functie oproept. */
const vertraagLezing = () => { let door = () => {}; lezing = new Promise((r) => { door = r }); return async (s: { rust: () => Promise<void> }) => { door(); await s.rust() } }
/** Een versie is een tijdstip in milliseconden: twee bewaringen niet in dezelfde. */
const pauze = () => new Promise((r) => setTimeout(r, 5))

test('twee vensters op dezelfde taak: de tekst van de eerste blijft, de tweede hoort het en houdt wat hij typte', async () => {
  const bram = await openTaak('bram'), chiara = await openTaak('chiara')
  await typ('chiara', chiara, 'X')
  assert.equal(tekst(), 'Folder maken.\n\nX')
  await typ('bram', bram, 'Y')
  assert.equal(tekst(), 'Folder maken.\n\nX')
  assert.match(bram.tekst(), BANNER); assert.match(bram.tekst(), /Folder maken\. \/ Y/)
  // Laatste versie laden: de tekst van Chiara staat er, en verder typen bewaart weer gewoon.
  await bram.klik('Laatste versie laden')
  assert.doesNotMatch(bram.tekst(), BANNER); assert.match(bram.tekst(), /Folder maken\. \/ X/)
  await typ('bram', bram, 'Z')
  assert.equal(tekst(), 'Folder maken.\n\nX\n\nZ')
})

test('een andere datum of status is geen conflict, en je eigen vorige bewaring ook niet', async () => {
  const bram = await openTaak('bram')
  assert.equal((await doe('chiara', { actie: 'item.wijzig', id: ID(), urgent: true })).status, 200)
  await typ('bram', bram, 'A')
  assert.equal(tekst(), 'Folder maken.\n\nA')
  // Bewaard, maar het antwoord viel weg: verder typen bewaart gewoon.
  valtWeg = (b) => !!b.beschrijving_json
  await typ('bram', bram, 'B')
  valtWeg = null
  await typ('bram', bram, 'C')
  assert.equal(tekst(), 'Folder maken.\n\nA\n\nB\n\nC')
  assert.doesNotMatch(bram.tekst(), BANNER)
})

test('"Nog nodig" van een collega: typte je nog niets, dan toont je open venster de nieuwe tekst zodra het herlaadt', async () => {
  const bram = await openTaak('bram')
  assert.equal((await doe('chiara', { actie: 'item.nodig', id: ID(), tekst: 'login van de website' })).status, 200)
  wie = IK.bram
  await bram.klik('Dringend') // 409: de taak wordt opnieuw geladen
  assert.match(bram.tekst(), /login van de website/)
  await typ('bram', bram, 'Z')
  assert.match(tekst(), /login van de website[\s\S]*Z$/)
})

test('een document: na een mislukte en dan een gelukte bewaring staat er weer Bewaard', async () => {
  const s = await open(h(DocWeergave, { id: DOC, boom, onVerwijderd() {}, onVernieuw() {} } as any))
  const stand = () => ['Bewaren…', 'Niet bewaard', 'Bewaard'].filter((t) => s.tekst().includes(t)).join()
  stuk = () => true
  await s.typErachter('Titel', ' 1')
  assert.equal(stand(), 'Niet bewaard')
  stuk = null
  await s.typErachter('Titel', '') // opnieuw uit het veld
  assert.deepEqual([stand(), db.tabellen.ag_docs[0].titel], ['Bewaard', 'Verslag 1'])
})

test('eigen wijzigingen vlak na elkaar worden allemaal bewaard, ook als de vorige nog onderweg is', async () => {
  const s = await openTaak('bram'), door = vertraag()
  await s.typ('Titel', 'Folder voor januari')
  onderweg = null
  await s.klik('Dringend')
  await s.klik('Complete')
  await door(s)
  const { titel, urgent, status } = db.tabellen.ag_items[0]
  assert.deepEqual([titel, urgent, status, meldingen], ['Folder voor januari', true, 'klaar', []])
  assert.ok(s.knoppen().includes('Terug open'))
})

test('mislukt één van je wijzigingen, dan gaat enkel die terug', async () => {
  const s = await openTaak('bram'), dringend = () => s.velden().find((v) => v.tekst === 'Dringend')!.props['aria-pressed']
  const door = vertraag()
  await s.klik('Dringend')
  onderweg = null
  stuk = (b) => b.urgent === false
  await s.klik('Dringend')
  await s.klik('Complete')
  await door(s)
  assert.deepEqual([db.tabellen.ag_items[0].urgent, db.tabellen.ag_items[0].status, meldingen], [true, 'klaar', ['fout: Er ging iets mis.']])
  assert.deepEqual([dringend(), s.knoppen().includes('Terug open')], [true, true])
})

test('tik je mensen aan terwijl de taak nog laadt, dan blijven ze staan, hoe vaak je tijdens het laden ook tikt', async () => {
  const personen = ([[BRAM, 'Bram R'], [MARCO, 'Marco C'], [CHIARA, 'Chiara W']] as const).map(([id, naam]) => ({ id, naam, actief: true }))
  db.tabellen.ag_toegewezen.splice(1) // enkel Bram staat erop
  let door = vertraagLezing()
  // Zoals de kalender opent: wat ze al weet staat er meteen, de rest wordt nog gelezen.
  const s = await openTaak('bram', { boom: { ...boom, personen }, voorlopig: { ...db.tabellen.ag_items[0], bron: 'ag', toegewezen: [BRAM] } })
  const mensen = () => s.velden().filter((v) => v.props.role === 'checkbox' && v.props['aria-checked']).map((v) => v.tekst)
  /** Tikken, en dan pas komt het antwoord binnen dat van voor deze tik is. */
  const tik = async (naam: string) => {
    await s.klik(naam)
    await pauze()
    const volgende = vertraagLezing()
    await door(s)
    door = volgende
  }
  await s.klik('Iemand anders')
  await tik('Marco C')
  await tik('Chiara W')
  assert.deepEqual([mensen(), meldingen], [['Bram R (ik)', 'Chiara W', 'Marco C'], []])
  for (let n = 0; n < 11; n++) await tik('Dringend')
  lezing = null
  await door(s)
  assert.deepEqual([mensen(), wieOp(db, ID()).length, meldingen], [['Bram R (ik)', 'Chiara W', 'Marco C'], 3, []])
  assert.deepEqual([s.velden().find((v) => v.tekst === 'Dringend')!.props['aria-pressed'], db.tabellen.ag_items[0].urgent], [true, true])
})

test('klik je nog iets aan terwijl "Laatste versie laden" leest, dan blijft ook dat staan', async () => {
  const bram = await openTaak('bram')
  await typ('chiara', await openTaak('chiara'), 'X')
  await typ('bram', bram, 'Y')
  await bram.klik('Dringend') // 409: de taak wordt opnieuw geladen
  assert.equal(meldingen.splice(0).length, 1)
  const door = vertraagLezing()
  await bram.klik('Laatste versie laden')
  lezing = null
  await pauze()
  await bram.klik('Dringend')
  await door(bram)
  assert.match(bram.tekst(), /Folder maken\. \/ X/)
  assert.equal(bram.velden().find((v) => v.tekst === 'Dringend')!.props['aria-pressed'], true)
  await pauze()
  await bram.klik('Complete')
  const { urgent, status } = db.tabellen.ag_items[0]
  assert.deepEqual([urgent, status, meldingen], [true, 'klaar', []])
})

test('zonder verbinding blijft een getypte titel, plaats of link staan, en nog eens uit het veld gaan bewaart hem', async () => {
  db.tabellen.ag_items[0].soort = 'meeting' // dan staat het veld met de link er ook
  const s = await openTaak('bram'), velden = { Titel: 'Folder voor januari', 'Adres, voor de reistijd': 'Dorpsstraat 1, Hasselt', 'https://…': 'https://voorbeeld.test/x' }
  geenNet = true
  for (const [veld, t] of Object.entries(velden)) {
    await s.typ(veld, t)
    assert.equal(s.waarde(veld), t)
  }
  assert.deepEqual([db.tabellen.ag_items[0].titel, meldingen], ['Folder klant', Array(3).fill('fout: Geen verbinding met de server. Probeer het opnieuw.')])
  geenNet = false
  for (const veld of Object.keys(velden)) await s.typErachter(veld, '')
  const { titel, locatie, meet_url } = db.tabellen.ag_items[0]
  assert.deepEqual([titel, locatie, meet_url], Object.values(velden))
  // Bewaard: daarna volgt het veld de taak weer, bv. als een collega (niet in dezelfde milliseconde) de titel aanpast.
  await new Promise((r) => setTimeout(r, 5))
  assert.equal((await doe('chiara', { actie: 'item.wijzig', id: ID(), titel: 'Folder februari' })).status, 200)
  wie = IK.bram
  await s.klik('Dringend') // 409: de taak wordt opnieuw geladen
  assert.equal(s.waarde('Titel'), 'Folder februari')
  // Leegmaken: dan staat de titel van de taak er weer, ook na een mislukte bewaring.
  geenNet = true
  await s.typ('Titel', 'Folder maart')
  await s.typ('Titel', '')
  assert.equal(s.waarde('Titel'), 'Folder februari')
  geenNet = false
  await s.typErachter('Titel', '')
  assert.equal(db.tabellen.ag_items[0].titel, 'Folder februari')
})

test('een datum typen bewaart één keer, met de hele datum: nooit eerst het jaar 2', async () => {
  const s = await openTaak('bram'), bewaard: unknown[] = []
  stuk = (b) => { if (b.actie === 'item.wijzig') bewaard.push(b.deadline_op); return false }
  const veld = () => s.velden().find((v) => v.props['aria-label'] === 'Datum deadline')!.props
  for (const [key, value] of [['2', '0002-12-31'], ['0', '0020-12-31'], ['2', '0202-12-31'], ['6', '2026-12-31']]) { veld().onKeyDown({ key }); veld().onChange({ target: { value } }); await s.rust() }
  assert.deepEqual(bewaard, [])
  await s.enter('Datum deadline')
  veld().onBlur({}); await s.rust()
  assert.deepEqual(bewaard, ['2026-12-31T16:00:00.000Z']) // 17:00 in België
  assert.equal(db.tabellen.ag_items[0].deadline_op, '2026-12-31T16:00:00.000Z')
  // Leegmaken haalt de deadline weg.
  veld().onChange({ target: { value: '' } }); await s.rust()
  assert.equal(db.tabellen.ag_items[0].deadline_op, null)
})

test('twee keer Enter op een subtaak geeft er één', async () => {
  const s = await openTaak('bram'), door = vertraag()
  const v = () => s.velden().find((x) => x.props.placeholder === 'Subtaak toevoegen')!.props
  v().onChange({ target: { value: 'Foto kiezen' } }); await s.rust()
  const { onKeyDown } = v()
  onKeyDown({ key: 'Enter' }); onKeyDown({ key: 'Enter' })
  await door(s)
  assert.equal(db.tabellen.ag_items.filter((x) => x.titel === 'Foto kiezen').length, 1)
})

test('een document op privé zetten terwijl je tekst nog bewaart: allebei bewaard', async () => {
  const s = await open(h(DocWeergave, { id: DOC, boom, onVerwijderd() {}, onVernieuw() {} } as any)), door = vertraag()
  await s.typErachter('Titel', ' van maandag')
  onderweg = null
  await s.klik('Iedereen')
  await s.klik('Privé')
  await door(s)
  const { titel, prive } = db.tabellen.ag_docs[0]
  assert.deepEqual([titel, prive, meldingen], ['Verslag van maandag', true, []])
})
