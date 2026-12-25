// Contractbibliotheek met twee tegelijk en als er iets hapert: invulvelden, gegevens, dezelfde PDF twee keer en mappen.
// De echte pagina's, schermen en routes, met een nagebootste databank, opslag en AI.
// Uitvoeren: npx tsx --test tests/contractbibliotheek.test.ts
import { meldingen, nep, open, paden, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, useState, type ReactElement } from 'react'
import { PDFDocument } from 'pdf-lib'
import { nepDatabank } from './hulp-databank'
import { handtekening } from './hulp-handtekening'
import { antwoordWeg } from './hulp-antwoord-weg'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const C = id(1)
let t: Record<string, any[]> = {}, db: any = null, opslag = new Map<string, Uint8Array>()
/** Een fout van de databank voor deze vraag, en wat een collega net voor een schrijfactie doet. */
let fout: (tabel: string, soort: string, kolommen: string) => string | null = () => null, ervoor: (tabel: string, soort: string, rij: any) => void = () => {}
/** Wat de AI vindt; intussen kan een collega verder werken. */
let ai: () => unknown = () => ({ fields: [] })
let ververs = () => {}
/** De PDF met de vakken: het echte onderdeel, de test ziet wat het kreeg en kan zo een veld verslepen. */
let opPdf: any = null
const { PdfVakken } = require('../components/esign/pdf-vakken') as typeof import('../components/esign/pdf-vakken')

const ik = { id: 'marco', email: ['marco', 'voorbeeld.test'].join('@') }
Object.assign(nep['next/navigation'] as object, {
  useRouter: () => ({ push: (p: string) => paden.push(p), replace: () => {}, refresh: () => ververs() }),
  notFound: () => { throw new Error('404') }, redirect: () => { throw new Error('naar een andere pagina') },
})
Object.assign(nep, {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} }, '@vercel/functions': { waitUntil: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => ik },
  '@/lib/account-server': { leesProfiel: async () => ({ voornaam: 'Marco', achternaam: 'Voorbeeld' }) },
  '@/lib/audit': { requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_soorten: unknown, f: unknown) => f },
  '@/lib/email': { baseUrl: () => 'https://app.test', sendEmail: async () => ({ ok: true }), EMAIL_FROM: 'x', resendKeyFor: () => null },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => {} },
  '@/components/admin/handtekening-vak': { HandtekeningVak: (p: any) => h('button', { onClick: () => p.onChange(handtekening()) }, 'Zet je handtekening') },
  '@/components/esign/pdf-vakken': { PdfVakken: (p: any) => { opPdf = p; return h(PdfVakken, p) } },
  '@/components/admin/mail-composer': { MailDialog: () => null },
  '@/components/admin/klant-kiezer': { useDocKlant: () => ({ voorstel: null, bezig: false, lees: async () => {} }) },
  '@/components/admin/persoon-foto': { PersoonKnop: (p: any) => h('button', { onClick: p.onClick }, p.naam) },
  '../overzicht': { KlantVeld: () => null, LabelsVeld: () => null, useKlantenLijst: () => [[], () => {}] },
})
Object.assign(globalThis, { window: { addEventListener: () => {}, removeEventListener: () => {} }, setInterval: () => 0 })
process.env.ANTHROPIC_API_KEY = 'nep'

const map = '../app/admin/algemene-contracten/[id]', api = '../app/api/admin/algemene-contracten'
const Detail = require(`${map}/page`).default as (p: any) => Promise<ReactElement>
const Tekenen = require(`${map}/tekenen/page`).default as (p: any) => Promise<ReactElement>
type Route = (r: any, p?: any) => Promise<Response>
const routes: Record<string, Record<string, Route>> = {
  '': require(`${api}/[id]/route`), '/velden': require(`${api}/[id]/velden/route`), '/tekenen': require(`${api}/[id]/tekenen/route`),
}
const maken = require(`${api}/route`).POST as Route, mappen = require(`${api}/mappen/route`).POST as Route
const tekenPartij = require('../app/api/document/[token]/teken/route').POST as Route
const { maakLink } = require('../lib/algemene-contracten/server') as typeof import('../lib/algemene-contracten/server')
const { standaardZone } = require('../lib/algemene-contracten/model') as typeof import('../lib/algemene-contracten/model')

