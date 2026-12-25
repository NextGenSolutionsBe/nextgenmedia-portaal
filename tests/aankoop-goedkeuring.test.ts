// Aankopen: een goedkeuring hoort bij wat de goedkeurder zag, indienen kan enkel bij een
// eigen concept, een kost komt er nooit twee keer bij en btw ligt tussen 0 en 100.
// Uitvoeren: npx tsx --test tests/aankoop-goedkeuring.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { gezienVan, zagDezelfde, zelfdeInhoud } from '../lib/aankopen/gezien'

const mail = (n: string) => [n, 'voorbeeld.test'].join('@')
let db: any = null
let ik = { id: 'u-aanvrager', email: mail('aanvrager') }
let baas = false
let klantMag = true, kaartMag = true, vast: string | null = null
const bewijzen: string[] = []
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireStaff: async () => ik, getSessionUser: async () => ik, getUserRole: async () => (baas ? 'admin' : 'staff'), getStaffRow: async () => ({ active: true, permissions: ['purchases'] }) }
  if (req === '@/lib/aankopen/goedkeuring-server') return { aankoopRegels: async () => ({ goedkeurders: goedkeurders, isZaakvoerder: baas, drempel: 500 }), nodigGoedkeuring: (incl: number) => !baas || incl > 500 }
  if (req === '@/lib/aankopen/bewijs') return { bevestigAankoop: async (_a: any, id: string) => { bewijzen.push(id); return null }, volgendNummer: async () => 'AA-1' }
  if (req === '@/lib/agenda/akkoord-taken-server') return { metAkkoordTaken: (_s: any, h: any) => h }
  if (req === '@/lib/bedrijven/afscherming-server') return { magKlantKoppelen: async () => klantMag, magKlantZien: async () => klantMag, magKaartZien: async () => kaartMag, vastVoor: async () => vast, vanVast: (v: any, b: any) => !v || v === b }
  return origineel.call(this, req, parent, isMain)
}
let goedkeurders = [mail('vennoot')]
const lijst = require('../app/api/admin/purchases/route') as typeof import('../app/api/admin/purchases/route')
const een = require('../app/api/admin/purchases/[id]/route') as typeof import('../app/api/admin/purchases/[id]/route')
const projecten = require('../app/api/admin/purchases/projecten/route') as typeof import('../app/api/admin/purchases/projecten/route')

const ID = '00000000-0000-4000-8000-000000000001', KLANT = '00000000-0000-4000-8000-000000000002', KAART = '00000000-0000-4000-8000-000000000003'
const aankoop = (x: Record<string, unknown> = {}) => ({ id: ID, title: 'Toetsenbord', description: null, amount_excl: 80, vat_pct: 21, supplier: null, category: null, entry_date: '2026-12-01', version: 1, status: 'pending', needs_approval: true, requester_email: mail('aanvrager'), requester_user_id: 'u-aanvrager', cost_entry_id: null, deleted_at: null, client_id: null, opdracht_id: null, ...x })
const vraag = (body: object) => new Request('http://x.test', { method: 'PATCH', body: JSON.stringify(body) }) as any
const patch = async (body: object) => { const r = await lijst.PATCH(vraag({ purchase_id: ID, ...body })); return { status: r.status, body: await r.json() as any } }
const pas = async (body: object) => { const r = await een.PATCH(vraag(body), { params: { id: ID } }); return { status: r.status, body: await r.json() as any } }
const als = (wie: string, isBaas = false) => { ik = { id: `u-${wie}`, email: mail(wie) }; baas = isBaas }
const begin = (x: Record<string, unknown> = {}, o: Parameters<typeof nepDatabank>[1] = {}) => {
  const t: Record<string, any[]> = { purchases: [aankoop(x)], purchase_approvals: [], cost_entries: [], purchase_edits: [], opdrachten: [], clients: [] }
  db = nepDatabank(t, o); bewijzen.length = 0; goedkeurders = [mail('vennoot')]; klantMag = kaartMag = true; vast = null
  return t
}

