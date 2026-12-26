/**
 * Voorstel voorbereiden op een pipelinekaart: een bestand of link toevoegen wist niet wat je net
 * invulde, en een mislukte lezing lijkt nooit op "er is nog geen voorstel".
 * Uitvoeren: npx tsx --test tests/voorstel-voorbereiden.test.ts
 */
import { MARCO, U, wereld, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import Module from 'module'
import ts from 'typescript'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const STORING = 'canceling statement due to statement timeout'
const M = Module as any
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/bedrijven\/afscherming-server(\.ts)?$/.test(req)) return { magKaartZien: async () => true }
  if (/uitvoering\/rechten-server(\.ts)?$/.test(req)) return { weigerActie: async () => null }
  if (/lib\/admin-identiteit(\.ts)?$/.test(req)) return { leesAdminIdentiteit: async () => ({ naam: 'Bram Reinquin' }) }
  return vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const route = require('../app/api/admin/opdrachten/voorstel/route') as Record<'GET' | 'POST', (r: unknown) => Promise<Response>>

// ── Het blok op de kaart, zonder browser ────────────────────────────────────
// Genoeg van React om het blok te tekenen: de stand, de callbacks en het eerste effect.
const WerkBijlagen = () => null
const meldingen: string[] = []
function blok() {
  const stand: any[] = []
  let plek = 0, effect: (() => void) | null = null
  const nep: Record<string, any> = {
    react: {
      useState: (begin: any) => { const i = plek++; if (!(i in stand)) stand[i] = begin; return [stand[i], (v: any) => { stand[i] = typeof v === 'function' ? v(stand[i]) : v }] },
      useCallback: (f: any) => f, useEffect: (f: () => void) => { effect ??= f },
    },
    sonner: { toast: { error: (t: string) => meldingen.push(t), success: () => undefined } },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/components/admin/persoon-foto': { PersoonFoto: () => null },
    '@/app/admin/projecten/werk-blok': { WerkBijlagen },
  }
  const bron = readFileSync(join(__dirname, '../app/admin/opdrachten/voorstel-voorbereiden.tsx'), 'utf8')
  const js = ts.transpileModule(bron, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const mod = { exports: {} as any }
  new Function('require', 'module', 'exports', js)((n: string) => nep[n] ?? require(n), mod, mod.exports)
  const teken = () => { plek = 0; return mod.exports.VoorstelVoorbereiden({ opdrachtId: U(80) }) }
  const alles = (e: any): any[] => (Array.isArray(e) ? e.flatMap(alles) : e && typeof e === 'object' ? [e, ...alles(e.props?.children)] : [])
  const tekst = (e: any): string => (Array.isArray(e) ? e.map(tekst).join('') : typeof e === 'string' || typeof e === 'number' ? String(e) : e && typeof e === 'object' ? tekst(e.props?.children) : '')
  const zoek = (past: (e: any) => boolean) => alles(teken()).find(past)
  teken(); effect!()
  return {
    tekst: () => tekst(teken()), knop: (t: string) => zoek((e) => e.type === 'button' && tekst(e) === t),
    veld: () => zoek((e) => e.type === 'textarea'), datum: () => zoek((e) => e.type === 'input' && e.props.type === 'date'), bijlagen: () => zoek((e) => e.type === WerkBijlagen),
  }
}
const even = () => new Promise((r) => setTimeout(r, 5))
let antwoord: () => { status: number; body: Rij }
globalThis.fetch = (async () => { const a = antwoord(); return new Response(JSON.stringify(a.body), { status: a.status }) }) as typeof fetch
const BIJLAGE = { id: 'b1', naam: 'briefing.pdf' }

test('een bestand of link toevoegen: wie, briefing en datum die je net invulde blijven staan', async () => {
  antwoord = () => ({ status: 200, body: { voorstel: null, bijlagen: [], personen: ['Marco Castermans'] } })
  const b = blok()
  await even()
  b.knop('Marco').props.onClick()
  b.veld().props.onChange({ target: { value: 'Chatbot voor de site' } })
  b.datum().props.onChange({ target: { value: '2026-12-30' } })
  antwoord = () => ({ status: 200, body: { voorstel: null, bijlagen: [BIJLAGE], personen: ['Marco Castermans'] } })
  b.bijlagen().props.onVernieuw()
  await even()
  assert.deepEqual([b.knop('Marco').props['aria-pressed'], b.veld().props.value, b.datum().props.value], [true, 'Chatbot voor de site', '2026-12-30'])
  assert.deepEqual(b.bijlagen().props.bijlagen, [BIJLAGE])
  // Lukt het verversen niet, dan een melding en blijft alles zoals het stond.
  antwoord = () => ({ status: 500, body: { error: 'Even niet bereikbaar' } })
  b.bijlagen().props.onVernieuw()
  await even()
  assert.deepEqual([b.veld().props.value, b.bijlagen().props.bijlagen, meldingen.splice(0)], ['Chatbot voor de site', [BIJLAGE], ['Even niet bereikbaar']])
})

test('aanpassen: de nieuwe tekst blijft staan na een bijlage', async () => {
  const voorstel = { door: 'Marco Castermans', briefing: 'Eerste briefing', deadline: '2026-12-29', klaar_op: null, taak_id: U(81) }
  antwoord = () => ({ status: 200, body: { voorstel, bijlagen: [] } })
  const b = blok()
  await even()
  assert.match(b.tekst(), /Marco maakt het voorstel[\s\S]*Eerste briefing/)
  b.knop('Aanpassen').props.onClick()
  b.veld().props.onChange({ target: { value: 'Nieuwe briefing' } })
  b.bijlagen().props.onVernieuw()
  await even()
  assert.equal(b.veld().props.value, 'Nieuwe briefing')
})

test('laden mislukt: geen leeg formulier maar een fout met Opnieuw', async () => {
  antwoord = () => ({ status: 500, body: { error: 'Even niet bereikbaar' } })
  const b = blok()
  await even()
  assert.equal(b.tekst(), 'Voorstel voorbereiden: Even niet bereikbaar Opnieuw')
  assert.equal(b.veld(), undefined)
  antwoord = () => ({ status: 200, body: { voorstel: null, bijlagen: [], personen: ['Marco Castermans'] } })
  b.knop('Opnieuw').props.onClick()
  await even()
  assert.ok(b.knop('Taak geven'))
})

// ── De route ────────────────────────────────────────────────────────────────

const metVoorstel = (): Db => wereld({
  opdrachten: [{ id: U(80), titel: 'Kaart', klant_vrij: 'Klant A', client_id: null, merk: 'nextgensolutions', bedrijf: null, diensten: null, status: 'open', voorstel_door: 'Marco Castermans', voorstel_briefing: 'Eerste briefing', voorstel_deadline: '2026-12-29', voorstel_klaar_op: null, voorstel_taak_id: U(81) }],
  ag_items: [{ id: U(81), titel: 'Voorstel maken voor Klant A', status: 'open', verwijderd_op: null, bron_ref: `voorstel:${U(80)}:taak`, beschrijving: `Eerste briefing\n\nPipelinekaart: /admin/opdrachten?opdracht=${U(80)}`, beschrijving_json: null }],
  ag_toegewezen: [{ item_id: U(81), persoon_id: MARCO }], werk_bijlagen: [], opdracht_notities: [],
})
const stil = async <T>(doe: () => Promise<T>): Promise<T> => { const e = console.error; console.error = () => {}; try { return await doe() } finally { console.error = e } }
const haal = async (): Promise<Rij> => { const r = await stil(() => route.GET(new NextRequest(`http://x/api?opdracht=${U(80)}`))); return { status: r.status, ...(await r.json()) } }
const zet = async (b: Rij) => (await stil(() => route.POST(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify({ actie: 'zet', opdracht_id: U(80), ...b }) })))).status

