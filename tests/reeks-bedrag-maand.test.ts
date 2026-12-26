// Een maand van een reeks houdt haar eigen bedrag: op de factuur, in de aflettering van het contract en bij Kosten en
// winst. Een interne lijn komt nooit ongemerkt op een factuur, en "Facturen genereren uit het contract" ziet ook de
// maanden van een reeks (25 dec 2026). Uitvoeren: npx tsx --test tests/reeks-bedrag-maand.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepBank } from './hulp-nepbank'
import { itemsUitReeks } from '../lib/contracten/aflettering'
import { nieuweRegel } from '../lib/facturen/regels'

const NEP: Record<string, unknown> = {
  'server-only': {}, 'next/cache': { revalidatePath: () => {} },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => null },
  '@/lib/contracten/facturatieplan-ai': { leesFacturatieplan: async () => null },
  '@/lib/contracten/pdf-herstel': { contractPdf: async () => null },
  '@/lib/audit': { logAudit: async () => {} }, '@/lib/contract-audit': { logContractEvent: async () => {} },
}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const echt = M._load
M._load = function (req, parent, isMain) {
  if (req in NEP) return NEP[req]
  const mod = echt.call(this, req, parent, isMain) as Record<string, unknown>
  return req === 'react' && !mod.cache ? { ...mod, cache: (f: unknown) => f } : mod
}

