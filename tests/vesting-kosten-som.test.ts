// Kosten bij een vestingcontract: de som op het contract klopt altijd, ook als een lezing of het bewaren van de som mislukt.
// Uitvoeren: npx tsx --test tests/vesting-kosten-som.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-nep-databank'

const C = '11111111-1111-4111-8111-111111111111', L = '22222222-2222-4222-8222-222222222222'
let db: ReturnType<typeof nepDatabank>
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: 'u', email: 'u' }) }
  if (req === '@/lib/agenda/akkoord-taken-server') return { metAkkoordTaken: (_s: unknown, h: unknown) => h }
  return origineel.call(this, req, parent, isMain)
}
const route = require('../app/api/admin/vesting/kosten/route') as any
/** `stuk(tabel, soort, hoeveelste)` = deze vraag mislukt. */
const begin = (stuk: (t: string, s: string, n: number) => boolean = () => false) => {
  const n: Record<string, number> = {}
  db = nepDatabank({ vesting_contracten: [{ id: C, klant: 'Proef', nr: 'C-1', uitgesloten_kosten: 2000 }], vesting_kosten: [{ id: L, vesting_contract_id: C, soort: 'andere', omschrijving: 'x', bedrag: 2000, verantwoording: null }] },
    { fout: (v) => { const k = `${v.tabel}:${v.soort}`; n[k] = (n[k] ?? 0) + 1; return stuk(v.tabel, v.soort, n[k]) ? 'databank druk' : null } })
}
const som = () => db.tabellen.vesting_contracten[0].uitgesloten_kosten
const lijnen = () => db.tabellen.vesting_kosten.length
const vraag = async (m: 'POST' | 'PATCH' | 'DELETE', body: object | null, q = '') => {
  const url = `http://x.test/a${q}`, r = new Request(url, { method: m, ...(body ? { body: JSON.stringify(body) } : {}) }) as any
  r.nextUrl = new URL(url)
  const a = await route[m](r); return { status: a.status, j: (await a.json()) as any }
}
const nieuw = { vesting_contract_id: C, soort: 'andere', bedrag: 500 }

test('toevoegen, aanpassen en weghalen: de som volgt', async () => {
  begin()
  assert.equal((await vraag('POST', nieuw)).status, 200); assert.equal(som(), 2500)
  assert.equal((await vraag('PATCH', { id: L, bedrag: 1000 })).status, 200); assert.equal(som(), 1500)
  assert.equal((await vraag('DELETE', null, `?id=${L}`)).status, 200); assert.equal(som(), 500)
})

test('kunnen we de lijnen vooraf niet lezen, dan verandert er niets', async () => {
  for (const m of ['POST', 'DELETE'] as const) {
    // Bij weghalen is de eerste lezing die van de lijn zelf.
    begin((t, s, n) => t === 'vesting_kosten' && s === 'select' && n >= (m === 'DELETE' ? 2 : 1))
    const a = await vraag(m, m === 'POST' ? nieuw : null, m === 'POST' ? '' : `?id=${L}`)
    assert.equal(a.status, 500); assert.equal(lijnen(), 1); assert.equal(som(), 2000)
  }
})

test('mislukt enkel het herlezen na het bewaren, dan klopt de som toch', async () => {
  begin((t, s, n) => t === 'vesting_kosten' && s === 'select' && n >= 2)
  assert.equal((await vraag('POST', nieuw)).status, 200); assert.equal(som(), 2500)
  begin((t, s, n) => t === 'vesting_kosten' && s === 'select' && n >= 3)
  assert.equal((await vraag('PATCH', { id: L, bedrag: 750 })).status, 200); assert.equal(som(), 750)
  begin((t, s, n) => t === 'vesting_kosten' && s === 'select' && n >= 3)
  assert.equal((await vraag('DELETE', null, `?id=${L}`)).status, 200); assert.equal(som(), 0)
})

test('de som bewaren: één herkansing, daarna een waarschuwing in plaats van een fout (de kost staat er al)', async () => {
  begin((t, s, n) => t === 'vesting_contracten' && s === 'update' && n === 1)
  let a = await vraag('POST', nieuw); assert.equal(a.status, 200); assert.equal(a.j.waarschuwing, undefined); assert.equal(som(), 2500)
  begin((t, s) => t === 'vesting_contracten' && s === 'update')
  a = await vraag('POST', nieuw); assert.equal(a.status, 200); assert.match(a.j.waarschuwing, /nog niet bijgewerkt/); assert.equal(lijnen(), 2); assert.equal(som(), 2000)
})
