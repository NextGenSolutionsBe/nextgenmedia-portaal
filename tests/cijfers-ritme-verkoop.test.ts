// Cijfers van Ritme en Verkoop: maandreeksen tellen mee, een groot bedrag blijft een grote beslissing,
// getypte notities blijven staan en elke fase van een deal heeft haar plaats in de trechter.
// Uitvoeren: npx tsx --test tests/cijfers-ritme-verkoop.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank } from './hulp-databank'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'
import { bouwFeiten } from '../lib/omzet/analyse'
import { shiftYM } from '../lib/invoices'
import * as ritme from '../lib/ritme/model'
import { FASES, type Fase } from '../lib/ngs/model'
import { SOLUTIONS_STAPPEN, solutionsTrechter } from '../lib/sales/verkoopcijfers'

const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }
const origineel = M._load
const nep: Record<string, unknown> = {
  'server-only': {},
  '@/lib/audit': { logAudit: async () => {} },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }), bewaarInstelling: async () => {} },
  '@/lib/instellingen/edge': {},
  '@/lib/supabase/server': {},
}
M._load = function (req: string, ...rest: unknown[]) { return req in nep ? nep[req] : origineel.call(this, req, ...rest) }
const server = require('../lib/ritme/server') as typeof import('../lib/ritme/server')
const fase7 = require('../lib/financieel/fase7-server') as typeof import('../lib/financieel/fase7-server')
const levering = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')

const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const MAAND = vandaag.slice(0, 7)
const weken = ritme.weken(vandaag, 13)
const reeks = (id: string, x: object = {}) => ({ id, client_id: 'k', description: 'Social media', service_slug: null, amount_excl: 979, start_month: MAAND, end_month: MAAND, invoice_day: 'last', active: true, deleted_at: null, bedrijf: 'nextgenmedia', ...x })
const maand = (recurring_id: string, month: string, x: object = {}) => ({ id: `${recurring_id}-${month}`, recurring_id, month, status: 'verstuurd', amount_excl: null, billing_date: null, invoice_id: null, verwijderd_op: null, ...x })
const factuur = (id: string, x: object = {}) => ({ id, kind: 'client', status: 'verstuurd', amount_excl: 1000, invoice_date: weken[10].van, bedrijf: 'nextgenmedia', ...x })

// ── Gefactureerd in de scorecard ─────────────────────────────────────────────

test('scorecard: een maand van een reeks zonder eigen factuur telt mee, zoals in de Omzetrapportage', async () => {
  const t: Record<string, any[]> = {
    invoices: [factuur('f1'), factuur('f2', { kind: 'wam' }), factuur('f3', { status: 'te_versturen' }), factuur('f4', { amount_excl: 300, invoice_date: weken[11].van })],
    recurring_invoices: [reeks('r1', { start_month: '2026-01', end_month: null }), reeks('weg', { active: false, deleted_at: '2026-01-01' })],
    recurring_invoice_months: [
      maand('r1', '2026-02', { billing_date: weken[10].tot }), // het bedrag van de reeks
      maand('r1', '2026-03', { billing_date: weken[9].van, amount_excl: 500, status: 'betaald' }),
      maand('weg', '2026-03', { billing_date: weken[9].van, amount_excl: 50 }), // vertrokken vóór de reeks stopte
      maand('r1', '2026-04', { billing_date: weken[11].van, invoice_id: 'f4' }), // telt via haar factuur
      maand('r1', '2026-05', { billing_date: weken[11].van, verwijderd_op: '2026-05-01' }),
      maand('r1', '2026-06', { billing_date: weken[11].van, status: 'te_versturen' }),
      maand('r1', '2026-07', { billing_date: weken[11].van, status: 'geannuleerd' }),
    ],
  }
  const rij = (await server.scorecard(nepDatabank(t))).rijen.find((r) => r.key === 'gefactureerd')!
  assert.deepEqual(rij.waarden.slice(8), [0, 550, 1979, 300, 0])
  // Precies wat de Omzetrapportage over dezelfde weken zegt.
  const feiten = bouwFeiten(t.invoices, [], t.recurring_invoices, t.recurring_invoice_months)
  assert.deepEqual(rij.waarden, weken.map((w) => feiten.filter((f) => f.datum >= w.van && f.datum <= w.tot).reduce((s, f) => s + f.bedrag, 0) / 100))
})