/** De schermen praten met de echte routes; enkel de AI is nagebootst. */
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  if (url.startsWith('https://api.anthropic.com')) return Response.json({ content: [{ text: JSON.stringify(await ai()) }] })
  const [, cid, deel] = url.match(/^\/api\/admin\/algemene-contracten\/([0-9a-f-]{36})(.*)$/) ?? []
  assert.ok(cid, `onbekende vraag ${url}`)
  vragen.push({ url: deel, body: JSON.parse(init?.body ?? 'null') })
  return routes[deel][init?.method ?? 'GET'](new Request('http://x.test', init), { params: Promise.resolve({ id: cid }) })
}) as any
const vraag = async (r: Response | Promise<Response>) => { const a = await r; return { status: a.status, ...(await a.json()) } }
const stuur = (deel: string, method: string, body?: unknown, cid = C) => vraag(routes[deel][method](new Request('http://x.test', { method, body: body ? JSON.stringify(body) : null }), { params: Promise.resolve({ id: cid }) }))
const post = (route: Route, body: unknown, params = {}) => vraag(route(new Request('http://x.test', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve(params) }))

/** Een pagina openen; `router.refresh()` haalt ze opnieuw op, zoals in de browser. */
async function openPagina(pagina: (p: any) => Promise<ReactElement>) {
  const haal = () => pagina({ params: Promise.resolve({ id: C }), searchParams: Promise.resolve({}) })
  const eerste = await haal()
  let zet: (e: ReactElement) => void = () => {}, bezig: Promise<void> = Promise.resolve()
  function Venster() { const [inhoud, setInhoud] = useState(eerste); zet = setInhoud; return inhoud }
  ververs = () => { bezig = haal().then((e) => zet(e)) }
  const s = await open(h(Venster))
  const klaar = async () => { await s.rust(); await bezig; await s.rust() }
  return { ...s, rust: klaar, klik: async (naam: string) => { await s.klik(naam); await klaar() } }
}

const VROEGER = '2026-12-20T10:00:00.123456+00:00'
const rij = (x: object = {}) => ({
  id: C, map_id: null, client_id: null, titel: 'Huurovereenkomst', tegenpartij: 'Voorbeeld BV', tegenpartij_email: null, labels: [], notitie: null, begin_datum: null, eind_datum: null,
  bestand_naam: 'huur.pdf', bestand_grootte: 1, bestand_pad: `origineel/${C}/huur.pdf`, huidig_pad: null, paginas: 2, versie: 1,
  ons_nodig: true, ondertekenaar: 'Marco', ons_tekenaars: ['Marco'], ons_zone: null, ons_zones: null, ons_handtekeningen: null, ons_getekend_op: null, ons_getekend_door: null,
  partij_nodig: true, partij_zone: null, partij_getekend_op: null, partij_naam: null, partij_geopend_op: null, laatst_verstuurd_op: null, gearchiveerd_op: null,
  velden: null, veld_waarden: null, velden_gezocht_op: null, created_at: VROEGER, updated_at: VROEGER, created_by: null, ...x,
})
const veld = (label: string, wie?: 'ons') => ({ label, type: 'text', page_number: 1, x: 10, y: 20, width: 120, height: 14, required: true, ...(wie ? { wie } : {}) })
const contract = () => t.algemene_contracten[0]
const labels = () => (contract().velden ?? []).map((f: any) => f.label)
/** Opladen zoals het venster het doet; de databank vult de standaardwaarden aan. */
const opladen = (x: object = {}) => {
  ervoor = (tabel, soort, r) => { if (tabel === 'algemene_contracten' && soort === 'insert') Object.assign(r, { ...rij(), ...r }) }
  return post(maken, { pad: `origineel/${C}/huur.pdf`, titel: 'Huur', ons_nodig: true, ons_tekenaars: ['Marco'], partij_nodig: true, ...x })
}

beforeEach(async () => {
  meldingen.length = 0; paden.length = 0; vragen.length = 0
  fout = () => null; ervoor = () => {}; ai = () => ({ fields: [] }); ververs = () => {}
  t = { algemene_contracten: [rij()], algemene_contract_mappen: [], algemene_contract_events: [], algemene_contract_links: [], clients: [] }
  const d = await PDFDocument.create(); d.addPage([595, 842]); d.addPage([595, 842])
  opslag = new Map([[`origineel/${C}/huur.pdf`, await d.save()]])
  db = Object.assign(nepDatabank(t, { fout: (...a) => fout(...a), ervoor: (...a) => ervoor(...a) }), { storage: { from: () => ({
    download: async (p: string) => (opslag.has(p) ? { data: new Blob([opslag.get(p)! as BlobPart]), error: null } : { data: null, error: { message: 'Object not found' } }),
    upload: async (p: string, b: Uint8Array) => { opslag.set(p, new Uint8Array(b)); return { error: null } },
    remove: async (l: string[]) => { l.forEach((p) => opslag.delete(p)); return { error: null } },
    createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://opslag.test/${p}` } }),
  }) } })
})

