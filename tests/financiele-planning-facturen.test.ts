/**
 * Omzet van de BV factuur per factuur (24 dec 2026): wat vóór de eerste factuur
 * via Peppol uit de oude boekhouding kwam telt niet vanzelf, zelf ingevoerde
 * facturen wel, en nog te factureren altijd.
 * Draaien: npx tsx tests/financiele-planning-facturen.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { teltVoorBv, leesHandFactuur, handNaarFactuur, sorteerFacturen, type PlanFactuur } from '../lib/financieel/planning/detail'
import { nepBank, type NepBank } from './hulp-nepbank'

const START = '2026-12-21T15:56:19.843+00:00'

test('gefactureerd vóór de eerste Peppol-factuur telt niet, erna wel', () => {
  assert.equal(teltVoorBv({ gefactureerd: true, peppol: false, verstuurd_op: '2026-12-01T18:31:29Z' }, START), false)
  assert.equal(teltVoorBv({ gefactureerd: true, peppol: false, verstuurd_op: '2026-12-22T09:00:00Z' }, START), true)
  // Zonder moment van versturen: niet (kwam niet aantoonbaar uit de app).
  assert.equal(teltVoorBv({ gefactureerd: true, peppol: false, verstuurd_op: null }, START), false)
})

test('via Peppol telt altijd, ook als het item net vóór de verzending gemarkeerd werd', () => {
  assert.equal(teltVoorBv({ gefactureerd: true, peppol: true, verstuurd_op: '2026-12-21T15:55:00Z' }, START), true)
})

test('nog te factureren telt altijd, ook uit een vroegere maand', () => {
  assert.equal(teltVoorBv({ gefactureerd: false, peppol: false, verstuurd_op: null }, START), true)
})

test('nog geen enkele Peppol-factuur: alles telt zoals in Financiën', () => {
  assert.equal(teltVoorBv({ gefactureerd: true, peppol: false, verstuurd_op: '2026-10-01T08:00:00Z' }, null), true)
})

test('zelf ingevoerde factuur nakijken', () => {
  const ok = leesHandFactuur({ factuurnummer: ' 2027-0012 ', factuurdatum: '2026-12-01', klant: '  Bakkerij  Peeters ', omschrijving: '', bedrag_excl: 979, btw_pct: 21 })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.waarde.factuurnummer, '2027-0012')
    assert.equal(ok.waarde.klant, 'Bakkerij Peeters')
    assert.equal(ok.waarde.omschrijving, null)
  }
  assert.equal(leesHandFactuur({ factuurdatum: '2026-12-01', bedrag_excl: 10 }).ok, false)
  assert.equal(leesHandFactuur({ factuurnummer: 'x', factuurdatum: '2026-02-30', bedrag_excl: 10 }).ok, false)
  assert.equal(leesHandFactuur({ factuurnummer: 'x', factuurdatum: '2026-12-01', bedrag_excl: 0 }).ok, false)
  assert.equal(leesHandFactuur({ factuurnummer: 'x', factuurdatum: '2026-12-01', bedrag_excl: 10, btw_pct: 19 }).ok, false)
  // Creditnota mag, en een bedrag als tekst met komma ook.
  const cn = leesHandFactuur({ factuurnummer: 'CN-1', factuurdatum: '2026-12-01', bedrag_excl: '-1.234,50', btw_pct: 21 })
  assert.ok(cn.ok && cn.waarde.bedrag_excl === -1234.5)
})

test('zelf ingevoerd telt als gefactureerd in de maand van de factuurdatum, met de btw', () => {
  const f = handNaarFactuur({ id: 'a', factuurnummer: '2027-0012', factuurdatum: '2026-11-30', klant: 'X', omschrijving: null, bedrag_excl: 979, btw_pct: 21 })
  assert.equal(f.maand, '2026-11')
  assert.equal(f.gefactureerd, true)
  assert.equal(f.via, 'hand')
  assert.equal(f.btw, 205.59)
  assert.equal(f.btwPct, 21)
})

test('volgorde: op datum, dan op nummer (2027-0009 voor 2027-0010)', () => {
  const f = (nummer: string, datum: string | null, maand = '2026-12'): PlanFactuur => ({ bron: 'hand', via: 'hand', id: nummer, maand, datum, client_id: null, klant: null, omschrijving: '', nummer, bedrag: 1, btw: 0, gefactureerd: true })
  const uit = sorteerFacturen([f('2027-0010', '2026-12-01'), f('2027-0009', '2026-12-01'), f('reeks', null, '2026-11'), f('2027-0001', '2026-11-05')])
  assert.deepEqual(uit.map((x) => x.nummer), ['2027-0001', 'reeks', '2027-0009', '2027-0010'])
})

test('kan de app niet nakijken of het nummer al ergens staat, dan komt de factuur er niet bij', async () => {
  let bank: NepBank, ingevoerd: Record<string, unknown>[] = []
  // Zoals de databank: een nieuwe rij komt terug met haar id.
  const admin = { from: (t: string) => Object.assign(bank.from(t), { insert: (d: Record<string, unknown>) => { ingevoerd.push(d); return { select: () => ({ single: async () => ({ data: { id: 'h1', ...d }, error: null }) }) } } }) }
  const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
  M._load = function (req: string, ...rest: unknown[]) { return req === 'server-only' ? {} : req === '@/lib/supabase/server' ? { createAdminSupabaseClient: () => admin } : origineel.call(this, req, ...rest) }
  const { bewaarHandFactuur } = await import('../lib/financieel/planning/server')
  const bewaar = (rijen: Record<string, Record<string, unknown>[]>, fouten = {}) => {
    ingevoerd = []
    bank = nepBank({ factuur_peppol: [{ status: 'verstuurd', invoice_id: 'f1', verstuurd_op: START }], ...rijen }, fouten)
    return bewaarHandFactuur(null, { factuurnummer: '2027-0018', factuurdatum: '2026-12-22', klant: 'X', bedrag_excl: 979, btw_pct: 21 }, { id: 'u', email: null })
  }
  // Vertrok ze uit de app of staat ze al in de lijst, dan zou ze twee keer meetellen.
  const inApp = { invoices: [{ id: 'f2', extern_factuurnummer: '2027-0018', status: 'verstuurd', sent_at: '2026-12-22T09:00:00Z' }] }
  await assert.rejects(bewaar(inApp), /vertrok al uit de app/)
  await assert.rejects(bewaar({ financiele_planning_facturen: [{ id: 'h0', factuurnummer: '2027-0018' }] }), /staat al in de lijst/)
  for (const tabel of ['factuur_peppol', 'invoices', 'recurring_invoice_months', 'financiele_planning_facturen']) {
    await assert.rejects(bewaar(inApp, { [tabel]: { message: 'canceling statement due to statement timeout' } }), /statement timeout/, tabel)
    assert.deepEqual(ingevoerd, [], tabel)
  }
  assert.equal((await bewaar({})).id, 'h1')
  assert.equal(ingevoerd.length, 1)
})
