// De filter van het logboek toont elke actiegroep, ook van regels die lang geleden zijn (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/logboek-groepen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { LOGBOEK_ENKEL_HOOFDBEHEERDERS } from '../lib/instellingen/model'

// Eén oude offerte en één oude vestingregel, daarna meer regels dan de databank in één keer teruggeeft (1000).
const regels = [
  { id: '1', action: 'offerte.nieuw', created_at: '2026-06-01' }, { id: '2', action: 'vesting.akkoord', created_at: '2026-06-02' },
  ...Array.from({ length: 1500 }, (_, i) => ({ id: `r${i}`, action: i % 2 ? 'contract.nieuw' : 'client.bewaard', created_at: '2026-12-01' })),
]
let isAdmin = true, metFunctie = true
let gevraagd: unknown[] = []
const db = {
  // Wat de functie logboek_groepen in de databank doet.
  rpc: async (naam: string, a: { p_verborgen: string[] }) => {
    gevraagd.push([naam, a])
    if (!metFunctie) return { data: null, error: { message: `Could not find the function public.${naam} in the schema cache` } }
    return { data: [...new Set(regels.filter((r) => !a.p_verborgen.some((p) => r.action.startsWith(p))).map((r) => r.action.split('.')[0]))].reverse(), error: null }
  },
  from: () => {
    let rijen = [...regels].reverse(), van = 0, tot = 999
    const q: any = {
      select: () => q, order: () => q,
      not: (k: 'action', _op: string, p: string) => { rijen = rijen.filter((r) => !r[k].startsWith(p.slice(0, -1))); return q },
      like: (k: 'action', p: string) => { rijen = rijen.filter((r) => r[k].startsWith(p.slice(0, -1))); return q },
      limit: (n: number) => { tot = Math.min(n, 1000) - 1; return q }, range: (a: number, b: number) => { van = a; tot = b; return q },
      then: (ok: any, nok: any) => Promise.resolve({ data: rijen.slice(van, tot + 1), count: rijen.length, error: null }).then(ok, nok),
    }
    return q
  },
}
const M = Module as any, oud = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db }
  if (req === '@/lib/instellingen/api') return { eisBeheer: async () => ({ ok: true, persoon: { isAdmin } }), schoonMetadata: (m: unknown) => m }
  return oud.call(this, req, ...rest)
}
const { GET } = require('../app/api/admin/instellingen/logboek/route') as typeof import('../app/api/admin/instellingen/logboek/route')
const lees = async (q = '') => { gevraagd = []; return (await GET(new NextRequest(`https://app.test/api/admin/instellingen/logboek${q}`))).json() }

test('elke groep uit het hele logboek, alfabetisch', async () => {
  isAdmin = true; metFunctie = true
  const j = await lees()
  assert.deepEqual(j.groepen, ['client', 'contract', 'offerte', 'vesting'])
  assert.deepEqual(gevraagd, [['logboek_groepen', { p_verborgen: [] }]])
  assert.equal(j.rijen.length, 50)
  assert.equal(j.totaal, regels.length)
  assert.deepEqual((await lees('?actie=offerte')).rijen.map((r: { id: string }) => r.id), ['1'])
})

test('een beheerder ziet de groepen van de zaakvoerders niet', async () => {
  isAdmin = false; metFunctie = true
  const j = await lees()
  assert.deepEqual(j.groepen, ['client', 'contract', 'offerte'])
  assert.deepEqual(gevraagd, [['logboek_groepen', { p_verborgen: [...LOGBOEK_ENKEL_HOOFDBEHEERDERS] }]])
  assert.equal(j.totaal, regels.length - 1)
})

test('staat de functie nog niet in de databank, dan werkt het logboek zoals vroeger', async () => {
  metFunctie = false
  for (isAdmin of [true, false]) {
    const j = await lees()
    assert.deepEqual(j.groepen, ['client', 'contract'])
    assert.equal(j.rijen.length, 50)
  }
})
