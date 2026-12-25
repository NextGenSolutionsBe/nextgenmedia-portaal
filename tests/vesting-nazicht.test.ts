// Vesting: certificaat bij tegelijk tekenen, een getekende kaart die nooit echt verdwijnt,
// één factuur per termijn, handtekeningen boven de 1000 rijen en de WAM-drempel op de cent.
// Uitvoeren: npx tsx --test tests/vesting-nazicht.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { STANDAARD_INSTELLINGEN as I, berekenWam, type WamRij, type WamTermijn } from '../lib/vesting'
import { isLaatsteTekenaar } from '../lib/vesting-akkoord'
import { certificaatNummer } from '../lib/vesting-certificaat-nummer'

let db: any = null
let kaart: any = null
let gemaakt = 0
let ik = 'u-marco'
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: ik, email: null }) }
  if (req === '@/lib/agenda/akkoord-taken-server') return { metAkkoordTaken: (_s: any, h: any) => h }
  if (req === '@/lib/vesting-certificaat-server') return { zorgVoorCertificaat: async () => { gemaakt++; return { nummer: 'VC-1', mail_status: 'verstuurd' } } }
  if (req === '@/lib/vesting-data-server') return { laadVestingData: async () => ({ vennoten: Object.fromEntries(['marco', 'bram', 'chiara'].map((v) => [v, { naam: v, user_ids: [`u-${v}`] }])) }), akkoordVan: () => kaart }
  return origineel.call(this, req, parent, isMain)
}
const vesting = require('../app/api/admin/vesting/route') as typeof import('../app/api/admin/vesting/route')
const akkoord = require('../app/api/admin/vesting/akkoord/route') as typeof import('../app/api/admin/vesting/akkoord/route')

const ID = '00000000-0000-4000-8000-000000000001'
const wam = (x: Partial<WamRij> = {}) => ({ id: 'w', nr: 'CW-1', klant: 'Voorbeeld', status: 'actief', betalingen_op_schema: true, contractwaarde: 0, ...x }) as unknown as WamRij
const termijnen = (...bedragen: number[]) => bedragen.map((b, i) => ({ id: `t${i}`, wam_id: 'w', volgnr: i + 1, periode: '2026-11', factuurdatum: '2026-11-01', bedrag_excl: b, btw_pct: 21, status: 'betaald', betaald_op: '2026-11-02', invoice_id: null })) as unknown as WamTermijn[]

test('WAM: betalingen die samen precies 5.000 zijn, geven 1%', () => {
  const r = (...b: number[]) => { const x = berekenWam([wam()], [], I, termijnen(...b)); return [x.voorlopig, x.volgendeDrempel] }
  assert.deepEqual(r(2435.72, 1666.67, 897.61), [0.01, 10000])
  assert.deepEqual(r(4999.99), [0, 5000])
  assert.deepEqual(r(5000), [0.01, 10000])
  assert.deepEqual(r(60000), [0.05, null])
})

test('certificaat: enkel wie het laatst tekende, en pas als alle drie tekenden', () => {
  const h = (vennoot: string, s: number) => ({ vennoot, getekend_op: `2026-12-01T10:00:0${s}.000Z` })
  assert.equal(isLaatsteTekenaar([h('marco', 1), h('bram', 2)], 'bram'), false)
  const alle = [h('chiara', 3), h('marco', 1), h('bram', 2)]
  assert.deepEqual((['marco', 'bram', 'chiara'] as const).map((v) => isLaatsteTekenaar(alle, v)), [false, false, true])
  // Op hetzelfde moment: toch precies één.
  const gelijk = [h('marco', 1), h('bram', 2), h('chiara', 2)]
  assert.equal((['marco', 'bram', 'chiara'] as const).filter((v) => isLaatsteTekenaar(gelijk, v)).length, 1)
})