// ── De invulvelden lezen ─────────────────────────────────────────────────────

const VELDEN_FOUT = 'De velden konden niet gelezen worden. Probeer het zo opnieuw.'
const veldenHaperen = (tekst = 'upstream request timeout') => { fout = (_t, soort, kolommen) => (soort === 'select' && kolommen.startsWith('velden,') ? tekst : null) }

test('de andere partij tekent pas als haar velden gelezen zijn; daarna staat alles op het document', async () => {
  Object.assign(contract(), { ons_nodig: false, velden: [veld('Btw-nummer')], velden_gezocht_op: VROEGER })
  const token = (await maakLink(db, C, null, null)).split('/').pop()!
  const teken = () => post(tekenPartij, { naam: 'Jan Voorbeeld', handtekening: handtekening(), akkoord: true, velden: { 'Btw-nummer': 'BE0403170701' } }, { token })

  veldenHaperen()
  assert.deepEqual(await teken(), { status: 503, error: VELDEN_FOUT })
  assert.equal(contract().partij_getekend_op, null)

  fout = () => null
  assert.equal((await teken()).status, 200)
  assert.deepEqual(contract().veld_waarden, { ons: {}, partij: { 'Btw-nummer': 'BE0403170701' } })
})

test('wij tekenen na de andere partij: wat zij invulde, blijft altijd staan', async () => {
  const zij = { ons: {}, partij: { Naam: 'Jan Voorbeeld' } }
  Object.assign(contract(), { velden: [veld('Naam'), veld('Datum', 'ons')], veld_waarden: zij, velden_gezocht_op: VROEGER, partij_getekend_op: VROEGER })
  const teken = () => stuur('/tekenen', 'POST', { handtekening: handtekening(), velden: { Datum: '24/12/2026' }, veld_defs: [veld('Datum', 'ons')] })

  veldenHaperen()
  assert.deepEqual(await teken(), { status: 503, error: VELDEN_FOUT })
  assert.deepEqual([contract().veld_waarden, labels(), contract().ons_getekend_op], [zij, ['Naam', 'Datum'], null])

  fout = () => null
  assert.equal((await teken()).status, 200)
  assert.deepEqual(contract().veld_waarden, { ons: { Datum: '24/12/2026' }, partij: { Naam: 'Jan Voorbeeld' } })
})

test('tekenen terwijl enkel het antwoord van de databank wegvalt: het telt, met de regel in de tijdlijn; staat het er echt niet, dan een fout', async () => {
  const tijdlijn = () => t.algemene_contract_events.map((e) => e.actie).filter((s) => /_getekend$/.test(s))
  const token = (await maakLink(db, C, null, null)).split('/').pop()!
  const zij = () => post(tekenPartij, { naam: 'Jan Voorbeeld', handtekening: handtekening(), akkoord: true }, { token })
  const wij = () => stuur('/tekenen', 'POST', { handtekening: handtekening() })
  for (const [teken, veldnaam, wat] of [[zij, 'partij_getekend_op', 'partij_getekend'], [wij, 'ons_getekend_op', 'ons_getekend']] as const) {
    const vorige = tijdlijn()
    fout = (tabel, soort) => (tabel === 'algemene_contracten' && soort === 'update' ? 'TypeError: fetch failed' : null)
    assert.equal((await teken()).status, 500, wat)
    assert.deepEqual([contract()[veldnaam], tijdlijn()], [null, vorige], wat)
    fout = () => null
    antwoordWeg(db, 'algemene_contracten', (r) => !!r[veldnaam])
    assert.equal((await teken()).status, 200, wat)
    assert.ok(contract()[veldnaam] && opslag.has(contract().huidig_pad), wat)
    assert.deepEqual(tijdlijn(), [...vorige, wat])
  }
})