test('scorecard: zonder datum op de maand geldt de factuurdag van de reeks', async () => {
  const vorige = shiftYM(MAAND, -1)
  const t = { invoices: [], recurring_invoices: [reeks('r1', { start_month: vorige, invoice_day: 'mid' })], recurring_invoice_months: [maand('r1', vorige)] }
  const w = weken.findIndex((x) => `${vorige}-15` >= x.van && `${vorige}-15` <= x.tot)
  const rij = (await server.scorecard(nepDatabank(t))).rijen.find((r) => r.key === 'gefactureerd')!
  assert.deepEqual(rij.waarden, weken.map((_, i) => (i === w ? 979 : 0)))
})

// ── Gefactureerd bij Cijfers van NextGenSolutions ────────────────────────────

test('Cijfers van NextGenSolutions: een maand Care zonder eigen factuur telt mee, in haar eigen maand', async () => {
  const sol = { bedrijf: 'nextgensolutions' }
  const t = {
    invoices: [factuur('f1', { ...sol, amount_excl: 450, invoice_date: '2026-10-05' }), factuur('open', { ...sol, amount_excl: 200, invoice_date: '2026-12-31', status: 'te_versturen' }), factuur('eigen', { ...sol, amount_excl: 149, invoice_date: '2026-12-31' }), factuur('media')],
    recurring_invoices: [reeks('care', { ...sol, amount_excl: 149, start_month: '2026-10', end_month: null }), reeks('media', { start_month: '2026-10' })],
    recurring_invoice_months: [
      maand('care', '2026-10'), maand('care', '2026-11', { billing_date: '2026-11-30' }),
      maand('care', '2026-12', { invoice_id: 'eigen' }), // telt via haar factuur
      maand('care', '2027-01', { status: 'te_versturen' }), maand('media', '2026-10'),
    ],
  }
  const rijen = await levering.gefactureerdSolutions(nepDatabank(t) as never)
  const som = (verstuurd: boolean, m = '') => rijen.filter((r) => r.verstuurd === verstuurd && r.maand.startsWith(m)).reduce((s, r) => s + r.bedrag, 0)
  assert.deepEqual([som(true), som(true, '2026-10'), som(true, '2026-11'), som(true, '2026-12'), som(false)], [450 + 3 * 149, 599, 149, 149, 200])
  // Is een van de lijsten niet te lezen, dan een fout en geen te laag cijfer.
  for (const tabel of ['invoices', 'recurring_invoices', 'recurring_invoice_months']) await assert.rejects(levering.gefactureerdSolutions(nepDatabank(t, { fout: (x) => x === tabel && 'timeout' }) as never), /timeout/, tabel)
})

// ── Werkvoorraad ─────────────────────────────────────────────────────────────

test('werkvoorraad: maandreeksen tellen aan beide kanten', async () => {
  const straks = (n: number) => shiftYM(MAAND, n)
  const t = {
    invoices: [factuur('f1'), factuur('open', { status: 'te_versturen', amount_excl: 2000 }), factuur('eigen', { status: 'te_versturen', amount_excl: 600 })],
    recurring_invoices: [
      reeks('r1', { start_month: straks(-1), end_month: straks(3) }),
      reeks('zonder-einde', { amount_excl: 10, end_month: null }),
      reeks('sol', { amount_excl: 59, end_month: straks(1), bedrijf: 'nextgensolutions' }),
      reeks('gestopt', { active: false, deleted_at: '2026-01-01', end_month: straks(5) }),
    ],
    recurring_invoice_months: [
      maand('r1', straks(-1), { billing_date: weken[8].van }), // vertrokken: 979 gefactureerd
      maand('r1', straks(1), { invoice_id: 'eigen', status: 'te_versturen' }), // telt via haar factuur
      maand('r1', straks(2), { status: 'te_versturen', amount_excl: 1000 }), // eigen bedrag
      maand('r1', straks(3), { status: 'geannuleerd', verwijderd_op: '2026-12-01' }),
    ],
  }
  const [media, solutions] = await server.werkvoorraadPerBedrijf(nepDatabank(t))
  // 2000 + 600 aan facturen, deze maand 979, over twee maanden 1000 en een jaar van 10 per maand.
  assert.deepEqual([media.teFactureren, media.gefactureerd13], [2600 + 979 + 1000 + 120, 1979])
  assert.equal(media.weken, Math.round((4699 / (1979 / 13)) * 10) / 10)
  assert.deepEqual([solutions.teFactureren, solutions.gefactureerd13], [118, 0])
})

