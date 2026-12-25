// Facturen uit het contract terwijl de databank hapert: geen factuur zonder haar nagekeken omschrijving, geen half plan
// zonder dat iemand het ziet, en geen verkeerde btw.
// Uitvoeren: npx tsx --test tests/contract-plan-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-databank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

console.error = () => {}
delete process.env.ANTHROPIC_API_KEY // Zonder AI: het plan komt uit de gegevens van het contract.
const NEP: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => null },
  '@/lib/audit': { logAudit: async () => undefined }, '@/lib/contract-audit': { logContractEvent: async () => undefined },
  '@/lib/sales/doorverwijzing-server': { cadeauNaTekenen: async () => 0 },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const vorige = M._load
M._load = function (req, ouder, main) { return req in NEP ? NEP[req] : vorige.call(this, req, ouder, main) }
const { voegFacturenToe, planFacturenUitContract, planNaOndertekening } = require('../lib/facturatie/contract-plan-server') as typeof import('../lib/facturatie/contract-plan-server')

let t: Record<string, any[]>
let mis: string | null
/** De hoeveelste vraag van deze soort mislukt (vanaf 1). */
let keer: number
const admin = () => {
  let n = 0
  return nepDatabank(t, {
    uniek: { invoices: (r) => r.voorstel_sleutel ?? null },
    fout: (tabel, soort, kolommen) => (mis === `${tabel}.${soort}` || mis === `${tabel}.${soort}.${kolommen}`) && ++n === keer && 'canceling statement due to statement timeout',
  }) as any
}
beforeEach(() => {
  mis = null; keer = 1
  t = {
    contracts: [{ id: 'c1', title: 'Social media 2027', status: 'signed', signed_at: '2026-12-20T10:00:00Z', client_id: 'k1', start_date: '2027-01-01', invoice_frequency: 'maandelijks', expected_invoice_count: 3, expected_invoice_amount_excl: 500 }],
    clients: [{ id: 'k1', company_name: 'Bakkerij', btw_nummer: 'NL123456789B01' }],
    invoices: [], invoice_lines: [], contract_facturatie_log: [],
  }
})
const factuur = (maand: string) => ({ sleutel: maand, periode: maand, datum: `${maand}-28`, titel: `Beheer ${maand}`, omschrijving: `Nagekeken tekst ${maand}`, bedrag: 500, btw: 21, eenheid: 'maand', post: 0 })
/** Elke factuur met de omschrijvingen van haar regels. */
const stand = () => t.invoices.map((f) => [f.periode, t.invoice_lines.filter((r) => r.invoice_id === f.id).map((r) => r.omschrijving)])

test('slim invullen: komt een omschrijving er niet bij, dan staat dat er, en nog eens klikken maakt alles volledig', async () => {
  const gekozen = ['2027-01', '2027-02', '2027-03'].map(factuur)
  mis = 'invoice_lines.insert'; keer = 2
  await assert.rejects(voegFacturenToe(admin(), 'c1', gekozen), /omschrijving kon niet bewaard worden\. 1 van de 3 facturen staan er al\./)
  assert.deepEqual(stand(), [['2027-01', ['Nagekeken tekst 2027-01']]])
  mis = null
  assert.deepEqual(await voegFacturenToe(admin(), 'c1', gekozen), { toegevoegd: 2, overgeslagen: 1 })
  assert.deepEqual(stand(), gekozen.map((f) => [f.periode, [f.omschrijving]]))
})

test('automatisch plannen stopt niet halverwege: alle facturen staan er en de tijdlijn zegt wat ontbreekt', async () => {
  mis = 'invoice_lines.insert'; keer = 2
  const r = await planFacturenUitContract(admin(), 'c1')
  assert.equal(r.status, 'gepland')
  assert.deepEqual(stand().map(([, regels]) => regels.length), [1, 0, 1])
  const [log] = t.contract_facturatie_log
  assert.equal(log.sync_status, 'ok')
  assert.ok(log.details.opmerkingen.some((o: string) => o.startsWith(`De omschrijving van "${t.invoices[1].description}"`)))
})

test('automatisch plannen: komt één factuur er niet bij, dan de andere wel, met de titel in de tijdlijn', async () => {
  mis = 'invoices.insert'; keer = 2
  assert.equal((await planFacturenUitContract(admin(), 'c1') as any).aantal, 2)
  assert.deepEqual(t.invoices.map((f) => f.voorstel_sleutel), ['c1:2027-01', 'c1:2027-03'])
  assert.ok(t.contract_facturatie_log[0].details.opmerkingen.some((o: string) => /februari 2027.* kon niet toegevoegd worden/.test(o)))
})

test('automatisch plannen: lukt de eerste factuur al niet, dan staat er niets en maakt een nieuwe poging alles', async () => {
  mis = 'invoices.insert'
  await planNaOndertekening(admin(), 'c1')
  assert.deepEqual([t.invoices.length, t.contract_facturatie_log[0].sync_status], [0, 'fout'])
  mis = null
  await planNaOndertekening(admin(), 'c1')
  assert.deepEqual([t.invoices.length, t.contract_facturatie_log[1].sync_status], [3, 'ok'])
})

test('het btw-nummer van de klant is even niet te lezen: niets plannen, en daarna met de juiste btw', async () => {
  mis = 'clients.select.company_name, btw_nummer'
  await assert.rejects(planFacturenUitContract(admin(), 'c1'))
  assert.equal(t.invoices.length, 0)
  mis = null
  await planFacturenUitContract(admin(), 'c1')
  assert.deepEqual(t.invoices.map((f) => f.vat_pct), [0, 0, 0])
})