test('velden niet te lezen: het tekenscherm geeft een fout en zoekt of bewaart niets; vóór de migratie is het gewoon leeg', async () => {
  Object.assign(contract(), { velden: [veld('Naam')], velden_gezocht_op: VROEGER })
  veldenHaperen()
  await assert.rejects(Tekenen({ params: Promise.resolve({ id: C }) }), { message: VELDEN_FOUT })
  assert.deepEqual(await stuur('/velden', 'POST', { velden: [veld('Datum', 'ons')] }), { status: 503, error: VELDEN_FOUT })
  assert.deepEqual(await stuur('/velden', 'POST', { zoeken: true }), { status: 503, error: VELDEN_FOUT })
  assert.deepEqual(labels(), ['Naam'])

  veldenHaperen('column algemene_contracten.velden does not exist')
  assert.deepEqual(await stuur('/velden', 'GET'), { status: 200, velden: [], waarden: { ons: {}, partij: {} }, gezocht: false })
})

// ── Vanzelf zoeken ───────────────────────────────────────────────────────────

const GEVONDEN = { fields: [veld('Datum', 'ons')], handtekening_ons: { page: 1, x: 55, y: 40, width: 200, height: 60 }, handtekening_partij: { page: 1, x: 10, y: 40, width: 200, height: 60 } }

test('twee zaakvoerders openen een nieuw contract: de zoektocht van de tweede laat staan wat de eerste bewaarde', async () => {
  const plaats = { page: 2, x: 30, y: 30, w: 200, h: 70 }
  ai = async () => {
    // Terwijl de AI voor de tweede leest, bewaart de eerste zijn velden en de plaats voor de andere partij.
    await stuur('/velden', 'POST', { velden: [veld('Naam'), veld('Btw-nummer')] })
    await stuur('', 'PATCH', { partij_zone: plaats })
    return GEVONDEN
  }
  const s = await openPagina(Tekenen)
  await s.rust()
  assert.deepEqual(vragen[0], { url: '/velden', body: { zoeken: true, vanzelf: true } })
  assert.deepEqual([labels(), contract().partij_zone], [['Naam', 'Btw-nummer'], plaats])
  assert.match(s.tekst(), /2 velden op de PDF/, 'het tweede scherm toont wat de eerste bewaarde')

  // Tekenen op dat tweede scherm verandert er ook niets aan.
  await s.klik('Zet je handtekening')
  await s.klik('Ondertekenen')
  assert.deepEqual(meldingen, ['Ondertekend. Stuur het nu naar Voorbeeld BV om ook te tekenen.'])
  assert.deepEqual([labels(), contract().partij_zone], [['Naam', 'Btw-nummer'], plaats])
})

test('de zoektocht van een collega was net klaar: die van hem blijft', async () => {
  ai = () => GEVONDEN
  ervoor = (_t, soort, r) => { if (soort === 'update' && r?.velden_gezocht_op && !contract().velden_gezocht_op) Object.assign(contract(), { velden: [veld('Naam')], velden_gezocht_op: VROEGER }) }
  const a = await stuur('/velden', 'POST', { zoeken: true, vanzelf: true })
  assert.deepEqual([a.status, a.velden.map((f: any) => f.label), labels()], [200, ['Naam'], ['Naam']])
})

test('Opnieuw zoeken vervangt de velden zoals altijd', async () => {
  Object.assign(contract(), { velden: [veld('Naam')], velden_gezocht_op: VROEGER })
  ai = () => GEVONDEN
  const s = await openPagina(Tekenen)
  assert.equal(vragen.length, 0, 'er staan al velden: niet vanzelf zoeken')
  await s.klik('Opnieuw zoeken')
  assert.deepEqual(vragen[0].body, { zoeken: true })
  assert.deepEqual(labels(), ['Datum'])
  assert.match(s.tekst(), /1 veld op de PDF, net gevonden/)
})

test('wat je zelf toevoegt terwijl de app nog zoekt, blijft staan en gaat mee bij het tekenen', async () => {
  let gevonden = (_v: unknown) => {}
  ai = () => new Promise((r) => { gevonden = r })
  const s = await openPagina(Tekenen)
  await s.klik('Btw-nummer')
  gevonden(GEVONDEN)
  await s.rust()
  assert.match(s.tekst(), /2 velden op de PDF, net gevonden/)
  await s.klik('Zet je handtekening')
  await s.klik('Ondertekenen')
  assert.deepEqual(labels().sort(), ['Btw-nummer', 'Datum'])
  assert.deepEqual(Object.keys(contract().veld_waarden.ons).sort(), ['Btw-nummer', 'Datum'])
})

