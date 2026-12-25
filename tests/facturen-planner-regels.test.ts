// Facturen: btw 0%, termijn 0, samengevoegde facturen, korter gemaakte reeksen, factuurnummers
// die al vertrokken, artikelen van een reeks en de centen van een contract (25 dec 2026).
// Uitvoeren: npx tsx --test tests/facturen-planner-regels.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === 'next/headers') return { cookies: () => { throw new Error('geen verzoek') }, headers: () => { throw new Error('geen verzoek') } }
  const mod = origineel.call(this, req, parent, isMain) as Record<string, unknown>
  // De canary-versie van react heeft cache enkel op de server.
  return req === 'react' && !mod.cache ? { ...mod, cache: (f: unknown) => f } : mod
}

import { btwOfStandaard, factuurBestaat, maandIsGefactureerd, termijnOfStandaard } from '../lib/invoices'
import { heeftEigenBedrag, reeksLijnenMee } from '../lib/facturatie/reeks'
import { anderMetNummer, isNummerBezet, type Gebruik } from '../lib/facturatie/factuurnummer'
import { dagBrussel } from '../lib/facturatie/planner-model'
import { maakPlan, postenVoorContract, type ContractVelden } from '../lib/facturatie/contract-plan'
import { duurUitContract, maakVoorstellen } from '../lib/facturatie/factuurvoorstellen'
import { itemsUitReeks } from '../lib/contracten/aflettering'
import { looptijdMaanden } from '../lib/contracten/waarde-voorstel'
import { urenPlan } from '../lib/uitvoering/tijd'
import { naVerplaatsen } from '../lib/facturatie/verplaatsen'
import { nepBank } from './hulp-nepbank'

const servers = async () => ({
  ...(await import('../lib/facturatie/factuurnummer-server')),
  ...(await import('../lib/facturatie/item-server')),
  ...(await import('../lib/facturatie/reeks-server')),
  ...(await import('../lib/facturatie/planner')),
  ...(await import('../lib/facturen/kosten-data')),
})

test('0% btw en een termijn van 0 dagen blijven staan, enkel leeg wordt de standaard', () => {
  for (const v of [0, '0', '0.00']) { assert.equal(btwOfStandaard(v), 0); assert.equal(termijnOfStandaard(v), 0) }
  for (const v of [null, undefined, '', 'x']) { assert.equal(btwOfStandaard(v), 21); assert.equal(termijnOfStandaard(v), 30) }
  assert.equal(btwOfStandaard('6'), 6)
  assert.equal(termijnOfStandaard(14), 14)
  assert.equal(termijnOfStandaard(-3), 30)
})

test('verplaatsen: een factuur zonder betaaltermijn (0 dagen) vervalt op de nieuwe dag', () => {
  const m = { id: 'inv:a', bron: 'invoice', bronId: 'a', datum: '2026-12-10', maand: '2026-12', status: 'gepland', ruweStatus: 'te_versturen', ontbrekend: [], betaaltermijn: 0, verzonden_op: null, acties: {} } as any
  assert.equal(naVerplaatsen(m, '2026-12-20', '2026-12-01').verwacht_op, '2026-12-20')
})

test('een samengevoegde factuur bestaat nog, een geannuleerde niet', () => {
  assert.equal(factuurBestaat({ status: 'geannuleerd', gebundeld_in: 'x' }), true)
  assert.equal(factuurBestaat({ status: 'geannuleerd', gebundeld_in: null }), false)
  assert.equal(factuurBestaat({ status: 'gecrediteerd' }), false)
  assert.equal(factuurBestaat({ status: 'te_versturen', cancelled_at: '2026-12-01' }), false)
  assert.equal(factuurBestaat({ status: 'te_versturen' }), true)
  // De uren van een samengevoegd maanditem komen niet opnieuw op een nieuw item.
  const uren = [{ id: 'u1', datum: '2026-12-05', minuten: 120, factuur_id: 'f1' }]
  const db = [{ id: 'f1', maand: '2026-12', status: 'geannuleerd', gebundeld_in: 'hoofd' }]
  const facturen = db.filter(factuurBestaat).map((f) => ({ id: f.id, maand: f.maand, open: false }))
  assert.deepEqual(urenPlan({ uren, facturen, uurtarief: 85, huidigeMaand: '2026-12' }).items, [])
})