test('werkvoorraad en scorecard: is iets niet te lezen, dan een fout en nooit een gewoon cijfer', async () => {
  const t = { invoices: [factuur('f1'), factuur('open', { status: 'te_versturen', amount_excl: 2000, contract_id: 'c' })], contracts: [{ id: 'c', status: 'sent' }], recurring_invoices: [reeks('r1', { end_month: null })], recurring_invoice_months: [] }
  const stuk = (tabel: string) => nepDatabank(t, { fout: (x) => x === tabel && 'timeout' })
  for (const tabel of ['invoices', 'contracts', 'recurring_invoices', 'recurring_invoice_months']) await assert.rejects(server.werkvoorraadPerBedrijf(stuk(tabel)), /timeout/, tabel)
  for (const tabel of ['invoices', 'opdrachten', 'offertes', 'contracts', 'ngs_deals', 'klant_meetings', 'abm_notities', 'oplevering_versies', 'klant_aanvragen', 'ngs_deal_fases', 'ngs_care', 'app_settings', 'klant_calls', 'recurring_invoice_months']) {
    await assert.rejects(server.scorecard(stuk(tabel)), /timeout/, tabel)
  }
  // Een tabel die er nog niet is (vóór een migratie) telt als leeg.
  assert.ok((await server.scorecard(nepDatabank(t, { fout: (x) => x === 'klant_aanvragen' && 'relation "klant_aanvragen" does not exist' }))).rijen.length > 0)
})

test('werkvoorraad en klantwaarde: een contract dat niet getekend is of niet doorging, telt nog niet; gewerkte uren wel', async () => {
  const open = (id: string, amount_excl: number, contract_id: string | null, x: object = {}) => factuur(id, { status: 'te_versturen', client_id: 'k', amount_excl, contract_id, ...x })
  const t: Record<string, any[]> = {
    contracts: [{ id: 'getekend', status: 'signed' }, { id: 'verstuurd', status: 'sent' }, { id: 'weg', status: 'geannuleerd' }],
    invoices: [
      factuur('gef', { client_id: 'k', contract_id: 'weg' }), open('a', 100, 'getekend'), open('b', 20, null), open('c', 3000, 'verstuurd'), open('d', 5000, 'weg'),
      open('uren', 7, 'verstuurd', { voorstel_sleutel: 'uren:kaart:2026-12' }), open('maand', 8000, null), open('onbekend', 1, 'verwijderd'),
    ],
    recurring_invoices: [reeks('wacht', { amount_excl: 9000, contract_id: 'verstuurd' }), reeks('r1', { amount_excl: 50, contract_id: 'getekend' })],
    recurring_invoice_months: [maand('wacht', shiftYM(MAAND, 1), { status: 'te_versturen', invoice_id: 'maand' }), maand('r1', shiftYM(MAAND, -1), { status: 'betaald', amount_excl: 40 })],
  }
  const [media] = await server.werkvoorraadPerBedrijf(nepDatabank(t))
  assert.equal(media.teFactureren, 100 + 20 + 7 + 1 + 50)
  const w = await fase7.klantWaardeVan(nepDatabank(t), 'k')
  // Met de open maand van de reeks (50), zoals in Facturen en de Werkvoorraad.
  assert.deepEqual([w.gefactureerd, w.teFactureren], [1000 + 40, 100 + 20 + 7 + 1 + 50])
  // Niet te lezen: een fout en geen verkeerd bedrag.
  const stuk = (tabel: string) => nepDatabank(t, { fout: (x) => x === tabel && 'timeout' })
  for (const tabel of ['contracts', 'invoices', 'recurring_invoices', 'recurring_invoice_months', 'cost_entries', 'purchases', 'app_settings']) await assert.rejects(fase7.klantWaardeVan(stuk(tabel), 'k'), /timeout/, tabel)
})

// ── Beslissingen ─────────────────────────────────────────────────────────────

const naam = STANDAARD_WERKING.domeinen.media
const ik = { userId: 'u', email: null, naam, isAdmin: true }
const leg = async (bedrag: unknown) => {
  const t: Record<string, any[]> = { ritme_beslissingen: [] }
  await server.beslissingActie(nepDatabank(t), { actie: 'beslissing.nieuw', titel: 'Nieuwe camera', uitleg: 'De oude is stuk', domein: 'media', bedrag }, ik)
  const b = t.ritme_beslissingen[0]
  return [b.bedrag, b.grootte, b.status]
}