test('je versleept je eigen veld net als de app iets vindt: datzelfde veld blijft meegaan', async () => {
  let gevonden = (_v: unknown) => {}
  ai = () => new Promise((r) => { gevonden = r })
  const s = await openPagina(Tekenen)
  await s.klik('Btw-nummer')
  const opPlaats = () => Object.fromEntries(opPdf.velden.map((v: any) => [v.label, [v.x, v.y]]))
  // Vastpakken: de PDF onthoudt welk veld het is tot je loslaat.
  const { key } = opPdf.velden[0]
  gevonden(GEVONDEN)
  await s.rust()
  const { Datum } = opPlaats()
  assert.ok(Datum, 'het gevonden veld staat erbij')
  opPdf.onVeld(key, { x: 70, y: 75 })
  await s.rust()
  assert.deepEqual(opPlaats(), { 'Btw-nummer': [70, 75], Datum })
})

// ── De plaats van de handtekeningen ──────────────────────────────────────────

test('een opgeladen contract: de handtekening staat op de plaats die de app in de PDF vond', async () => {
  t.algemene_contracten = []
  assert.deepEqual(await opladen(), { status: 200, ok: true, id: C })
  ai = () => GEVONDEN
  const s = await openPagina(Tekenen)
  await s.rust()
  assert.match(s.tekst(), /Marco Voorbeeld · NextGen Agency BV\d/, 'het scherm toont de pagina waar het vak nu staat')
  await s.klik('Zet je handtekening')
  await s.klik('Ondertekenen')
  assert.deepEqual([contract().ons_zone, contract().partij_zone], [{ page: 1, x: 55, y: 40, w: 200, h: 60 }, { page: 1, x: 10, y: 40, w: 200, h: 60 }])
})

test('niets gevonden: de standaardplek op de laatste pagina, zoals altijd', async () => {
  t.algemene_contracten = []
  await opladen()
  const s = await openPagina(Tekenen)
  await s.rust()
  await s.klik('Zet je handtekening')
  await s.klik('Ondertekenen')
  assert.deepEqual([contract().ons_zone, contract().partij_zone], [standaardZone('ons', 2), standaardZone('partij', 2)])
})

test('een collega koos intussen de plaats voor de andere partij: jouw plaats bewaren of tekenen laat die staan', async () => {
  const plaats = { page: 1, x: 12, y: 40, w: 200, h: 70 }, mijn = { page: 2, x: 20, y: 60, w: 200, h: 70 }, blauw = { page: 2, x: 30, y: 50, w: 200, h: 70 }
  for (const knop of ['Enkel de plaats en velden bewaren', 'Ondertekenen']) {
    t.algemene_contracten = [rij({ velden_gezocht_op: VROEGER })]
    const versleep = async (wie: 'ons' | 'partij', naar: object) => { opPdf.onZone(wie, naar); await s.rust() }
    let s = await openPagina(Tekenen)
    contract().partij_zone = plaats
    await versleep('ons', mijn)
    if (knop === 'Ondertekenen') await s.klik('Zet je handtekening')
    await s.klik(knop)
    assert.deepEqual([contract().ons_zones, contract().partij_zone], [{ Marco: mijn }, plaats], knop)
    if (knop === 'Ondertekenen') continue
    // Verzet je ze zelf, dan geldt dat.
    s = await openPagina(Tekenen)
    await versleep('partij', blauw)
    await s.klik(knop)
    assert.deepEqual(contract().partij_zone, blauw)
  }
  assert.deepEqual(meldingen.filter((m) => m.startsWith('fout')), [])
})

// ── Dezelfde PDF twee keer, en verwijderen ───────────────────────────────────

test('twee keer op Opladen met dezelfde PDF: één contract, met wat er het laatst ingevuld was', async () => {
  t.algemene_contracten = []
  const stand = () => t.algemene_contracten.map((c) => [c.id, c.titel, c.eind_datum])
  await opladen()
  fout = (tabel, soort) => (tabel === 'algemene_contracten' && soort === 'select' ? 'upstream request timeout' : null)
  assert.equal((await opladen()).status, 503)
  assert.deepEqual(stand(), [[C, 'Huur', null]], 'niet na te kijken: dan komt er geen tweede bij')

  fout = () => null
  assert.deepEqual(await opladen({ titel: 'Huur kantoor' }), { status: 200, ok: true, id: C })
  assert.deepEqual(stand(), [[C, 'Huur kantoor', null]])

  // Een collega zette er intussen een einddatum bij: die blijft.
  await chiara()
  assert.deepEqual(await opladen(), { status: 200, ok: true, id: C })
  assert.deepEqual(stand(), [[C, 'Huur kantoor', '2027-06-30']])
})

