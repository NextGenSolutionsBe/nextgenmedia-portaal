// De routes van Facturen: wie aan één bedrijf vastzit komt niet aan een factuur van het andere bedrijf,
// een samengevoegde factuur komt niet apart terug, en een factuur uitreiken vraagt het recht goedkeuren.
// Uitvoeren: npx tsx --test tests/facturen-planner-routes.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepBank, type NepBank } from './hulp-nepbank'

const ANDER = '11111111-1111-4111-8111-111111111111', EIGEN = '22222222-2222-4222-8222-222222222222', SAMEN = '33333333-3333-4333-8333-333333333333'
let rechten = new Set<string>(), bank: NepBank, vast = true, gemaild: any[] = [], naarCf: string[] = []
const magRijZien = async (_u: string, _t: string, id: string) => !vast || id !== ANDER
const wie = { id: 'u', userId: 'u', email: ['jan', 'voorbeeld.test'].join('@') }

const NEP: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} },
  '@vercel/functions': { waitUntil: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank, requireStaff: async () => wie },
  '@/lib/instellingen/laden': { magIk: async (_m: string, a: string) => (rechten.has(a) ? wie : null), leesInstellingen: async () => ({ facturatie: {} }) },
  '@/lib/bedrijven/afscherming-server': { magRijZien, magKlantZien: async () => true, magKlantKoppelen: async () => true, vastVoor: async () => (vast ? 'nextgensolutions' : null), klantenVoor: async () => new Set() },
  '@/lib/facturatie/factuur-taken-server': { metFactuurTaken: (f: unknown) => f },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => null },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req in NEP) return NEP[req]
  if (req === '@/lib/facturen/factuur-mail-server') return { factuurMailVoorbereid: async () => ({ status: 200, body: {} }), verstuurFactuurMail: async (_a: unknown, o: any) => { gemaild.push(o); return { status: 200, body: {} } }, factuurMails: async () => [], peppolBevestiging: async () => ({}) }
  const mod = origineel.call(this, req, parent, isMain) as Record<string, unknown>
  if (req === '@/lib/facturen/clearfacts-verkoop-server') return { ...mod, naarClearfacts: async (_a: unknown, o: any) => { naarCf.push(o.nummer); return { ok: true, rij: {} } } }
  return req === 'react' && !mod.cache ? { ...mod, cache: (f: unknown) => f } : mod
}

const route = (p: string) => import(`../app/api/admin/${p}/route`) as Promise<any>
const vraag = async (p: string, qs: string) => { const { NextRequest } = await import('next/server'); return ((await route(p)).GET(new NextRequest(`http://app.test/x?${qs}`)) as Promise<Response>) }
const stuur = async (p: string, body: unknown, params?: unknown) => { const { NextRequest } = await import('next/server'); return ((await route(p)).POST(new NextRequest('http://app.test/x', { method: 'POST', body: JSON.stringify(body) }), params) as Promise<Response>) }

beforeEach(() => {
  rechten = new Set(['bekijken', 'toevoegen', 'aanpassen', 'goedkeuren', 'verwijderen']); vast = true; gemaild = []; naarCf = []
  bank = nepBank({
    invoices: [
      { id: ANDER, status: 'te_versturen', amount_excl: 100, vat_pct: 21, invoice_date: '2026-12-31', bedrijf: 'nextgenmedia' },
      { id: EIGEN, status: 'te_versturen', amount_excl: 100, vat_pct: 21, invoice_date: '2026-12-31', bedrijf: 'nextgensolutions' },
      { id: SAMEN, status: 'geannuleerd', gebundeld_in: EIGEN, amount_excl: 100, vat_pct: 21, invoice_date: '2026-12-31' },
    ],
    invoice_bijlagen: [{ id: ANDER, invoice_id: ANDER, pad: 'x', naam: 'x.pdf' }], invoice_costs: [{ id: SAMEN, invoice_id: ANDER }],
  })
})