test('route: een mislukte lezing geeft een fout, nooit "geen voorstel"', async () => {
  const db = metVoorstel()
  assert.equal((await haal()).voorstel.briefing, 'Eerste briefing')
  let n = 0
  db.fout = (t, s) => (t === 'opdrachten' && s === 'select' && ++n === 2 ? STORING : undefined)
  const r = await haal()
  assert.equal(r.status, 500)
  assert.ok(r.error && !('voorstel' in r))
  // Zonder voorstel, of vóór de kolommen er zijn: gewoon leeg.
  n = 0
  db.fout = (t, s) => (t === 'opdrachten' && s === 'select' && ++n === 2 ? 'column opdrachten.voorstel_briefing does not exist' : undefined)
  assert.deepEqual([(await haal()).status, (await haal()).voorstel?.briefing], [200, 'Eerste briefing'])
  db.fout = null
  Object.assign(db.tabellen.opdrachten[0], { voorstel_door: null, voorstel_briefing: null })
  assert.deepEqual([(await haal()).status, (await haal()).voorstel], [200, null])
})

test('route: kan het voorstel of zijn taak niet gelezen of bijgewerkt worden, dan verandert er niets', async () => {
  for (const [tabel, soort, keer] of [['opdrachten', 'select', 2], ['ag_items', 'select', 1], ['ag_items', 'update', 1]] as const) {
    const db = metVoorstel()
    const vooraf = structuredClone(db.tabellen)
    let n = 0
    db.fout = (t, s) => (t === tabel && s === soort && ++n === keer ? STORING : undefined)
    assert.equal(await zet({ door: 'Bram Reinquin', briefing: 'Nieuwe briefing', deadline: null }), 500)
    assert.deepEqual([db.tabellen, db.schrijf], [vooraf, []], `${tabel} ${soort}`)
  }
  const db = metVoorstel()
  assert.equal(await zet({ door: 'Marco Castermans', briefing: 'Nieuwe briefing', deadline: '2026-12-30' }), 200)
  assert.equal(db.tabellen.ag_items.length, 1)
  assert.match(db.tabellen.ag_items[0].beschrijving, /^Nieuwe briefing\n\nPipelinekaart:/)
})