test('een gefactureerde maand blijft tellen, een geplande of eentje met een eigen factuur niet apart', () => {
  for (const status of ['verstuurd', 'betaald', 'gefactureerd']) assert.equal(maandIsGefactureerd({ status }), true)
  assert.equal(maandIsGefactureerd({ status: 'te_versturen' }), false)
  assert.equal(maandIsGefactureerd({ status: 'verstuurd', invoice_id: 'a' }), false)
  assert.equal(maandIsGefactureerd({ status: 'verstuurd', verwijderd_op: '2026-12-01' }), false)
  assert.equal(maandIsGefactureerd(undefined), false)
})

test('financiën: een gefactureerde maand na het einde van de reeks blijft omzet, een geplande niet', async () => {
  const { computeCore, mergeFiscalSettings } = { ...(await import('../lib/finance-data')), ...(await import('../lib/finance')) } as any
  const reeks = { id: 'r', client_id: 'k', service_slug: null, start_month: '2026-10', end_month: '2026-11', description: 'Beheer', amount_excl: 700, vat_pct: 21, amount_incl: 847, active: true, revenue_id: null }
  const core = (stand: [string, string][]) => computeCore([], [], mergeFiscalSettings(2026, null), 2026, new Map(), [], [reeks], new Map(stand))
  assert.equal(core([['r|2026-12', 'verstuurd']]).monthly[11].omzetInvoiced, 700)
  assert.equal(core([['r|2026-12', 'te_versturen']]).monthly[11].omzet, 0)
  assert.equal(core([['r|2026-12', 'eigen_item']]).monthly[11].omzet, 0)
})

test('financiën: wordt de reeks later duurder, dan houdt een gefactureerde maand haar eigen bedrag', async () => {
  const { computeCore, mergeFiscalSettings } = { ...(await import('../lib/finance-data')), ...(await import('../lib/finance')) } as any
  const reeks = { id: 'r', client_id: 'k', service_slug: null, start_month: '2026-10', end_month: null, description: 'Beheer', amount_excl: 900, vat_pct: 21, amount_incl: 1089, active: true, revenue_id: null }
  const bedrag = new Map([['r|2026-10', { amount_excl: 700, amount_incl: 847, vat_pct: 21 }], ['r|2026-11', { amount_excl: 700, amount_incl: 847, vat_pct: 21 }], ['r|2026-12', { amount_excl: null, amount_incl: null, vat_pct: null }]])
  const m = computeCore([], [], mergeFiscalSettings(2026, null), 2026, new Map(), [], [reeks], new Map([['r|2026-10', 'verstuurd'], ['r|2026-12', 'verstuurd']]), [], undefined, [], bedrag).monthly
  assert.deepEqual([m[9].omzetInvoiced, Math.round(m[9].btwInvoiced)], [700, 147])
  assert.equal(m[10].omzetOpen, 700, 'nog niet gefactureerd, maar voor die maand aangepast: haar eigen bedrag, zoals in Facturen')
  assert.equal(m[11].omzetInvoiced, 900, 'geen eigen bedrag bewaard: dat van de reeks')
})