test('vast aan één bedrijf: geen kosten, pdf, mail, Peppol, bijlagen of bundel van het andere bedrijf', async () => {
  for (const [p, qs] of [['invoices/kosten', `invoice_id=${ANDER}`], ['invoices/pdf', `id=inv:${ANDER}`], ['invoices/mail', `id=inv:${ANDER}`], ['invoices/peppol', `id=inv:${ANDER}`], ['invoices/bijlagen', `invoice_id=${ANDER}`], ['invoices/bijlagen', `id=${ANDER}`], ['invoices/bundel', `id=${ANDER}`]] as const) {
    assert.equal((await vraag(p, qs)).status, 404, `${p} ${qs}`)
  }
  for (const [p, body] of [
    ['invoices/kosten', { action: 'kost_toevoegen', invoice_id: ANDER, omschrijving: 'x' }], ['invoices/kosten', { action: 'kost_annuleren', cost_id: SAMEN }],
    ['invoices/bundel', { hoofd: EIGEN, andere: [ANDER] }], ['invoices/bundel', { actie: 'samenvoegen', ids: [EIGEN, ANDER] }], ['invoices/bundel', { actie: 'ontbundel', hoofd: ANDER }],
    ['invoices/mail', { id: `inv:${ANDER}` }], ['invoices/clearfacts', { id: `inv:${ANDER}` }],
  ] as const) assert.equal((await stuur(p, body)).status, 404, `${p} ${JSON.stringify(body)}`)
  assert.equal(gemaild.length, 0)
  assert.equal((await vraag('invoices/kosten', `invoice_id=${EIGEN}`)).status, 200)
  // Zonder vast bedrijf verandert er niets.
  vast = false
  assert.equal((await vraag('invoices/kosten', `invoice_id=${ANDER}`)).status, 200)
  assert.equal((await vraag('invoices/bijlagen', `invoice_id=${ANDER}`)).status, 200)
})

test('een samengevoegde factuur komt nergens apart terug op te factureren', async () => {
  vast = false
  assert.equal((await stuur('invoices/planner', { actie: 'heropen', id: `inv:${SAMEN}` })).status, 409)
  assert.equal((await stuur('invoices', { action: 'status', source_id: SAMEN, status: 'te_versturen' })).status, 409)
  assert.equal((await stuur('invoices/[id]', { action: 'status', status: 'te_versturen' }, { params: Promise.resolve({ id: SAMEN }) })).status, 409)
  assert.equal(bank.rijen.invoices.find((f) => f.id === SAMEN)!.status, 'geannuleerd')
})