test('een beslissing boven de drempel is groot, hoe het bedrag ook getypt is', async () => {
  for (const [getypt, bedrag] of [['5000', 5000], ['5.000', 5000], ['12.500', 12500], ['5.000,00', 5000], ['12 500', 12500], ['€ 5.000,50', 5000.5], [5000, 5000]] as const) {
    assert.deepEqual(await leg(getypt), [bedrag, 'groot', 'open'], `"${getypt}"`)
  }
  for (const [getypt, bedrag] of [['250,50', 250.5], ['1.000', 1000], ['', null], [null, null], [undefined, null]] as const) {
    assert.deepEqual(await leg(getypt), [bedrag, 'klein', 'aangenomen'], `"${getypt}"`)
  }
})

test('een bedrag dat niet te lezen is of negatief: weigeren, niet stil klein maken', async () => {
  for (const getypt of ['vijfduizend', '5.000 euro', '5000 of 6000', '-5000']) {
    await assert.rejects(leg(getypt), (e: any) => e instanceof server.RitmeFout && e.status === 400 && /bedrag/i.test(e.message), `"${getypt}"`)
  }
})

test('het doel in de scorecard: komma, punt en leeg', () => {
  const doel = (d: unknown) => ritme.leesScorecard({ gefactureerd: { eigenaar: 'Jan', doel: d } }).gefactureerd.doel
  assert.deepEqual(['2,5', '1.500', 1500, 2.5, '', null, 0, '-5', 'veel'].map(doel), [2.5, 1500, 1500, 2.5, null, null, null, null, null])
})

// ── Notities van het weekoverleg ─────────────────────────────────────────────

test('weekoverleg: opnieuw laden laat staan wat er getypt en nog niet bewaard is', () => {
  const [A, B] = ritme.OVERLEG_AGENDA.map((a) => a.key)
  const { notitiesNaLaden } = ritme
  const was = { week: '2026-12-21', notities: { [A]: 'bewaard' } }
  // Zelfde week, na een taak: het getypte blijft, wat een collega intussen bewaarde komt erbij.
  assert.deepEqual(notitiesNaLaden({ [A]: 'bewaard en meer', [B]: 'nieuw' }, was, was), { [A]: 'bewaard en meer', [B]: 'nieuw' })
  assert.deepEqual(notitiesNaLaden({ [A]: 'bewaard en meer' }, was, { week: was.week, notities: { [A]: 'bewaard', [B]: 'van An' } }), { [A]: 'bewaard en meer', [B]: 'van An' })
  assert.equal(notitiesNaLaden({ [A]: '' }, was, was)[A], '')
  // De eerste keer en een andere week: de tekst van die week.
  assert.deepEqual(notitiesNaLaden({ [A]: 'getypt' }, was, { week: '2026-12-28', notities: { [B]: 'andere week' } }), { [B]: 'andere week' })
  assert.deepEqual(notitiesNaLaden({}, { week: '', notities: {} }, was), was.notities)
})

// ── Trechter van Solutions ───────────────────────────────────────────────────

test('verkoopcijfers: elke fase van een deal heeft haar plaats in de trechter', () => {
  const deal = (fase: string) => ({ fase, bron: null, verloren_reden: null, created_at: '2026-12-01' })
  const bereikt: Record<Fase, string> = { afspraak: 'Afspraak', voorstel: 'Voorstel', opvolgen: 'Opvolgen', audit: 'Opvolgen', opvolgen_rapport: 'Opvolgen', won: 'Closed Won', lost: 'Afspraak' }
  for (const f of FASES) {
    const tot = SOLUTIONS_STAPPEN.indexOf(bereikt[f.key])
    assert.ok(tot >= 0, `${f.key} heeft geen plaats`)
    assert.deepEqual(solutionsTrechter([deal(f.key)]).stappen.map((s) => s.aantal), SOLUTIONS_STAPPEN.map((_, i) => (i <= tot ? 1 : 0)), f.key)
  }
  const vier = solutionsTrechter(['afspraak', 'audit', 'opvolgen_rapport', 'won'].map(deal))
  assert.deepEqual(vier.stappen.map((s) => s.aantal), [4, 3, 3, 1])
  assert.equal(vier.open, 3)
})