test('een contract verwijderen: de PDF blijft zolang een ander contract ze gebruikt, en als het verwijderen mislukt', async () => {
  const pad = contract().bestand_pad
  t.algemene_contracten.push(rij({ id: id(2) }))
  assert.equal((await stuur('', 'DELETE', undefined, id(2))).status, 200)
  assert.deepEqual([t.algemene_contracten.map((c) => c.id), opslag.has(pad)], [[C], true])

  fout = (tabel, soort) => (tabel === 'algemene_contracten' && soort === 'delete' ? 'upstream request timeout' : null)
  assert.equal((await stuur('', 'DELETE')).status, 500)
  assert.deepEqual([t.algemene_contracten.length, opslag.has(pad)], [1, true])

  fout = () => null
  assert.equal((await stuur('', 'DELETE')).status, 200)
  assert.deepEqual([t.algemene_contracten.length, opslag.has(pad)], [0, false])
})

test('iemand tekent net voor het verwijderen: het contract blijft', async () => {
  ervoor = (_t, soort) => { if (soort === 'delete') Object.assign(contract(), { versie: 2, ons_getekend_op: VROEGER }) }
  assert.equal((await stuur('', 'DELETE')).status, 409)
  assert.deepEqual([t.algemene_contracten.length, opslag.has(contract().bestand_pad)], [1, true])
})

// ── Een map verwijderen ──────────────────────────────────────────────────────

test('een map verwijderen: pas weg als submappen en contracten echt verhuisd zijn', async () => {
  const start = () => { t.algemene_contract_mappen = [{ id: id(3), naam: 'Verzekeringen', volgorde: 1, parent_id: null }, { id: id(4), naam: 'Auto', volgorde: 1, parent_id: id(3) }, { id: id(5), naam: '2026', volgorde: 1, parent_id: id(4) }]; contract().map_id = id(4) }
  const stand = () => [t.algemene_contract_mappen.map((m) => m.parent_id), contract().map_id]
  const weg = () => post(mappen, { actie: 'verwijder', id: id(4) })
  const hapert = (welke: string, tekst = 'upstream request timeout') => { fout = (tabel, soort) => (`${soort} ${tabel}` === welke ? tekst : null) }
  start()
  const zoals = stand()

  hapert('select algemene_contract_mappen')
  assert.deepEqual([(await weg()).status, stand()], [503, zoals])

  hapert('update algemene_contract_mappen', 'duplicate key value violates unique constraint "algemene_contract_mappen_naam_ouder"')
  const dubbel = await weg()
  assert.deepEqual([dubbel.status, stand()], [409, zoals])
  assert.match(dubbel.error, /dezelfde naam/)

  hapert('update algemene_contracten')
  assert.equal((await weg()).status, 500)
  assert.deepEqual([t.algemene_contract_mappen.length, contract().map_id], [3, id(4)], 'de map met het contract staat er nog')

  fout = () => null
  assert.equal((await weg()).status, 200)
  assert.deepEqual([t.algemene_contract_mappen.map((m) => [m.naam, m.parent_id]), contract().map_id], [[['Verzekeringen', null], ['2026', id(3)]], id(3)])
})

// ── De gegevens aanpassen terwijl een collega dat ook deed ───────────────────

const INTUSSEN = 'Dit contract werd intussen aangepast. Herlaad de pagina.'
const gestuurd = () => vragen.filter((v) => v.url === '').map((v) => v.body)
/** Chiara duidt zichzelf aan en zet een einddatum, op haar eigen scherm. */
const chiara = (x: object = {}) => stuur('', 'PATCH', { ons_nodig: true, ons_tekenaars: ['Marco', 'Chiara'], eind_datum: '2027-06-30', ...x, updated_at: contract().updated_at })