test('gezien: exact dezelfde inhoud, getallen als tekst of getal, niets meegestuurd is nee', () => {
  const p = aankoop({ amount_excl: '80.50', description: 'Voor kantoor' })
  const g = gezienVan(p as never)
  assert.equal(zagDezelfde(JSON.parse(JSON.stringify(g)), p), true)
  for (const [k, v] of Object.entries({ amount_excl: 8000, title: 'MacBook Pro', vat_pct: 6, supplier: 'Coolblue', description: null, version: 2 })) assert.equal(zagDezelfde(g, { ...p, [k]: v }), false, k)
  assert.equal(zagDezelfde(undefined, p), false)
  assert.equal(zagDezelfde({ ...g, amount_excl: undefined }, p), false)
  assert.equal(zelfdeInhoud(p, { ...p, status: 'approved', client_id: KLANT }), true)
  assert.equal(zelfdeInhoud(p, { ...p, supplier: 'Coolblue' }), false)
})

test('goedkeuren van wat op het scherm stond: goedgekeurd met bewijs', async () => {
  const t = begin(); als('vennoot', true)
  const r = await patch({ action: 'decide', decision: 'approved', gezien: gezienVan(t.purchases[0]) })
  assert.deepEqual([r.status, r.body.status, t.purchases[0].status, bewijzen.length], [200, 'approved', 'approved', 1])
})

test('intussen aangepast: de goedkeuring geldt niet', async () => {
  const t = begin(); als('vennoot', true)
  const gezien = gezienVan(t.purchases[0])
  t.purchases[0].amount_excl = 8000
  const r = await patch({ action: 'decide', decision: 'approved', gezien })
  assert.deepEqual([r.status, t.purchases[0].status, t.purchase_approvals.length], [409, 'pending', 0])
  assert.equal((await patch({ action: 'decide', decision: 'approved' })).status, 409)
  assert.equal((await patch({ action: 'decide', decision: 'rejected' })).status, 200) // afkeuren kan altijd
  assert.equal(t.purchases[0].status, 'rejected')
})

test('aangepast net tussen goedkeuren en bewaren: de goedkeuring gaat er weer af', async () => {
  const t = begin({}, { ervoor: (tabel, soort) => { if (tabel === 'purchases' && soort === 'update') t.purchases[0].amount_excl = 8000 } }); als('vennoot', true)
  const r = await patch({ action: 'decide', decision: 'approved', gezien: gezienVan(t.purchases[0]) })
  assert.deepEqual([r.status, t.purchases[0].status, t.purchase_approvals.length, bewijzen.length], [409, 'pending', 0, 0])
})

test('twee goedkeurders na elkaar, en een collega die net voor was', async () => {
  const t = begin(); goedkeurders = [mail('vennoot'), mail('collega')]
  als('vennoot', true)
  assert.equal((await patch({ action: 'decide', decision: 'approved', gezien: gezienVan(t.purchases[0]) })).body.status, 'pending')
  als('collega', true)
  assert.equal((await patch({ action: 'decide', decision: 'approved', gezien: gezienVan(t.purchases[0]) })).body.status, 'approved')
  // De status sprong intussen op goedgekeurd: onze goedkeuring blijft staan en zet niets terug.
  const u = begin({}, { ervoor: (tabel, soort) => { if (tabel === 'purchases' && soort === 'update') u.purchases[0].status = 'approved' } }); goedkeurders = [mail('vennoot'), mail('collega')]
  const r = await patch({ action: 'decide', decision: 'approved', gezien: gezienVan(u.purchases[0]) })
  assert.deepEqual([r.status, r.body.status, u.purchases[0].status, u.purchase_approvals.length], [200, 'approved', 'approved', 1])
})

test('beslissen kan enkel zolang ze wacht', async () => {
  for (const status of ['concept', 'approved', 'rejected']) {
    const t = begin({ status }); als('vennoot', true)
    assert.equal((await patch({ action: 'decide', decision: 'rejected' })).status, 409, status)
    assert.equal(t.purchases[0].status, status)
  }
})

test('indienen: enkel een concept, enkel van jezelf', async () => {
  let t = begin({ status: 'concept' }); als('aanvrager')
  assert.equal((await patch({ action: 'submit' })).body.status, 'pending')
  for (const status of ['pending', 'approved', 'rejected', 'approved_under_threshold']) {
    t = begin({ status })
    assert.equal((await patch({ action: 'submit' })).status, 409, status)
    assert.equal(t.purchases[0].status, status)
  }
  t = begin({ status: 'concept' }); als('iemand')
  assert.equal((await patch({ action: 'submit' })).status, 403)
  assert.equal(t.purchases[0].status, 'concept')
  t = begin({ status: 'concept', needs_approval: false }); als('aanvrager')
  assert.equal((await patch({ action: 'submit' })).body.status, 'approved_under_threshold')
  assert.equal(bewijzen.length, 1)
})