test('route: een voorstel dat klaar was en aangepast wordt, staat weer open, ook in de agenda', async () => {
  const db = metVoorstel()
  const [t] = db.tabellen.ag_items, [kaart] = db.tabellen.opdrachten
  db.tabellen.opdracht_taken = [{ id: U(82), opdracht_id: U(80), ag_item_id: U(81), afgerond_op: '2026-12-26T10:00:00Z', clickup_status: 'klaar', clickup_status_type: 'closed' }]
  assert.equal(await zet({ actie: 'klaar' }), 200)
  assert.deepEqual([t.status, !!kaart.voorstel_klaar_op], ['klaar', true])
  assert.equal(await zet({ door: 'Marco Castermans', briefing: 'Ook een video', deadline: '2026-12-30' }), 200)
  assert.deepEqual([t.status, t.afgerond_op, t.afgerond_door, kaart.voorstel_klaar_op], ['open', null, null, null])
  assert.deepEqual([db.tabellen.opdracht_taken[0].afgerond_op, db.tabellen.opdracht_taken[0].clickup_status_type], [null, 'open'])
  // Stond de taak al open, dan verandert er enkel wat aangepast werd.
  const schreef = db.schrijf.length
  assert.equal(await zet({ door: 'Marco Castermans', briefing: 'Ook een video', deadline: '2026-12-31' }), 200)
  assert.ok(!db.schrijf.slice(schreef).includes('opdracht_taken.update'))
})

test('route: zijn de personen even niet te lezen, dan houdt wie het voorstel maakt zijn taak', async () => {
  const db = metVoorstel()
  const vooraf = structuredClone(db.tabellen)
  db.fout = (t, s) => (['ag_personen', 'user_roles', 'staff_members'].includes(t) && s === 'select' ? STORING : undefined)
  const r = await stil(() => route.POST(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify({ actie: 'zet', opdracht_id: U(80), door: 'Marco Castermans', briefing: 'Eerste briefing', deadline: '2026-12-31' }) })))
  assert.deepEqual([r.status, (await r.json()).error], [500, 'De personen konden niet gelezen worden. Probeer het opnieuw.'])
  assert.deepEqual([db.tabellen, db.schrijf], [vooraf, []])
  db.fout = null
  assert.equal(await zet({ door: 'Marco Castermans', briefing: 'Eerste briefing', deadline: '2026-12-31' }), 200)
  assert.deepEqual(db.tabellen.ag_toegewezen.map((x) => x.persoon_id), [MARCO])
  // Iemand zonder account heeft geen agenda: vroeger stond er dat hij een taak kreeg, terwijl ze op niemands naam stond.
  assert.equal(await zet({ door: 'Jan zonder account', briefing: 'Eerste briefing', deadline: '2026-12-31' }), 400)
  assert.deepEqual(db.tabellen.ag_toegewezen.map((x) => x.persoon_id), [MARCO])
  assert.equal(db.tabellen.opdrachten[0].voorstel_door, 'Marco Castermans')
  // Stond die er al op (bv. uit dienst), dan kan je de briefing nog aanpassen.
  Object.assign(db.tabellen.opdrachten[0], { voorstel_door: 'Jan zonder account' })
  assert.equal(await zet({ briefing: 'Nieuwe briefing' }), 200)
})

test('route: je kiest uit wie een account heeft, met of zonder foto', async () => {
  metVoorstel()
  assert.deepEqual((await haal()).personen, ['Bram Reinquin', 'Chiara Walmagh', 'Marco Castermans'])
})