test('een pagina van daarnet: enkel je notitie wordt bewaard, wat een collega bewaarde blijft', async () => {
  const s = await openPagina(Detail)
  assert.equal((await chiara()).status, 200)
  const naChiara = contract().updated_at

  await s.typ('Notitie', 'Sleutels op kantoor')
  await s.klik('Bewaren')
  assert.deepEqual(meldingen, [`fout: ${INTUSSEN}`])
  assert.deepEqual([contract().notitie, contract().eind_datum, contract().ons_tekenaars], [null, '2027-06-30', ['Marco', 'Chiara']])

  // Wat je typte staat er nog, de rest volgt: nog eens Bewaren en enkel de notitie gaat mee.
  assert.deepEqual([s.waarde('Notitie'), s.waarde('Loopt tot')], ['Sleutels op kantoor', '2027-06-30'])
  await s.klik('Bewaren')
  assert.deepEqual(gestuurd(), [{ notitie: 'Sleutels op kantoor', updated_at: VROEGER }, { notitie: 'Sleutels op kantoor', updated_at: naChiara }])
  assert.deepEqual([contract().notitie, contract().eind_datum, contract().ons_tekenaars], ['Sleutels op kantoor', '2027-06-30', ['Marco', 'Chiara']])
  assert.ok(!s.knoppen().includes('Bewaren'), 'alles is bewaard')
})

test('paste de collega net datzelfde veld aan, dan blijft het bij herladen en blijft wat je typte staan', async () => {
  const s = await openPagina(Detail)
  await chiara({ notitie: 'Van Chiara' })
  await s.typ('Notitie', 'Van Marco')
  await s.klik('Bewaren')
  await s.klik('Bewaren')
  assert.deepEqual(meldingen, [`fout: ${INTUSSEN}`, `fout: ${INTUSSEN}`])
  assert.deepEqual([contract().notitie, s.waarde('Notitie')], ['Van Chiara', 'Van Marco'])
  await s.klik('Annuleren')
  assert.deepEqual([s.waarde('Notitie'), s.waarde('Loopt tot')], ['Van Chiara', '2027-06-30'])
})

test('eigen acties na elkaar op dezelfde pagina: nooit een onterechte weigering', async () => {
  const s = await openPagina(Detail)
  await s.typ('Notitie', 'Eerst dit')
  await s.klik('Archiveren')
  await s.klik('Bewaren')
  await s.typ('Titel', 'Huur 2027')
  await s.typ('Loopt tot', '2027-12-31')
  await s.klik('Bewaren')
  assert.deepEqual(meldingen.filter((m) => m.startsWith('fout')), [])
  assert.deepEqual([contract().notitie, contract().titel, contract().eind_datum, !!contract().gearchiveerd_op], ['Eerst dit', 'Huur 2027', '2027-12-31', true])
  // Begin en einde gaan samen: de server kijkt na dat het einde niet voor het begin ligt.
  assert.deepEqual(Object.keys(gestuurd()[2]).sort(), ['begin_datum', 'eind_datum', 'titel', 'updated_at'])
})

test('wie van ons tekent: aan- en uitzetten werkt zoals vroeger', async () => {
  const s = await openPagina(Detail)
  await s.klik('Bram')
  await s.klik('Bewaren')
  assert.deepEqual([contract().ons_nodig, contract().ons_tekenaars], [true, ['Marco', 'Bram']])
  assert.deepEqual(Object.keys(gestuurd()[0]).sort(), ['ons_nodig', 'ons_tekenaars', 'updated_at'])
})

test('de server: een collega net voor het bewaren of een tabblad van vroeger = herladen; één actie mag altijd', async () => {
  ervoor = (tabel, soort) => { if (tabel === 'algemene_contracten' && soort === 'update') contract().updated_at = 'intussen' }
  assert.deepEqual(await stuur('', 'PATCH', { notitie: 'x', updated_at: VROEGER }), { status: 409, error: INTUSSEN })
  ervoor = () => {}
  const heel = { titel: 'Huurovereenkomst', map_id: null, tegenpartij: '', labels: [], eind_datum: null, notitie: 'x', ons_nodig: true, ons_tekenaars: ['Marco'], partij_nodig: true }
  assert.deepEqual(await stuur('', 'PATCH', heel), { status: 409, error: INTUSSEN })
  assert.equal(contract().notitie, null)

  for (const actie of [{ archief: true }, { archief: false }, { map_id: id(5) }, { mijn_zone: standaardZone('ons', 2) }, { partij_zone: standaardZone('partij', 2) }]) assert.equal((await stuur('', 'PATCH', actie)).status, 200, JSON.stringify(actie))
})