test('financiën: een maand van een reeks telt in de maand van haar factuurdatum, zoals in Facturen', async () => {
  const { computeCore, mergeFiscalSettings } = { ...(await import('../lib/finance-data')), ...(await import('../lib/finance')) } as any
  const reeks = (r: object = {}) => ({ id: 'r', client_id: 'k', service_slug: null, start_month: '2027-01', end_month: '2027-03', description: 'Beheer', amount_excl: 700, vat_pct: 21, amount_incl: 847, active: true, invoice_day: 'prev_last', revenue_id: null, ...r })
  const jaar = (j: number, r: object, rijen: [string, object][] = [], stand: [string, string][] = []) => computeCore([], [], mergeFiscalSettings(j, null), j, new Map(), [], [reeks(r)], new Map(stand), [], undefined, [], new Map(rijen))
  const maanden = (c: any) => c.omzetRegels.map((x: any) => `${x.maand}<${x.reeksMaand}`)
  // Januari op 31 december, maart op 28 februari: niets valt weg en niets telt dubbel over de jaren heen.
  assert.deepEqual(maanden(jaar(2026, {})), ['2026-12<2027-01'])
  assert.deepEqual(maanden(jaar(2027, {})), ['2027-01<2027-02', '2027-02<2027-03'])
  // Op de laatste dag van de maand zelf verandert er niets.
  assert.deepEqual(maanden(jaar(2027, { invoice_day: 'last' })), ['2027-01<2027-01', '2027-02<2027-02', '2027-03<2027-03'])
  // Met de hand naar een andere dag verzet, ook ver weg: die dag telt.
  const verzet: [string, object][] = [['r|2027-03', { amount_excl: 500, amount_incl: 605, vat_pct: 21, billing_date: '2026-11-15' }]]
  assert.deepEqual(maanden(jaar(2026, {}, verzet)), ['2026-11<2027-03', '2026-12<2027-01'])
  assert.equal(jaar(2026, {}, verzet).monthly[10].omzetOpen, 500)
  // De stand hoort bij de maand van de reeks, niet bij de maand van de factuurdatum.
  assert.equal(jaar(2026, {}, [], [['r|2027-01', 'verstuurd']]).monthly[11].omzetInvoiced, 700)
  assert.deepEqual(maanden(jaar(2026, {}, [], [['r|2027-01', 'eigen_item']])), [])
})

test('eigen bedrag van een maand: de momentopname van het gewone reeksbedrag telt niet', () => {
  const reeks = { amount_excl: '700.00', vat_pct: '21' }
  assert.equal(heeftEigenBedrag({ amount_excl: 700, vat_pct: 21 }, reeks), false)
  assert.equal(heeftEigenBedrag({ amount_excl: 900, vat_pct: 21 }, reeks), true)
  assert.equal(heeftEigenBedrag({ amount_excl: 700, vat_pct: 0 }, reeks), true)
  assert.equal(heeftEigenBedrag({ amount_excl: 0, vat_pct: 21 }, reeks), true)
  assert.equal(heeftEigenBedrag({ amount_excl: null }, reeks), false)
  assert.equal(heeftEigenBedrag(null, reeks), false)
})

test('reeksbedrag aanpassen: één artikel gaat mee, bij meerdere pas je eerst de artikelen aan', () => {
  const oud = { excl: 700, btw: 21 }
  assert.deepEqual(reeksLijnenMee([], oud, { excl: 800, btw: 21 }), { lijnen: [] })
  assert.deepEqual(reeksLijnenMee([{ id: 'a', excl: 700, btw_pct: 21 }], oud, oud), { lijnen: [] })
  assert.deepEqual(reeksLijnenMee([{ id: 'a', excl: 700, btw_pct: 21 }], oud, { excl: 800, btw: 21 }), { lijnen: [{ id: 'a', patch: { aantal: 1, prijs_excl: 800, korting_pct: 0, korting_eur: 0 } }] })
  // Enkel de btw: aantal, prijs en korting van het artikel blijven staan.
  assert.deepEqual(reeksLijnenMee([{ id: 'a', excl: 700, btw_pct: 21 }], oud, { excl: 700, btw: 0 }), { lijnen: [{ id: 'a', patch: { btw_pct: 0 } }] })
  const twee = [{ id: 'a', excl: 500, btw_pct: 21 }, { id: 'b', excl: 200, btw_pct: 21 }]
  assert.ok('fout' in reeksLijnenMee(twee, oud, { excl: 800, btw: 21 }))
  assert.deepEqual(reeksLijnenMee([{ ...twee[0], excl: 600 }, twee[1]], oud, { excl: 800, btw: 21 }), { lijnen: [] })
  assert.deepEqual(reeksLijnenMee(twee, oud, { excl: 700, btw: 0 }), { lijnen: [{ id: 'a', patch: { btw_pct: 0 } }, { id: 'b', patch: { btw_pct: 0 } }] })
  assert.ok('fout' in reeksLijnenMee([twee[0], { ...twee[1], btw_pct: 6 }], oud, { excl: 700, btw: 0 }))
})