test('aanpassen terwijl ze wacht: eerdere goedkeuringen vervallen; intussen goedgekeurd = niets aangepast', async () => {
  let t = begin(); als('aanvrager'); t.purchase_approvals.push({ id: 'a', purchase_id: ID, approver_email: mail('vennoot'), decision: 'approved' })
  const r = await pas({ ...aankoop(), amount_excl: 90 })
  assert.deepEqual([r.status, r.body.goedkeuringenVervallen, t.purchases[0].amount_excl, t.purchase_approvals.length], [200, true, 90, 0])
  t = begin({}, { ervoor: (tabel, soort) => { if (tabel === 'purchases' && soort === 'update') t.purchases[0].status = 'approved' } })
  assert.equal((await pas({ ...aankoop(), amount_excl: 8000 })).status, 409)
  assert.equal(t.purchases[0].amount_excl, 80)
})

test('toevoegen als kost: twee klikken tegelijk geven één kost', async () => {
  let t = begin({ status: 'approved' }); als('vennoot', true)
  const r = await Promise.all([patch({ action: 'add_cost' }), patch({ action: 'add_cost' })])
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 400])
  assert.equal(t.cost_entries.length, 1)
  assert.equal(t.purchases[0].cost_entry_id, t.cost_entries[0].id)
  assert.equal(r.find((x) => x.status === 200)!.body.cost_id, t.cost_entries[0].id)
  // Mislukt het bewaren van de kost, dan kan je opnieuw proberen.
  t = begin({ status: 'approved' }, { uniek: { cost_entries: () => 'vol' } }); t.cost_entries.push({ id: 'ander' })
  assert.equal((await patch({ action: 'add_cost' })).status, 400)
  assert.equal(t.purchases[0].cost_entry_id, null)
})

test('nieuwe aankoop: btw tussen 0 en 100', async () => {
  als('vennoot', true)
  const maak = async (vat: string) => {
    const t = begin(); t.purchases.length = 0
    const fd = new FormData(); fd.set('title', 'Camera'); fd.set('amount_excl', '50000'); fd.set('vat_pct', vat)
    const r = await lijst.POST(new Request('http://x.test', { method: 'POST', body: fd }) as any)
    return [r.status, t.purchases[0]?.status ?? null]
  }
  assert.deepEqual(await maak('-100'), [400, null])
  assert.deepEqual(await maak('150'), [400, null])
  for (const v of ['0', '6', '21', '']) assert.deepEqual(await maak(v), [200, 'pending'], v)
})

test('koppelen en projecten: wie vastzit enkel zijn bedrijf', async () => {
  let t = begin(); als('aanvrager'); t.opdrachten.push({ id: KAART, client_id: KLANT })
  assert.equal((await patch({ action: 'koppel', client_id: KLANT, opdracht_id: KAART })).status, 200)
  klantMag = kaartMag = false
  assert.equal((await patch({ action: 'koppel', client_id: KLANT, opdracht_id: KAART })).status, 200) // stond er al
  assert.equal((await patch({ action: 'koppel', client_id: null })).status, 200) // losmaken mag
  assert.equal((await patch({ action: 'koppel', client_id: KLANT })).status, 403)
  klantMag = true
  assert.equal((await patch({ action: 'koppel', client_id: KLANT, opdracht_id: KAART })).status, 403)
  assert.equal(t.purchases[0].client_id, null)

  t = begin(); t.clients.push({ id: KLANT, company_name: 'Voorbeeld' })
  t.opdrachten.push({ id: 'm', client_id: KLANT, merk: 'nextgenmedia' }, { id: 's', client_id: KLANT, merk: 'nextgensolutions' })
  const lees = async () => ((await (await projecten.GET({ nextUrl: new URL(`http://x.test/?client_id=${KLANT}`) } as any)).json()) as any).projecten.map((p: any) => p.id).sort()
  assert.deepEqual(await lees(), ['m', 's'])
  vast = 'nextgensolutions'
  assert.deepEqual(await lees(), ['s'])
  klantMag = false
  assert.deepEqual(await lees(), [])
})
