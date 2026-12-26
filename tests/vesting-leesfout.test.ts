// Tekenen, een certificaat maken en verwijderen in Vesting: enkel op volledige cijfers. Kan de app iets even niet lezen,
// dan zegt ze dat en verandert er niets. Ook: wie een aankoop goedkeurt, raadt de app nooit.
// Uitvoeren: npx tsx --test tests/vesting-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

console.error = () => {} // De mislukte lezingen komen anders allemaal in de uitvoer.
const mail = (n: string) => [n, 'voorbeeld.test'].join('@')
let db: any = null
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: 'u-marco', email: mail('marco') }) }
  if (req === '@/lib/agenda/akkoord-taken-server') return { metAkkoordTaken: (_s: any, h: any) => h }
  if (req === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }), leesInstellingenStrikt: async () => ({ werking: STANDAARD_WERKING }) }
  const uit = origineel.call(this, req, parent, isMain) as any
  return req === 'react' && !uit.cache ? { ...uit, cache: (f: unknown) => f } : uit
}
const { laadVestingData, akkoordVan } = require('../lib/vesting-data-server') as typeof import('../lib/vesting-data-server')
const tekenen = require('../app/api/admin/vesting/akkoord/route') as typeof import('../app/api/admin/vesting/akkoord/route')
const verwijderen = require('../app/api/admin/vesting/verwijderen/route') as typeof import('../app/api/admin/vesting/verwijderen/route')
const certificaat = require('../app/api/admin/vesting/certificaat/route') as typeof import('../app/api/admin/vesting/certificaat/route')
const oud = require('../app/api/admin/vesting/route') as typeof import('../app/api/admin/vesting/route')
const { aankoopRegels } = require('../lib/aankopen/goedkeuring-server') as typeof import('../lib/aankopen/goedkeuring-server')

const ID = '00000000-0000-4000-8000-000000000150', PNG = `data:image/png;base64,${'iVBORw0KGgo'.padEnd(400, 'A')}`
let faalt: string | null = null
function begin() {
  faalt = null
  const t: Record<string, any[]> = {
    app_settings: [{ key: 'vesting_vennoten', value: { marco: { user_ids: ['u-marco'] }, bram: { user_ids: ['u-bram'] }, chiara: { user_ids: ['u-chiara'] } } }],
    vesting_instellingen: [{ id: 1 }], vesting_revenue: [], vesting_contract_termijnen: [], vesting_certificaten: [], vesting_handtekeningen: [], vesting_wam: [], vesting_wam_termijnen: [], vesting_registraties: [],
    contracts: [], clients: [], invoices: [], invoice_costs: [], invoice_lines: [], recurring_invoices: [], recurring_invoice_months: [],
    vesting_contracten: [{ id: ID, nr: 'C-001', klant: 'Klant A', contract_id: null, ondertekend_op: '2026-12-20', handmatige_totaalwaarde: 5000, facturatiemodel: 'eenmalig', appointment_door_marco: true, closed_door_marco: true, status: 'actief', geschrapt_op: null }],
    vesting_kosten: [{ id: 'k1', vesting_contract_id: ID, soort: 'hosting', omschrijving: null, bedrag: 100, bewijs_pad: null }],
  }
  db = nepDatabank(t, { fout: (tabel, soort) => soort === 'select' && tabel === faalt && 'canceling statement due to statement timeout' })
  db.storage = { from: () => ({ remove: async () => ({ error: null }) }) }
  return t
}
const post = async (route: { POST: any }, body: unknown) => { const r = await route.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify(body) }) as any); return { status: r.status, body: await r.json() } }
const tekst = async () => akkoordVan(await laadVestingData(db), 'contract', ID)!.tekst
const LEZINGEN = ['app_settings', 'vesting_instellingen', 'vesting_contracten', 'vesting_kosten', 'vesting_registraties', 'vesting_wam', 'vesting_wam_termijnen', 'vesting_handtekeningen', 'contracts']

test('tekenen: zonder een van de lezingen komt er geen handtekening bij, daarna wel', async () => {
  const t = begin(), gezien = await tekst()
  for (const tabel of LEZINGEN) {
    faalt = tabel
    const r = await post(tekenen, { onderwerp: 'contract', onderwerp_id: ID, inhoud_tekst: gezien, handtekening: PNG })
    assert.equal(r.status, 500, `${tabel}: ${JSON.stringify(r.body)}`)
    assert.equal(t.vesting_handtekeningen.length, 0, tabel)
  }
  faalt = null
  assert.equal((await post(tekenen, { onderwerp: 'contract', onderwerp_id: ID, inhoud_tekst: gezien, handtekening: PNG })).status, 200)
  assert.deepEqual(t.vesting_handtekeningen.map((h) => [h.vennoot, h.inhoud_tekst === gezien]), [['marco', true]])
})

test('verwijderen en certificaat: zonder een van de lezingen blijft alles staan', async () => {
  const t = begin(), gezien = await tekst()
  for (const v of ['marco', 'bram', 'chiara']) t.vesting_handtekeningen.push({ id: `h-${v}`, onderwerp: 'contract', onderwerp_id: ID, vennoot: v, naam: v, getekend_op: '2026-12-21T10:00:00+00:00', inhoud_tekst: gezien, inhoud: {} })
  for (const tabel of LEZINGEN) {
    faalt = tabel
    for (const [naam, roep] of [
      ['verwijderen', () => post(verwijderen, { onderwerp: 'contract', id: ID, actie: 'verwijderen' })],
      ['certificaat', () => post(certificaat, { onderwerp: 'contract', id: ID })],
      ['oude weergave', async () => { const { NextRequest } = await import('next/server'); const r = await oud.DELETE(new NextRequest(`http://x.test?resource=contract&id=${ID}`, { method: 'DELETE' })); return { status: r.status } }],
    ] as [string, () => Promise<{ status: number }>][]) assert.ok((await roep()).status >= 400, `${naam} ${tabel}`)
    assert.deepEqual([t.vesting_contracten.length, t.vesting_contracten[0].geschrapt_op, t.vesting_kosten.length, t.vesting_certificaten.length], [1, null, 1, 0], tabel)
  }
  faalt = null
  // Door alle drie getekend: ze verdwijnt nooit echt, ze wordt geschrapt.
  assert.equal((await post(verwijderen, { onderwerp: 'contract', id: ID, actie: 'verwijderen' })).body.uitkomst, 'geschrapt')
  assert.equal(t.vesting_contracten.length, 1)
})

test('aankoop bewaren of goedkeuren: kan de app de rol of het dossier niet lezen, dan kiest ze geen goedkeurder', async () => {
  begin()
  Object.assign(db, { auth: { admin: { getUserById: async (id: string) => ({ data: { user: { id, email: mail(id) } } }) } } })
  await db.from('user_roles').insert({ user_id: 'baas', role: 'admin' })
  await db.from('personeel').insert({ auth_user_id: 'medewerker', een_op_een_door: 'vennoot', verlof_goedkeurder: null })
  const wie = { userId: 'medewerker', email: mail('medewerker') }
  assert.deepEqual((await aankoopRegels(db, wie, { streng: true })).goedkeurders, [mail('vennoot')])
  for (const tabel of ['user_roles', 'personeel']) { faalt = tabel; await assert.rejects(aankoopRegels(db, wie, { streng: true }), /timeout/, tabel) }
})