test('factuurnummer: een verzending van een ander item bezet het nummer, die van het item zelf niet', () => {
  const g: Gebruik[] = [{ nummer: '2027-0021', waar: 'een factuur die al per mail vertrok', invoice_id: 'a' }, { nummer: '2027-0022', waar: 'peppol', recurring_id: 'r', maand: '2026-12' }]
  assert.equal(anderMetNummer(g, '2027-21', [{ invoice_id: 'b' }])?.invoice_id, 'a')
  assert.equal(anderMetNummer(g, '2027-0021', [{ invoice_id: 'a' }]), null)
  assert.equal(anderMetNummer(g, '2027-0022', [{ recurring_id: 'r', maand: '2027-01' }])?.waar, 'peppol')
  assert.equal(anderMetNummer(g, '2027-0022', [{ invoice_id: 'c' }, { recurring_id: 'r', maand: '2026-12' }]), null)
  assert.equal(isNummerBezet({ code: '23505', message: 'duplicate key value violates unique constraint "invoices_extern_factuurnummer_uniek"' }), true)
  assert.equal(isNummerBezet({ code: '23505', message: 'duplicate key value violates unique constraint "invoices_voorstel_sleutel_uniek"' }), false)
  assert.equal(isNummerBezet(null), false)
})

test('nummerAlGebruikt: ook na annuleren, verwijderen en bij een eigen schrijfwijze', async () => {
  const { nummerAlGebruikt } = await servers()
  const bank = nepBank({
    invoices: [
      { id: 'geannuleerd', extern_factuurnummer: '2027-0030', status: 'geannuleerd' },
      { id: 'vrij', extern_factuurnummer: '2027-0031', status: 'geannuleerd' },
      { id: 'eigen1', extern_factuurnummer: 'NGM_7', status: 'verstuurd', description: 'Website', invoice_date: '2026-11-30' },
      { id: 'maand', extern_factuurnummer: null, status: 'te_versturen' },
    ],
    recurring_invoice_months: [{ id: 'm1', recurring_id: 'r', month: '2026-12', invoice_id: 'maand', extern_factuurnummer: null }],
    factuur_peppol: [
      { id: 'p1', item_id: 'inv:geannuleerd', invoice_id: 'geannuleerd', nummer: '2027-0030', status: 'verstuurd' },
      { id: 'p2', item_id: 'inv:weg', invoice_id: null, nummer: '2027-0032', status: 'verstuurd' },
      { id: 'p3', item_id: 'inv:x', invoice_id: 'x', nummer: '2027-0033', status: 'mislukt' },
      { id: 'p4', item_id: 'rec:r:2026-12', invoice_id: null, nummer: '2027-0034', status: 'verstuurd' },
    ],
    factuur_links: [],
  })
  const waar = (nr: string, zelf: any = { invoice_id: 'nieuw' }) => nummerAlGebruikt(bank as any, nr, zelf)
  assert.match(String(await waar('2027-0030')), /Peppol/)
  assert.equal(await waar('2027-0030', { invoice_id: 'geannuleerd' }), null)
  assert.equal(await waar('2027-0031'), null)
  assert.match(String(await waar('2027-0032')), /Peppol/)
  assert.equal(await waar('2027-0033'), null)
  assert.match(String(await waar('2027-0034')), /Peppol/)
  assert.equal(await waar('2027-0034', { invoice_id: 'maand' }), null)
  assert.match(String(await waar('ngm_7')), /Website/)
  assert.equal(await waar('NGMx7'), null)
  assert.equal(await waar('NGM_7', { invoice_id: 'ander', bewaard: 'NGM_7' }), null)
  await assert.rejects(nummerAlGebruikt(nepBank({}, { factuur_peppol: { message: 'time-out' } }) as any, '2027-0035', {}))
})

