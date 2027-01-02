// De takenlijst van een dag als pdf: wat hoort bij die dag? Een taak van 22:00 tot middernacht hoort bij de avond ervoor, niet
// bij de dag erna; bleef ze liggen, dan staat ze daar bij Te laat. Uitvoeren: npx tsx --test tests/agenda-takenlijst-dag.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, leegDb } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const IK = { userId: U(11), naam: 'Ann', email: '', isAdmin: true, rol: 'admin' }
let lijst: any = null
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@vercel/functions') return { waitUntil: () => undefined }
  if (req === 'react') return { ...vorige.call(this, req, parent, isMain), cache: (f: unknown) => f }
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), magIk: async (m: string) => (m === 'agenda' ? IK : null) }
  if (/agenda\/pdf(\.ts)?$/.test(req)) return { maakTakenlijstPdf: async (x: any) => { lijst = x; return new Uint8Array() } }
  return vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const print = require('../app/api/admin/agenda/print/route') as typeof import('../app/api/admin/agenda/print/route')
const { zoneNaarIso, plusDagen } = require('../lib/agenda/model') as typeof import('../lib/agenda/model')
const { laatsteDag } = require('../lib/agenda/dag-afsluiten') as typeof import('../lib/agenda/dag-afsluiten')

const DI = '2027-01-12', MA = plusDagen(DI, -1), WO = plusDagen(DI, 1), DO = plusDagen(DI, 2)
const taak = (n: number, titel: string, x: any) => ({
  id: U(n), titel, soort: 'taak', status: 'open', beschrijving: null, eigenaar_id: U(1), lijst_id: null, parent_id: null, client_id: null, prive: false, urgent: false, labels: [], verwijderd_op: null,
  start_op: null, eind_op: null, deadline_op: null, heel_dag: false, updated_at: '', clickup_id: null, ...x,
})
const uren = (van: string, vu: string, tot: string, tu: string) => ({ start_op: zoneNaarIso(van, vu), eind_op: zoneNaarIso(tot, tu) })
beforeEach(() => {
  leegDb()
  const items = [
    taak(70, 'Montage tot middernacht', uren(DI, '22:00', WO, '00:00')),
    taak(71, 'Zonder uur op dinsdag', { heel_dag: true, eind_op: zoneNaarIso(DI, '00:00') }),
    taak(72, 'Zonder uur op woensdag', { heel_dag: true, eind_op: zoneNaarIso(WO, '00:00') }),
    taak(73, 'Woensdag tien uur', uren(WO, '10:00', WO, '11:00')),
    taak(74, 'Later, deadline woensdag', { ...uren('2027-01-19', '10:00', '2027-01-19', '11:00'), deadline_op: zoneNaarIso(WO, '17:00') }),
    taak(75, 'Maandag tot woensdag', uren(MA, '10:00', WO, '16:00')),
    taak(76, 'Afgevinkt tot middernacht', { ...uren(DI, '21:00', WO, '00:00'), status: 'klaar' }),
  ]
  Object.assign(db.tabellen, {
    ag_personen: [{ id: U(1), naam: 'Ann', email: null, user_id: U(11), actief: true }], user_roles: [{ user_id: U(11), role: 'admin' }], ag_items: items, ag_toegewezen: items.map((i) => ({ item_id: i.id, persoon_id: U(1) })),
  })
})
const van = async (dag: string, extra = '') => {
  lijst = null
  const r = await print.GET(new NextRequest(`http://app.test/api/admin/agenda/print?dag=${dag}${extra}`))
  assert.equal(r.status, 200, r.status === 200 ? '' : await r.text())
  const t = (l: any[]) => l.map((x) => x.item.titel).sort()
  return { deadlines: t(lijst.deadlines), afspraken: t(lijst.afspraken), taken: t(lijst.taken), teLaat: t(lijst.teLaat), klaar: t(lijst.klaar) }
}

test('dinsdag: de avondtaak staat er, en niets wat pas later hoort', async () => {
  assert.deepEqual(await van(DI), { deadlines: [], afspraken: ['Montage tot middernacht'], taken: ['Maandag tot woensdag', 'Zonder uur op dinsdag'], teLaat: [], klaar: [] })
})

test('woensdag: de avondtaak van dinsdag bleef liggen (te laat), ze staat niet bij vandaag', async () => {
  assert.deepEqual(await van(WO), { deadlines: ['Later, deadline woensdag'], afspraken: ['Woensdag tien uur'], taken: ['Maandag tot woensdag', 'Zonder uur op woensdag'], teLaat: ['Montage tot middernacht', 'Zonder uur op dinsdag'], klaar: [] })
})