test('de datum van een factuur verzetten schuift de vervaldatum echt mee', async () => {
  vast = false
  const { NextRequest } = await import('next/server')
  const wijzig = async (body: unknown) => ((await route('invoices/[id]')).PATCH(new NextRequest('http://app.test/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: EIGEN }) }) as Promise<Response>)
  const f = bank.rijen.invoices.find((x) => x.id === EIGEN)!
  Object.assign(f, { payment_term_days: 14, due_date: '2027-01-14' })
  assert.equal((await wijzig({ invoice_date: '2027-01-31' })).status, 200)
  assert.deepEqual([f.invoice_date, f.due_date, f.payment_term_days], ['2027-01-31', '2027-02-14', 14])
  await wijzig({ payment_term_days: 0 })
  assert.equal(f.due_date, '2027-01-31')
  await wijzig({ payment_term_days: null })
  assert.equal(f.due_date, '2027-03-02') // zonder eigen termijn: 30 dagen
  await wijzig({ invoice_date: '2027-02-28', due_date: '2027-03-15' })
  assert.equal(f.due_date, '2027-03-15')
  await wijzig({ note: 'even nakijken' })
  assert.equal(f.due_date, '2027-03-15')
})

test('factuur mailen: zonder goedkeuren weet de verzending dat ze een open factuur moet weigeren', async () => {
  vast = false
  rechten.delete('goedkeuren')
  await stuur('invoices/mail', { id: `inv:${EIGEN}` })
  rechten.add('goedkeuren')
  await stuur('invoices/mail', { id: `inv:${EIGEN}` })
  assert.deepEqual(gemaild.map((o) => o.magUitreiken), [false, true])
})

test('via Peppol: zijn de bijlagen niet te lezen, dan is er een fout en geen factuur zonder bijlagen', async () => {
  vast = false
  const r = await vraag('invoices/peppol', `id=inv:${ANDER}`)
  assert.equal(r.status, 200); assert.equal((await r.json()).bijlagen.mee[0], 'x.pdf')
  bank.fouten.invoice_bijlagen = { message: 'geen verbinding vrij' }
  assert.equal((await vraag('invoices/peppol', `id=inv:${ANDER}`)).status, 500)
})

test('naar Clearfacts: een factuur die via Peppol ging gaat er niet nog eens heen, ook niet als de app dat even niet kan lezen', async () => {
  vast = false
  const verzonden = () => nepBank({
    invoices: [{ id: EIGEN, client_id: 'k1', status: 'verstuurd', sent_at: '2026-12-25T10:00:00Z', extern_factuurnummer: '2027-0099', amount_excl: 100, vat_pct: 21, amount_incl: 121, invoice_date: '2026-12-31', bedrijf: 'nextgenmedia' }],
    clients: [{ id: 'k1', company_name: 'Voorbeeld BV', btw_nummer: 'BE0123456749', adres_straat: 'Straat 1', adres_postcode: '3500', adres_gemeente: 'Hasselt', adres_land: 'België' }],
    factuur_peppol: [{ id: 'p1', item_id: `inv:${EIGEN}`, nummer: '2027-0099', status: 'verstuurd', levering: 'delivered', created_at: '2026-12-25T10:00:00Z' }],
  })
  const klik = () => stuur('invoices/clearfacts', { id: `inv:${EIGEN}`, merk: 'nextgenmedia' })
  const gelezen = () => bank.vragen.filter((t) => t === 'factuur_peppol').length
  bank = verzonden()
  const r = await klik()
  assert.equal(r.status, 409); assert.match((await r.json()).error, /ging via Peppol/)
  // Elke lezing van de verzendingen één keer laten mislukken.
  for (let n = gelezen(); n > 0; n--) {
    bank = verzonden()
    Object.defineProperty(bank.fouten, 'factuur_peppol', { get: () => (gelezen() === n ? { message: 'geen verbinding vrij' } : null) })
    assert.ok((await klik()).status >= 400, `lezing ${n}`)
  }
  assert.deepEqual(naarCf, [])
})

test('factuurvoorstellen: de maand van een samengevoegde factuur telt als bestaand, een geannuleerde niet', async () => {
  vast = false
  bank = nepBank({
    contracts: [{ id: ANDER, status: 'signed' }],
    invoices: [
      { id: 'jan', contract_id: ANDER, status: 'te_versturen', periode: '2027-01', invoice_date: '2027-01-31', amount_excl: 200 },
      { id: 'feb', contract_id: ANDER, status: 'geannuleerd', gebundeld_in: 'jan', periode: '2027-02', invoice_date: '2027-02-28', amount_excl: 100 },
      { id: 'mrt', contract_id: ANDER, status: 'geannuleerd', periode: '2027-03', invoice_date: '2027-03-31', amount_excl: 100 },
    ],
  })
  const { NextRequest } = await import('next/server')
  const r = await (await route('contracts/[id]/factuurvoorstellen')).GET(new NextRequest('http://app.test/x'), { params: Promise.resolve({ id: ANDER }) })
  const j = await r.json()
  assert.deepEqual(['2027-01', '2027-02', '2027-03'].map((m) => !!j.bestaand[m]), [true, true, false])
})