const REEKS = '11111111-1111-4111-8111-111111111111', KLANT = '22222222-2222-4222-8222-222222222222', FACTUUR = '33333333-3333-4333-8333-333333333333', CONTRACT = '44444444-4444-4444-8444-444444444444'
const lijn = (id: string, prijs: number, d: Record<string, unknown> = {}) => ({ id, volgnr: 1, artikel: id, omschrijving: id, aantal: 1, eenheid: 'maand', prijs_excl: prijs, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', invoice_id: null, recurring_id: null, contract_id: null, ...d })
const klant = { id: KLANT, company_name: 'Voorbeeld BV', contact_name: null, email: null, facturatie_email: ['boek', 'voorbeeld.test'].join('@'), telefoon: null, btw_nummer: 'BE0403170701', adres_straat: 'Dorpsstraat 1', adres_postcode: '3500', adres_gemeente: 'Hasselt', adres_land: 'België' }
const bank = (o: { reeks?: number; lijnen: any[]; maanden?: any[]; facturen?: any[] }) => nepBank({
  clients: [klant],
  recurring_invoices: [{ id: REEKS, client_id: KLANT, contract_id: CONTRACT, service_slug: null, description: 'Beheer', start_month: '2027-01', end_month: '2027-06', amount_excl: o.reeks ?? 979, vat_pct: 21, amount_incl: null, active: true, invoice_day: 'prev_last', payment_term_days: 30, bedrijf: 'nextgenmedia', deleted_at: null }],
  recurring_invoice_months: o.maanden ?? [], invoice_lines: o.lijnen, invoices: o.facturen ?? [], contracts: [{ id: CONTRACT, title: 'Beheer', status: 'getekend', bedrijf: 'nextgenmedia' }],
  invoice_bijlagen: [], invoice_costs: [], factuur_links: [], factuur_peppol: [], factuur_clearfacts: [],
})
const item = async (b: any, id: string) => (await (await import('../lib/facturatie/item-server')).laadFactuurItem(b, id)).body as any
const som = (d: any) => d.detail.regels.reduce((t: number, r: any) => t + r.aantal * r.prijs_excl, 0)

test('een gefactureerde maand houdt haar bedrag als er daarna een lijn bij de reeks komt', async () => {
  const jan = { recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 979, vat_pct: 21, extern_factuurnummer: '2027-0021', billing_date: '2026-12-31', sent_at: '2026-12-31T10:00:00Z' }
  const eigen = lijn('Social media beheer', 979, { recurring_id: REEKS })
  const voor = await item(bank({ lijnen: [eigen], maanden: [jan] }), `rec:${REEKS}:2027-01`)
  assert.deepEqual([som(voor), voor.detail.regels[0].artikel, voor.bedrag_excl], [979, 'Social media beheer', 979])   // de artikelen blijven staan
  const na = bank({ lijnen: [eigen, lijn('Freelance videograaf', 400, { recurring_id: REEKS, volgnr: 2 })], maanden: [jan] })
  const d = await item(na, `rec:${REEKS}:2027-01`)
  assert.deepEqual([som(d), d.detail.regels.length], [979, 1])
  // Ook een maand die nog moet komen: het bedrag van de reeks, niet de interne lijn erbij.
  assert.equal(som(await item(na, `rec:${REEKS}:2027-02`)), 979)
})

test('een eigen bedrag voor één maand en een andere prijs van de reeks', async () => {
  const b = bank({ reeks: 1200, lijnen: [lijn('Beheer', 1200, { recurring_id: REEKS })], maanden: [
    { recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 1000, vat_pct: 21 }, { recurring_id: REEKS, month: '2027-02', status: 'te_versturen', amount_excl: 1500, vat_pct: 21 },
  ] })
  assert.deepEqual([som(await item(b, `rec:${REEKS}:2027-01`)), som(await item(b, `rec:${REEKS}:2027-02`)), som(await item(b, `rec:${REEKS}:2027-03`))], [1000, 1500, 1200])
})

test('aflettering: een nieuwe prijs telt enkel voor wat nog moet komen', () => {
  const r = { id: REEKS, contract_id: CONTRACT, description: 'Beheer', start_month: '2027-01', end_month: '2027-06', amount_excl: 1200 }
  const m = ['01', '02', '03', '04', '05'].map((x) => ({ recurring_id: REEKS, month: `2027-${x}`, status: 'verstuurd', amount_excl: 1000 }))
  const { items } = itemsUitReeks(r, m, [lijn('Beheer', 1200, { recurring_id: REEKS })] as any, null, '2027-12')
  assert.deepEqual(items.map((i) => [i.contractCent, i.extraCent, i.status]), [...Array(5).fill([100000, 0, 'verstuurd']), [120000, 0, 'te_factureren']])
})

test('aflettering: het deel extra blijft in verhouding, en zonder bedrag tellen de lijnen', () => {
  const r = { id: REEKS, contract_id: CONTRACT, description: 'Beheer', start_month: '2027-01', end_month: '2027-02', amount_excl: 600 }
  const regels = [lijn('Beheer', 500, { recurring_id: REEKS }), lijn('Extra', 100, { recurring_id: REEKS, is_extra: true })] as any
  assert.deepEqual(itemsUitReeks(r, [{ recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 300 }], regels, null, '2027-12').items.map((i) => [i.contractCent, i.extraCent]), [[25000, 5000], [50000, 10000]])
  assert.deepEqual(itemsUitReeks({ ...r, amount_excl: null }, [], regels, null, '2027-12').items.map((i) => i.contractCent + i.extraCent), [60000, 60000])
  // Een reeks die helemaal extra is, blijft extra na een andere prijs.
  assert.deepEqual(itemsUitReeks({ ...r, amount_excl: 120 }, [{ recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 100 }], [lijn('Hosting', 120, { recurring_id: REEKS, is_extra: true })] as any, null, '2027-12').items.map((i) => [i.contractCent, i.extraCent]), [[0, 10000], [0, 12000]])
})

test('Kosten en winst: de omzet van een gefactureerde maand is haar eigen bedrag, zonder valse waarschuwing', async () => {
  const { laadFactuurMetKosten } = await import('../lib/facturen/kosten-data')
  const b = bank({ reeks: 1079, lijnen: [lijn('Beheer', 1079, { recurring_id: REEKS })], maanden: [{ id: 'm1', recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 979, vat_pct: 21, amount_incl: 1184.59 }] })
  const jan = await laadFactuurMetKosten(b, { recurring_id: REEKS, maand: '2027-01' }), feb = await laadFactuurMetKosten(b, { recurring_id: REEKS, maand: '2027-02' })
  assert.deepEqual([jan!.berekend.omzetExcl, jan!.berekend.omzetIncl, jan!.berekend.waarschuwingen], [979, 1184.59, []])
  assert.equal(feb!.berekend.omzetExcl, 1079)
  // Kwam er een interne lijn bij de reeks, dan zegt de app dat nog altijd.
  b.rijen.invoice_lines.push(lijn('Freelancer', 400, { recurring_id: REEKS, volgnr: 2 }))
  assert.match((await laadFactuurMetKosten(b, { recurring_id: REEKS, maand: '2027-02' }))!.berekend.waarschuwingen.join(' '), /tellen op tot 1479, de factuur staat op 1079/)
})

test('veranderde de reeks na het factureren, dan lezen contract, omzet per dienst en kosten de eigen kopie van de maand', async () => {
  const { bouwFeiten, NIET_GECATEGORISEERD, DOORGEREKEND } = { ...await import('../lib/omzet/analyse'), ...await import('../lib/omzet/diensten') } as any
  const { laadFactuurMetKosten } = await import('../lib/facturen/kosten-data')
  // Gefactureerd: € 500 beheer en € 100 extra. Daarna werd de extra lijn € 300 en de reeks € 800.
  const van = (extra: number) => [lijn('Beheer', 500, { recurring_id: REEKS, service_slug: 'social-media' }), lijn('Extra', extra, { recurring_id: REEKS, volgnr: 2, is_extra: true })]
  const jan = { id: 'm1', recurring_id: REEKS, month: '2027-01', status: 'verstuurd', amount_excl: 600, vat_pct: 21, amount_incl: 726, billing_date: '2027-01-31' }
  const kopie = { titel: 'Beheer (januari 2027)', regels: van(100).map(({ service_slug, ...x }: any) => ({ ...x, dienst: service_slug ?? null })), klant_referentie: null, betaaltermijn: 30, mededeling: null }
  const met = { ...jan, factuur_inhoud: kopie }
  const reeks = { id: REEKS, contract_id: CONTRACT, client_id: KLANT, description: 'Beheer', service_slug: null, start_month: '2027-01', end_month: '2027-02', amount_excl: 800 }
  const delen = (m: any) => itemsUitReeks(reeks, [m], van(300) as any, null, '2027-12').items.map((i) => [i.omschrijving, i.contractCent, i.extraCent])
  assert.deepEqual(delen(met), [['Beheer (januari 2027)', 50000, 10000], ['Beheer', 50000, 30000]])
  // Terug te factureren: dan geldt de reeks weer.
  assert.deepEqual(delen({ ...met, status: 'te_versturen', amount_excl: null })[0], ['Beheer', 50000, 30000])
  const feiten = (regels: any[], m: any = met) => bouwFeiten([], regels, [reeks], [m]).map((f: any) => [f.dienst, f.bedrag])
  assert.deepEqual(feiten(van(300)), [['social-media', 50000], [DOORGEREKEND, 10000]])
  // Een dienst die je nu koppelt, geldt ook voor de maand die al vertrok; van een artikel dat weg is, geldt die van toen.
  assert.deepEqual(feiten([{ ...van(300)[0], service_slug: 'webdesign' }, van(300)[1]])[0], ['webdesign', 50000])
  assert.deepEqual(feiten([lijn('Nieuw', 800, { recurring_id: REEKS })])[0], ['social-media', 50000])
  assert.deepEqual(feiten(van(300), jan), [[NIET_GECATEGORISEERD, 60000]])
  const kw = await laadFactuurMetKosten(bank({ reeks: 800, lijnen: van(300), maanden: [met] }), { recurring_id: REEKS, maand: '2027-01' })
  assert.deepEqual([kw!.berekend.omzetExcl, kw!.berekend.waarschuwingen], [600, []])
})

test('een factuur waarvan de artikelen niet het bedrag geven, vertrekt niet', async () => {
  const { bereidFactuur } = await import('../lib/facturen/factuur-server')
  const f = { id: FACTUUR, client_id: KLANT, contract_id: null, status: 'te_versturen', invoice_date: '2026-12-31', description: 'Beheer', amount_excl: 1000, amount_incl: 1210, vat_pct: 21, payment_term_days: 30, bedrijf: 'nextgenmedia' }
  const goed = await bereidFactuur(bank({ facturen: [f], lijnen: [lijn('Beheer', 1000, { invoice_id: FACTUUR })] }) as any, { id: `inv:${FACTUUR}`, veld: '2027-0099' }) as any
  assert.deepEqual(goed.fouten, [])
  const fout = await bereidFactuur(bank({ facturen: [f], lijnen: [lijn('Beheer', 1000, { invoice_id: FACTUUR }), lijn('Freelance videograaf', 400, { invoice_id: FACTUUR, volgnr: 2 })] }) as any, { id: `inv:${FACTUUR}`, veld: '2027-0099' }) as any
  assert.match(fout.fouten.join(' '), /tellen op tot € 1\.400,00, maar de factuur staat op € 1\.000,00/)
  // Een factuur zonder artikelen, of zonder bewaard bedrag, werkt zoals vroeger.
  assert.deepEqual((await bereidFactuur(bank({ facturen: [f], lijnen: [] }) as any, { id: `inv:${FACTUUR}`, veld: '2027-0099' }) as any).fouten, [])
  assert.equal(nieuweRegel({ prijs_excl: 5 }).prijs_excl, 5)
})

test('lukt een lezing niet, dan is er een fout en nooit een factuur met een ander bedrag, zonder klant of met een tweede nummer', async () => {
  const { bereidFactuur } = await import('../lib/facturen/factuur-server')
  const f = { id: FACTUUR, client_id: KLANT, contract_id: CONTRACT, status: 'te_versturen', invoice_date: '2026-12-31', description: 'Beheer', amount_excl: 1000, amount_incl: 1210, vat_pct: 21, payment_term_days: 30, bedrijf: 'nextgenmedia' }
  const feb = { recurring_id: REEKS, month: '2027-02', status: 'te_versturen', amount_excl: 1400, vat_pct: 21 }
  const vraag = (id: string, tabel?: string) => {
    const b = bank({ facturen: [f], lijnen: [lijn('Beheer', 600, { invoice_id: FACTUUR }), lijn('Ads', 400, { invoice_id: FACTUUR, volgnr: 2 }), lijn('Reeks', 979, { recurring_id: REEKS })], maanden: [feb] })
    if (tabel) b.fouten[tabel] = { message: 'geen verbinding vrij' }
    return bereidFactuur(b as any, { id, veld: '2027-0099' }) as Promise<any>
  }
  for (const [id, bedrag, tabellen] of [[`inv:${FACTUUR}`, 1000, ['invoices', 'recurring_invoice_months']], [`rec:${REEKS}:2027-02`, 1400, ['recurring_invoices', 'recurring_invoice_months']]] as const) {
    const goed = await vraag(id)
    assert.deepEqual([goed.fouten, goed.doc.totalen.excl], [[], bedrag])
    for (const tabel of [...tabellen, 'invoice_lines', 'clients', 'contracts', 'factuur_links', 'factuur_peppol']) await assert.rejects(() => vraag(id, tabel), /geen verbinding vrij/, `${id} ${tabel}`)
  }
})

test('Facturen genereren: wat een maandreeks al klaarzet, staat er al', async () => {
  const { maandenVanReeksen, bestaandeFacturatie } = await import('../lib/facturatie/contract-plan-server')
  const r = { id: REEKS, client_id: KLANT, service_slug: null, start_month: '2027-01', end_month: '2027-03', description: 'Beheer', amount_excl: 500, vat_pct: 21, amount_incl: 605, active: true, revenue_id: null, invoice_day: 'prev_last' }
  const maanden = ['2026-12', '2027-01', '2027-02', '2027-03']
  assert.deepEqual([...maandenVanReeksen([r], [], maanden)].sort(), ['2026-12|50000', '2027-01|50000', '2027-02|50000'])
  assert.deepEqual([...maandenVanReeksen([{ ...r, invoice_day: 'last' }], [], maanden)].sort(), ['2027-01|50000', '2027-02|50000', '2027-03|50000'])
  // Een weggehaalde of geannuleerde maand en een maand met een eigen factuur tellen niet via de reeks; een eigen bedrag wel.
  const rijen = [{ recurring_id: REEKS, month: '2027-01', verwijderd_op: '2026-12-20' }, { recurring_id: REEKS, month: '2027-02', invoice_id: FACTUUR }, { recurring_id: REEKS, month: '2027-03', amount_excl: 650 }]
  assert.deepEqual([...maandenVanReeksen([r], rijen, maanden)], ['2027-02|65000'])
  // Het rode blok op het contract en het plannen tellen hetzelfde: ook een reeks of een samengevoegde factuur.
  assert.equal(await bestaandeFacturatie(bank({ lijnen: [] }) as any, CONTRACT), 1)
  const b = bank({ lijnen: [], facturen: [{ id: FACTUUR, contract_id: CONTRACT, status: 'geannuleerd', gebundeld_in: 'x' }] }); b.rijen.recurring_invoices = []
  assert.equal(await bestaandeFacturatie(b as any, CONTRACT), 1)
  // Lukt het lezen niet, dan is dat een fout en geen lege lijst.
  b.fouten.recurring_invoices = { message: 'storing' }
  await assert.rejects(() => bestaandeFacturatie(b as any, CONTRACT), /storing/)
})
