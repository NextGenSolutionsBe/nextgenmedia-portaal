/**
 * Een factuur van een contract dat nog niet getekend is, komt nooit op een andere factuur terecht: niet als voorstel bij
 * Bundelen, en de server weigert ze ook. Gewerkte uren en facturen van een getekend contract kunnen wel samen.
 * En: is de instelling van de mail-opvolging niet te lezen, dan is dat een gewone fout en valt er geen server om.
 * Draaien: npx tsx --test tests/bundel-handtekening.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import { db, leegDb, type Rij } from './hulp-postgrest'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'

const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === 'next/cache') return { revalidatePath: () => undefined }
  // Of de factuur zelf bij Te factureren staat, is hier de status: uren en getekende contracten wel, de rest wacht.
  if (n === '@/lib/facturatie/item-server') return { laadFactuurItem: async (_a: unknown, sleutel: string) => ({ status: 200, body: { status: String(sleutel).includes(WACHT) ? 'wacht_op_contract' : 'te_versturen' } }) }
  if (n === '@/lib/facturen/nummer-vertrokken') return { alVertrokken: async () => new Map() }
  return laad.call(this, n, ...r)
}
const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const KLANT = uuid(1), GETEKEND = uuid(2), OPEN = uuid(3), WEG = uuid(4), UREN = uuid(10), GEWOON = uuid(11), WACHT = uuid(12), VERVALLEN = uuid(13), MAAND = uuid(14), REEKS = uuid(20)
const { bundelStand, bundel } = require('../lib/facturen/bundel-server') as typeof import('../lib/facturen/bundel-server')
const admin: any = createClient('https://databank.invalid', 'test', { auth: { persistSession: false } })
const factuur = (id: string, contract_id: string | null, d: Rij = {}): Rij => ({ id, client_id: KLANT, contract_id, bedrijf: 'nextgenmedia', status: 'te_versturen', gebundeld_in: null, wacht_op: null, invoice_date: '2026-12-31', description: `Factuur ${id.slice(-2)}`, amount_excl: 100, vat_pct: 21, voorstel_sleutel: null, ...d })

beforeEach(() => {
  leegDb(); console.error = () => {}
  Object.assign(db.tabellen, {
    contracts: [{ id: GETEKEND, title: 'Getekend', status: 'signed' }, { id: OPEN, title: 'Open', status: 'sent' }, { id: WEG, title: 'Ging niet door', status: 'declined' }],
    invoices: [factuur(UREN, OPEN, { voorstel_sleutel: 'uren:kaart:2026-12' }), factuur(GEWOON, GETEKEND), factuur(WACHT, OPEN, { amount_excl: 979 }), factuur(VERVALLEN, WEG)],
    invoice_lines: [], recurring_invoices: [], recurring_invoice_months: [],
  })
})

test('Bundelen stelt nooit een factuur voor die nog op een handtekening wacht', async () => {
  const s = (await bundelStand(admin, UREN))!
  assert.equal(s.kan, true)
  assert.deepEqual(s.kandidaten.map((k) => k.id), [GEWOON])
  assert.equal(s.anders, 0)
  // Vanaf een factuur van een getekend contract: de uren mogen erbij, het niet-getekende contract niet.
  assert.deepEqual((await bundelStand(admin, GEWOON))!.kandidaten.map((k) => k.id), [UREN])
  // Getekend: dan kan ze er wel bij.
  db.tabellen.contracts[1].status = 'signed'
  assert.deepEqual((await bundelStand(admin, UREN))!.kandidaten.map((k) => k.id).sort(), [GEWOON, WACHT])
})

test('ook niet als de maandfactuur haar contract enkel via de reeks heeft', async () => {
  db.tabellen.invoices.push(factuur(MAAND, null))
  db.tabellen.recurring_invoices = [{ id: REEKS, contract_id: OPEN }]
  db.tabellen.recurring_invoice_months = [{ id: 'm', recurring_id: REEKS, month: '2026-12', invoice_id: MAAND }]
  const los = uuid(15)
  db.tabellen.invoices.push(factuur(los, null))
  assert.deepEqual((await bundelStand(admin, los))!.kandidaten.map((k) => k.id).sort(), [UREN, GEWOON])
  db.tabellen.recurring_invoices[0].contract_id = GETEKEND
  assert.deepEqual((await bundelStand(admin, los))!.kandidaten.map((k) => k.id).sort(), [UREN, GEWOON, MAAND])
})

test('de server weigert ze ook, en verandert dan niets', async () => {
  for (const id of [WACHT, VERVALLEN]) await assert.rejects(bundel(admin, { hoofd: UREN, andere: [GEWOON, id], titel: null, door: null }), /niet getekend/)
  await assert.rejects(bundel(admin, { hoofd: WACHT, andere: [GEWOON], titel: null, door: null }), /niet bij Te factureren/)
  assert.deepEqual(db.geschreven, [])
})

test('niet te lezen welk contract getekend is: een fout, nooit "alles mag samen"', async () => {
  db.leesfout = (tabel) => (tabel === 'contracts' ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)
  await assert.rejects(bundelStand(admin, UREN))
  await assert.rejects(bundel(admin, { hoofd: UREN, andere: [WACHT], titel: null, door: null }))
  assert.deepEqual(db.geschreven, [])
})

test('een oude factuur zonder regels krijgt er één, ook als twee mensen op hetzelfde moment samenvoegen', async () => {
  db.uniek.invoice_lines = [['id']]
  const los = uuid(16)
  db.tabellen.invoices.push(factuur(los, GETEKEND))
  db.tabellen.invoice_lines = [GEWOON, UREN].map((invoice_id) => ({ id: `r-${invoice_id}`, invoice_id, volgnr: 1, omschrijving: 'Werk', aantal: 1, prijs_excl: 100, btw_pct: 21 }))
  await Promise.allSettled([bundel(admin, { hoofd: los, andere: [GEWOON], titel: null, door: null }), bundel(admin, { hoofd: los, andere: [UREN], titel: null, door: null })])
  assert.deepEqual(db.tabellen.invoice_lines.filter((r) => r.invoice_id === los).map((r) => Number(r.prijs_excl)), [Number(factuur(los, null).amount_excl)])
  // Een andere fout bij het bewaren blijft een fout: er wordt dan niets samengevoegd.
  db.tabellen.invoice_lines = db.tabellen.invoice_lines.filter((r) => r.invoice_id !== los)
  db.weiger = (tabel) => (tabel === 'invoice_lines' ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)
  const voor = (db.tabellen.factuur_bundel ?? []).length
  await assert.rejects(bundel(admin, { hoofd: los, andere: [GEWOON], titel: null, door: null }))
  assert.equal((db.tabellen.factuur_bundel ?? []).length, voor)
})

test('mail-opvolging: de instelling niet te lezen geeft een gewone fout, geen vergeten belofte', async () => {
  const { laadOpvolgingen } = require('../lib/mail-opvolging/server') as typeof import('../lib/mail-opvolging/server')
  const los: unknown[] = []
  const vang = (e: unknown) => { los.push(e) }
  process.on('unhandledRejection', vang)
  try {
    db.tabellen.opdrachten = [{ id: uuid(30), client_id: KLANT, status: 'open', updated_at: '2026-12-20T10:00:00Z', created_at: '2026-12-01T10:00:00Z' }]
    for (const stuk of [['app_settings'], ['app_settings', 'mail_berichten', 'offertes']]) {
      db.leesfout = (tabel) => (stuk.includes(tabel) ? { code: '57014', message: 'canceling statement due to statement timeout' } : null)
      await assert.rejects(laadOpvolgingen(admin))
      await new Promise((r) => setTimeout(r, 50))
    }
    assert.deepEqual(los, [])
    db.leesfout = null
    assert.equal((await laadOpvolgingen(admin)).length, 1)
  } finally { process.off('unhandledRejection', vang) }
})