test('elke open taak staat er precies één keer: ook als ze om middernacht eindigt na een paar dagen, of enkel een einde heeft', async () => {
  const meer = [taak(80, 'Maandag tot woensdag middernacht', uren(MA, '10:00', WO, '00:00')), taak(81, 'Enkel een einde om middernacht', { eind_op: zoneNaarIso(WO, '00:00') })]
  db.tabellen.ag_items.push(...meer)
  db.tabellen.ag_toegewezen.push(...meer.map((i) => ({ item_id: i.id, persoon_id: U(1) })))
  for (const dag of [DI, WO, DO]) {
    const l = await van(dag), alles = [...l.deadlines, ...l.afspraken, ...l.taken, ...l.teLaat]
    for (const t of meer) assert.ok(alles.filter((x) => x === t.titel).length <= 1, `${t.titel} staat dubbel op ${dag}`)
    if (dag !== DI) for (const t of meer) assert.ok(alles.includes(t.titel), `${t.titel} ontbreekt op ${dag}`)
  }
})

test('een taak zonder uur van vandaag is nooit meteen te laat, en wat af is staat bij zijn eigen dag', async () => {
  const di = await van(DI, '&klaar=1'), wo = await van(WO, '&klaar=1')
  assert.deepEqual(di.klaar, ['Afgevinkt tot middernacht'])
  assert.deepEqual(wo.klaar, [])
  assert.ok(!di.teLaat.includes('Zonder uur op dinsdag'))
  assert.ok((await van(DO)).teLaat.includes('Maandag tot woensdag'))
})

test('elke vorm van een open taak (begin, einde, deadline, op welke dag ook) staat er hoogstens één keer, en voorbij en open altijd', async () => {
  const dagen = [plusDagen(DI, -2), MA, DI, WO, DO], momenten = [null, ...dagen.map((d) => zoneNaarIso(d, '10:00')), zoneNaarIso(WO, '00:00')], items: any[] = []
  for (const start_op of momenten) for (const eind_op of momenten) for (const deadline_op of momenten) for (const heel_dag of [false, true]) {
    if (!start_op && !eind_op && !deadline_op) continue
    if (start_op && eind_op && eind_op <= start_op) continue
    items.push(taak(100 + items.length, `Vorm ${items.length}`, { start_op, eind_op, deadline_op, heel_dag }))
  }
  assert.ok(items.length > 200)
  Object.assign(db.tabellen, { ag_items: items, ag_toegewezen: items.map((i) => ({ item_id: i.id, persoon_id: U(1) })) })
  for (const dag of [DI, WO]) {
    const l = await van(dag), waar = new Map<string, number>()
    for (const t of [...l.deadlines, ...l.afspraken, ...l.taken]) waar.set(t, (waar.get(t) ?? 0) + 1)
    const vandaag = new Set(waar.keys())
    // De lijst met wat bleef liggen is begrensd tot een blad: hier tellen we wat de route in totaal vond.
    for (const t of l.teLaat) waar.set(t, (waar.get(t) ?? 0) + 1)
    for (const [t, n] of waar) assert.equal(n, 1, `${t} staat ${n} keer op ${dag}: ${JSON.stringify(items.find((i) => i.titel === t))}`)
    const voorbij = items.filter((i) => { const p = laatsteDag(i); return p && p < dag }).filter((i) => !vandaag.has(i.titel))
    assert.equal(lijst.teLaatTotaal, voorbij.length, `wat voorbij en open is op ${dag}`)
  }
})

test('meer dan zestig taken die bleven liggen: de recentste staan er, en de kop weet hoeveel het er zijn', async () => {
  const oud = Array.from({ length: 70 }, (_, n) => taak(1000 + n, `Oud ${n}`, uren(plusDagen(DI, -40 + Math.floor(n / 3)), '09:00', plusDagen(DI, -40 + Math.floor(n / 3)), '10:00')))
  const items = [...oud, taak(1100, 'Gisteren niet afgeraakt', uren(MA, '15:00', MA, '16:00'))]
  Object.assign(db.tabellen, { ag_items: items, ag_toegewezen: items.map((i) => ({ item_id: i.id, persoon_id: U(1) })) })
  const l = await van(DI)
  assert.equal(l.teLaat.length, 60)
  assert.equal(lijst.teLaatTotaal, 71)
  assert.ok(l.teLaat.includes('Gisteren niet afgeraakt'))
  assert.ok(!l.teLaat.includes('Oud 0'))
  assert.equal(lijst.teLaat[59].item.titel, 'Gisteren niet afgeraakt', 'oudste eerst, dus gisteren onderaan')
})