test('certificaatnummer: per kaart anders, ook bij precies dezelfde cijfers', () => {
  assert.notEqual(certificaatNummer('inkomst', 'a', '{"x":1}'), certificaatNummer('inkomst', 'b', '{"x":1}'))
  assert.equal(certificaatNummer('inkomst', 'a', '{"x":1}'), certificaatNummer('inkomst', 'a', '{"x":1}'))
  assert.match(certificaatNummer('kost', 'a', 'x'), /^VC-[0-9A-F]{10}$/)
})

test('de tweede en de derde tekenen tegelijk: precies één certificaat', async () => {
  const t: Record<string, any[]> = { vesting_handtekeningen: [{ id: '1', onderwerp: 'kost', onderwerp_id: ID, vennoot: 'marco', inhoud_tekst: 'tekst', getekend_op: '2026-12-01T10:00:00.000Z' }] }
  const collega = { id: '2', onderwerp: 'kost', onderwerp_id: ID, vennoot: 'bram', inhoud_tekst: 'tekst', getekend_op: '2026-12-01T10:00:01.000Z' }
  // Bram bewaart net voor Chiara: haar tellen van vooraf zegt nog 1.
  db = nepDatabank(t, { ervoor: (tabel, soort, rij) => { if (tabel === 'vesting_handtekeningen' && soort === 'insert') { t.vesting_handtekeningen.push(collega); rij!.getekend_op = '2026-12-01T10:00:02.000Z' } } })
  kaart = { tekst: 'tekst', inhoud: { soort: 'kost', omschrijving: 'x', bedrag: 1 }, stand: { getekend: 1, per: { chiara: { stand: 'open' } } } }
  ik = 'u-chiara'; gemaakt = 0
  const PNG = `data:image/png;base64,${'iVBORw0KGgo'.padEnd(400, 'A')}`
  const r = await akkoord.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify({ onderwerp: 'kost', onderwerp_id: ID, inhoud_tekst: 'tekst', handtekening: PNG }) }) as any)
  const j = await r.json() as any
  assert.equal(r.status, 200, JSON.stringify(j))
  assert.deepEqual([gemaakt, j.certificaat?.nummer], [1, 'VC-1'])
})

const weg = async (resource: string) => (await vesting.DELETE({ nextUrl: new URL(`http://x.test/?resource=${resource}&id=${ID}`), headers: new Headers() } as any)).status

test('een kaart die alle drie ooit tekenden, verdwijnt nooit echt', async () => {
  for (const [resource, tabel] of [['contract', 'vesting_contracten'], ['wam', 'vesting_wam']]) {
    const t: Record<string, any[]> = { [tabel]: [{ id: ID }] }
    db = nepDatabank(t)
    kaart = { stand: { laatsteVolledig: { tekst: 'x', op: 'y' } } }
    assert.equal(await weg(resource), 409)
    assert.equal(t[tabel].length, 1)
    kaart = { stand: { laatsteVolledig: null } }
    assert.equal(await weg(resource), 200)
    assert.equal(t[tabel].length, 0)
  }
})

test('twee keer Factuur maken op dezelfde termijn: één factuur', async () => {
  const t: Record<string, any[]> = {
    vesting_wam_termijnen: [{ id: ID, wam_id: 'w', volgnr: 1, periode: '2026-12', factuurdatum: '2026-12-31', bedrag_excl: 100, btw_pct: 21, status: 'gepland', invoice_id: null }],
    vesting_wam: [{ id: 'w', nr: 'CW-1', klant: 'Voorbeeld', client_id: null }], invoices: [],
  }
  db = nepDatabank(t, { uniek: { invoices: (r) => (['geannuleerd', 'gecrediteerd'].includes(r.status) ? null : r.voorstel_sleutel ?? null) } })
  const maak = async () => { const r = await vesting.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify({ resource: 'termijn', action: 'factuur', id: ID }) }) as any); return { status: r.status, body: await r.json() as any } }
  const r = await Promise.all([maak(), maak()])
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 400])
  assert.equal(r.find((x) => x.status === 400)!.body.error, 'Voor deze termijn bestaat al een factuur.')
  assert.equal(t.invoices.length, 1)
  assert.equal(t.vesting_wam_termijnen[0].invoice_id, t.invoices[0].id)
})