test('volgendNummer: slaat over wat al gemaild is, ook als het item nog niet gemarkeerd is', async () => {
  const { volgendNummer, jaarBrussel } = await servers()
  const jaar = jaarBrussel()
  const veel = Array.from({ length: 1200 }, (_, i) => ({ id: String(i).padStart(5, '0'), extern_factuurnummer: `${jaar}-${String(i + 1).padStart(4, '0')}`, status: 'verstuurd' }))
  const bank = nepBank({ invoices: veel, factuur_links: [{ id: 'l', item_id: 'inv:a', nummer: `${jaar}-1201`, status: 'verstuurd' }] })
  assert.equal((await volgendNummer(bank as any)).nummer, `${jaar}-1202`)
  await assert.rejects(volgendNummer(nepBank({}, { invoices: { message: 'time-out' } }) as any))
})

test('het item: 0% btw blijft 0%, het gemailde nummer staat klaar, de artikelen van een verstuurde maand blijven', async () => {
  const { laadFactuurItem } = await servers()
  const bank = nepBank({
    invoices: [{ id: 'a', status: 'te_versturen', vat_pct: 0, amount_excl: 500, amount_incl: 500, description: 'Export', invoice_date: '2026-12-31', payment_term_days: 0, extern_factuurnummer: null }],
    invoice_lines: [
      { id: 'l1', recurring_id: 'r', invoice_id: null, volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer', aantal: 1, prijs_excl: 500, btw_pct: 0, eenheid: 'maand' },
      { id: 'l2', recurring_id: 'r', invoice_id: null, volgnr: 2, artikel: 'Hosting', omschrijving: 'Hosting', aantal: 1, prijs_excl: 200, btw_pct: 0, eenheid: 'maand' },
    ],
    recurring_invoices: [{ id: 'r', amount_excl: 700, vat_pct: 0, start_month: '2026-11', description: 'Maand', invoice_day: 'last', payment_term_days: 0 }],
    recurring_invoice_months: [{ id: 'm', recurring_id: 'r', month: '2026-11', status: 'verstuurd', amount_excl: 700, vat_pct: 0 }, { id: 'n', recurring_id: 'r', month: '2026-12', status: 'te_versturen', amount_excl: 900, vat_pct: 0 }],
    factuur_links: [{ id: 'k', item_id: 'inv:a', nummer: '2027-0040', status: 'verstuurd', created_at: '2026-12-20' }, { id: 'k2', item_id: 'inv:a', nummer: '2027-0041', status: 'mislukt', created_at: '2026-12-21' }],
  })
  const d = async (id: string) => (await laadFactuurItem(bank as any, id)).body.detail as any
  const a = await d('inv:a')
  assert.deepEqual(a.regels.map((r: any) => r.btw_pct), [0])
  assert.equal(a.betaaltermijn, 0)
  assert.equal(a.extern_factuurnummer, '2027-0040')
  const nov = await d('rec:r:2026-11')
  assert.deepEqual(nov.regels.map((r: any) => [r.artikel, r.prijs_excl, r.btw_pct]), [['Beheer', 500, 0], ['Hosting', 200, 0]])
  assert.equal(nov.extern_factuurnummer, null)
  assert.deepEqual((await d('rec:r:2026-12')).regels.map((r: any) => r.prijs_excl), [900])
})

test('zetReeksLijnen: past het artikel aan in de databank, of legt uit waarom niet', async () => {
  const { zetReeksLijnen } = await servers()
  const lijn = (id: string, prijs: number) => ({ id, recurring_id: 'r', invoice_id: null, volgnr: 1, artikel: id, omschrijving: id, aantal: 1, prijs_excl: prijs, btw_pct: 21 })
  const een = nepBank({ invoice_lines: [lijn('a', 700)] })
  assert.equal(await zetReeksLijnen(een as any, 'r', { amount_excl: 700, vat_pct: 21 }, { excl: 700, btw: 21 }), null)
  assert.equal(een.vragen.length, 0) // niets veranderd = niets gelezen
  assert.equal(await zetReeksLijnen(een as any, 'r', { amount_excl: 700, vat_pct: 21 }, { excl: 800, btw: 21 }), null)
  assert.equal(een.rijen.invoice_lines[0].prijs_excl, 800)
  const twee = nepBank({ invoice_lines: [lijn('a', 500), lijn('b', 200)] })
  assert.match(String(await zetReeksLijnen(twee as any, 'r', { amount_excl: 700, vat_pct: 21 }, { excl: 800, btw: 21 })), /meerdere artikelen/)
  assert.deepEqual(twee.rijen.invoice_lines.map((l) => l.prijs_excl), [500, 200])
})

test('de planner: gefactureerde maanden blijven staan, een maand met een eigen factuur nooit dubbel, geen halve lijst', async () => {
  const { laadMomenten } = await servers()
  const reeks = { id: 'r', client_id: 'k', amount_excl: 700, vat_pct: 21, active: true, start_month: '2026-10', end_month: '2026-11', invoice_day: 'last', created_by: 'u1', bedrijf: 'nextgenmedia' }
  const bank = nepBank({
    clients: [{ id: 'k', company_name: 'Klant' }],
    recurring_invoices: [reeks, { ...reeks, id: 's', end_month: null }],
    recurring_invoice_months: [
      { id: '1', recurring_id: 'r', month: '2026-12', status: 'verstuurd', billing_date: '2026-12-31', amount_excl: 700, vat_pct: 21 },
      // Deze maand kreeg een eigen factuur, die naar januari verzet is.
      { id: '2', recurring_id: 's', month: '2026-12', status: 'te_versturen', billing_date: '2026-12-31', invoice_id: 'jan' },
    ],
    invoices: [{ id: 'jan', client_id: 'k', invoice_date: '2027-01-15', amount_excl: 700, vat_pct: 21, status: 'te_versturen' }],
  })
  const r = await laadMomenten(bank as any, '2026-12-01', '2026-12-31', '2026-12-25')
  assert.deepEqual(r.momenten.map((m) => [m.id, m.status === 'geannuleerd', m.bedrijf]), [['rec:r:2026-12', false, 'nextgenmedia']])
  assert.equal(r.makers.get('r'), 'u1')
  await assert.rejects(laadMomenten(nepBank({}, { invoices: { message: 'time-out' } }) as any, '2026-12-01', '2026-12-31', '2026-12-25'))
})

test('kosten per factuur: meer dan 1000 lijnen worden allemaal gelezen', async () => {
  const { kostenPerFactuur } = await servers()
  const invoices = Array.from({ length: 200 }, (_, i) => ({ id: `f${String(i).padStart(3, '0')}`, amount_excl: 100, vat_pct: 21, status: 'verstuurd' }))
  const invoice_lines = invoices.flatMap((f) => Array.from({ length: 8 }, (_, i) => ({ id: `${f.id}-${i}`, invoice_id: f.id, volgnr: i + 1, omschrijving: 'x', aantal: 1, prijs_excl: 1, btw_pct: 21 })))
  const per = await kostenPerFactuur(nepBank({ invoices, invoice_lines }) as any, invoices.map((f) => f.id), [])
  assert.equal(per.size, 200)
  assert.ok([...per.values()].every((f) => f.lijnen.length === 8))
})

test('getekend net na middernacht: de Belgische dag telt', () => {
  assert.equal(dagBrussel('2027-07-31T22:30:00+00:00'), '2027-08-01')
  assert.equal(dagBrussel('2027-08-01T00:00:00Z'), '2027-08-01')
  assert.equal(dagBrussel('2026-12-31T23:30:00Z'), '2027-01-01')
  assert.equal(dagBrussel('2026-12-31'), '2026-12-31')
  assert.equal(dagBrussel(null), null)
})

test('looptijd: 1 november tot 1 november is twaalf maanden, geen dertien', () => {
  for (const [van, tot, n] of [['2026-11-01', '2027-11-01', 12], ['2026-11-15', '2027-11-14', 12], ['2026-11-01', '2027-04-30', 6], ['2026-11-01', '2027-10-31', 12], ['2026-11-01', '2026-11-30', 1]] as const) {
    assert.equal(duurUitContract(null, van, tot), n, `${van} ${tot}`)
    assert.equal(looptijdMaanden(null, van, tot), n, `${van} ${tot}`)
  }
})

test('contractwaarde verdeeld over facturen: samen exact de waarde, de laatste vangt de centen op', () => {
  const plan = (waarde: number, aantal: number, per: number | null = null) => {
    const c = { title: 'Contract', contract_type: 'Sociale media', invoice_frequency: 'maandelijks', expected_invoice_count: aantal, expected_invoice_amount_excl: per, contract_waarde_excl: waarde, start_date: '2027-01-01' } as unknown as ContractVelden
    const p = postenVoorContract(c, null)
    return maakPlan({ contractTitel: 'Contract', getekendOp: '2026-12-25', posten: p.posten, btwPct: p.btwPct, moment: p.moment })
  }
  assert.deepEqual(plan(1000, 3).facturen.map((f) => f.bedrag), [333.33, 333.33, 333.34])
  assert.equal(plan(20000, 12).totaal, 20000)
  assert.deepEqual([...new Set(plan(5874, 6).facturen.map((f) => f.bedrag))], [979])
  // Een bedrag per factuur dat het team zelf invulde blijft overal hetzelfde.
  assert.deepEqual(plan(1000, 3, 330).facturen.map((f) => f.bedrag), [330, 330, 330])
})

test('een nummer van vroeger dat op twee verstuurde facturen staat, blokkeert enkel een nieuwe factuur', async () => {
  const { bereidFactuur } = await import('../lib/facturen/factuur-server')
  const f = { extern_factuurnummer: 'NGM-7', invoice_date: '2026-11-30', amount_excl: 100, vat_pct: 21, description: 'Website' }
  const bank = nepBank({ invoices: [{ id: 'a', status: 'verstuurd', ...f }, { id: 'b', status: 'verstuurd', ...f }, { id: 'c', status: 'te_versturen', ...f }] })
  const nummerFout = async (id: string) => ((await bereidFactuur(bank as any, { id: `inv:${id}` })) as any).fouten.some((x: string) => /staat al op/.test(x))
  assert.equal(await nummerFout('a'), false)
  assert.equal(await nummerFout('b'), false)
  assert.equal(await nummerFout('c'), true)
})

test('aflettering: een gefactureerde maand blijft tellen als de reeks daarna korter wordt', () => {
  const r = { id: 'r', contract_id: 'c', description: 'Beheer', start_month: '2026-11', end_month: '2026-11', amount_excl: 100 }
  const m = [
    { recurring_id: 'r', month: '2026-12', status: 'verstuurd', amount_excl: 90 },
    { recurring_id: 'r', month: '2027-01', status: 'te_versturen' },
    { recurring_id: 'r', month: '2027-02', status: 'verstuurd', invoice_id: 'eigen' },
    { recurring_id: 'ander', month: '2027-03', status: 'verstuurd' },
  ]
  const { items } = itemsUitReeks(r, m, [], null, '2026-11', new Set(['eigen']))
  assert.deepEqual(items.map((i) => [i.maand, i.status, i.contractCent]), [['2026-11', 'te_factureren', 10000], ['2026-12', 'verstuurd', 9000]])
})

test('factuurvoorstellen: een afgeleid bedrag telt samen exact op tot de contractwaarde', () => {
  const a = { dienst: 'Beheer', klant: 'Klant', start: '2027-01-01', frequentie: 'maandelijks' as const, duurMaanden: 3, bedrag: 333.33, totaal: 1000, btwPct: 21, moment: 'laatste' as const }
  assert.deepEqual(maakVoorstellen(a).map((v) => v.bedrag_excl), [333.33, 333.33, 333.34])
  // Wie het bedrag of de duur aanpast, krijgt overal zijn eigen bedrag.
  assert.deepEqual(maakVoorstellen({ ...a, bedrag: 330 }).map((v) => v.bedrag_excl), [330, 330, 330])
  assert.deepEqual(maakVoorstellen({ ...a, duurMaanden: 2 }).map((v) => v.bedrag_excl), [333.33, 333.33])
})
