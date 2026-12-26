/**
 * Dezelfde facturen geven overal hetzelfde cijfer. Honderden willekeurige facturen, maanden van reeksen en contracten
 * (getekend of niet, geannuleerd, met of zonder eigen factuur, gewerkte uren) gaan door de echte code van Facturen, de
 * Omzetrapportage, de scorecard, de Werkvoorraad, de klantwaarde, Cijfers van NextGenSolutions, het contract, de
 * export voor de boekhouding en de Financiële planning. Wijkt er één af, dan toont ergens een scherm een ander bedrag.
 * Draaien: npx tsx --test tests/cijfers-overal-gelijk.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'node:module'
import { db, leegDb, type Rij } from './hulp-postgrest'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) {
  if (n === 'server-only') return {}
  if (n === 'next/cache') return { revalidatePath: () => undefined }
  if (n === '@/lib/audit') return { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) }
  if (n === '@/lib/bedrijven/afscherming-server') return { vastVoor: async () => null }
  if (n === '@/lib/instellingen/laden') return { ...laad.call(this, n, ...r), magIk: async () => ({ userId: 'u', email: null, isAdmin: true }) }
  if (n === '@/lib/sales/setters') return { ...laad.call(this, n, ...r), setterCostByMonth: async () => Array(12).fill(0) }
  const m = laad.call(this, n, ...r)
  return n === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { OPEN_STATUSSEN } = require('../lib/facturatie/planner-model') as typeof import('../lib/facturatie/planner-model')
const { totalen } = require('../lib/omzet/analyse') as typeof import('../lib/omzet/analyse')
const { scorecard, werkvoorraadPerBedrijf } = require('../lib/ritme/server') as typeof import('../lib/ritme/server')
const { klantWaardeVan } = require('../lib/financieel/fase7-server') as typeof import('../lib/financieel/fase7-server')
const { gefactureerdSolutions } = require('../lib/ngs/levering-server') as typeof import('../lib/ngs/levering-server')
const { laadAflettering } = require('../lib/contracten/aflettering-server') as typeof import('../lib/contracten/aflettering-server')
const { laadPlanning } = require('../lib/financieel/planning/server') as typeof import('../lib/financieel/planning/server')
const rapportage = require('../app/api/admin/revenue/analyse/route') as typeof import('../app/api/admin/revenue/analyse/route')
const exporteer = require('../app/api/admin/invoices/export/route') as typeof import('../app/api/admin/invoices/export/route')
const { billingDateFor, shiftYM } = require('../lib/invoices') as typeof import('../lib/invoices')

const admin: any = createAdminSupabaseClient()
/** Een vaste reeks "willekeurige" getallen, zodat een fout altijd terug te vinden is. */
const dobbel = (zaad: number) => () => { zaad = (zaad + 0x6d2b79f5) | 0; let t = Math.imul(zaad ^ (zaad >>> 15), 1 | zaad); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const uuid = (soort: string, n: number) => `${soort.repeat(8)}-0000-4000-8000-${String(n).padStart(12, '0')}`
const rond = (n: number) => Math.round(n * 100) / 100
const som = <T,>(xs: T[], v: (x: T) => number) => rond(xs.reduce((t, x) => t + v(x), 0))
const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }), NU = vandaag.slice(0, 7)
const KLANTEN = [1, 2, 3, 4].map((n) => uuid('a', n)), BEDRIJVEN = ['nextgenmedia', 'nextgensolutions']

function maakGegevens(zaad: number) {
  const r = dobbel(zaad), kies = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)], cent = () => Math.round(r() * 200_000) / 100 + 1
  const maand = (van: number, tot: number) => shiftYM(NU, Math.floor(r() * (tot - van + 1)) + van)
  const dag = (ym: string) => `${ym}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`
  const contracts: Rij[] = ['signed', 'signed', 'getekend', 'sent', 'viewed', 'draft', 'declined', 'expired', 'cancelled'].map((status, i) => ({ id: uuid('c', i), title: `Contract ${i}`, status, client_id: kies(KLANTEN), contract_waarde_excl: 5000 }))
  const contract = () => (r() < 0.6 ? kies(contracts).id : null)
  const reeksen: Rij[] = Array.from({ length: 8 }, (_, i) => {
    const start = maand(-4, 1), weg = r() < 0.2
    return {
      id: uuid('d', i), client_id: kies(KLANTEN), contract_id: contract(), bedrijf: kies(BEDRIJVEN), description: `Reeks ${i}`, service_slug: null, amount_excl: cent(), vat_pct: 21, amount_incl: null,
      start_month: start, end_month: shiftYM(start, 1 + Math.floor(r() * 9)), invoice_day: kies(['first', 'mid', 'last', 'prev_last']), active: !weg, deleted_at: weg ? '2026-01-01T00:00:00Z' : null,
    }
  })
  const facturen: Rij[] = Array.from({ length: 90 }, (_, i) => {
    const datum = dag(maand(-5, 8)), bedrag = cent(), status = kies(['te_versturen', 'te_versturen', 'te_versturen', 'verstuurd', 'verstuurd', 'betaald', 'gefactureerd', 'geannuleerd'])
    return {
      id: uuid('f', i), client_id: kies(KLANTEN), contract_id: contract(), bedrijf: kies(BEDRIJVEN), kind: 'client', status, invoice_date: datum, invoice_month: datum.slice(0, 7), description: `Factuur ${i}`,
      amount_excl: bedrag, vat_pct: 21, amount_incl: rond(bedrag * 1.21), voorstel_sleutel: r() < 0.15 ? `uren:kaart-${i}:${datum.slice(0, 7)}` : null, cancelled_at: status === 'geannuleerd' ? `${datum}T10:00:00Z` : null,
    }
  })
  const maanden: Rij[] = []
  for (const x of reeksen) {
    for (let m = x.start_month as string; m <= (x.end_month as string); m = shiftYM(m, 1)) {
      const lot = r()
      if (lot < 0.35) continue // nog geen rij: enkel bij de reeks
      const rij: Rij = { id: uuid('e', maanden.length), recurring_id: x.id, month: m, status: kies(['te_versturen', 'verstuurd', 'betaald', 'geannuleerd']), amount_excl: x.amount_excl, vat_pct: 21, amount_incl: null, billing_date: r() < 0.3 ? dag(m) : billingDateFor(m, x.invoice_day), invoice_id: null, verwijderd_op: null }
      if (lot > 0.85) rij.verwijderd_op = '2026-01-02T00:00:00Z'
      else if (lot > 0.65) { // een eigen factuur voor die maand; het contract kent ze soms enkel via de reeks
        const datum = dag(m), bedrag = cent(), id = uuid('b', maanden.length)
        facturen.push({ id, client_id: x.client_id, contract_id: r() < 0.5 ? x.contract_id : null, bedrijf: x.bedrijf, kind: 'client', status: kies(['te_versturen', 'verstuurd', 'betaald']), invoice_date: datum, invoice_month: datum.slice(0, 7), description: 'Eigen maand', amount_excl: bedrag, vat_pct: 21, amount_incl: rond(bedrag * 1.21), voorstel_sleutel: null, cancelled_at: null })
        rij.invoice_id = id; rij.status = 'te_versturen'
      }
      maanden.push(rij)
    }
  }
  // De helft heeft artikelen, die samen het bedrag zijn.
  const regels: Rij[] = []
  for (const f of facturen) {
    if (r() < 0.5) continue
    const a = rond(f.amount_excl * r()), delen = [a, rond(f.amount_excl - a)].filter((d) => d > 0)
    delen.forEach((prijs_excl, i) => regels.push({ id: uuid('9', regels.length), invoice_id: f.id, recurring_id: null, volgnr: i, aantal: 1, prijs_excl, btw_pct: 21, korting_pct: 0, korting_eur: 0, artikel: `Artikel ${i}`, omschrijving: null, bedrijf: f.bedrijf, service_slug: null, is_extra: false, contract_id: null }))
  }
  return { clients: KLANTEN.map((id, i) => ({ id, company_name: `Klant ${i}` })), contracts, recurring_invoices: reeksen, recurring_invoice_months: maanden, invoices: facturen, invoice_lines: regels }
}

/** De regel in gewone woorden, los van de code: wat is gefactureerd, wat staat bij Te factureren. */
type Regel = { datum: string; bedrag: number; klant: string; bedrijf: string; contract: string | null; gef: boolean; telt: boolean; factuur?: boolean }
function volgensDeRegel(t: ReturnType<typeof maakGegevens>): Regel[] {
  const getekend = new Set(t.contracts.filter((c) => ['signed', 'getekend'].includes(c.status)).map((c) => c.id))
  const mag = (c: string | null, uren = false) => uren || !c || getekend.has(c)
  const uit: Regel[] = []
  for (const f of t.invoices) {
    if (f.status === 'geannuleerd') continue
    const reeks = t.recurring_invoices.find((r) => r.id === t.recurring_invoice_months.find((m) => m.invoice_id === f.id)?.recurring_id)
    const contract = f.contract_id ?? reeks?.contract_id ?? null, gef = f.status !== 'te_versturen'
    uit.push({ factuur: true, datum: f.invoice_date, bedrag: f.amount_excl, klant: f.client_id, bedrijf: f.bedrijf, contract, gef, telt: gef || mag(contract, String(f.voorstel_sleutel ?? '').startsWith('uren:')) })
  }
  for (const r of t.recurring_invoices) {
    const basis = { klant: r.client_id, bedrijf: r.bedrijf, contract: r.contract_id }
    for (let m = r.start_month; m <= r.end_month; m = shiftYM(m, 1)) {
      const rij = t.recurring_invoice_months.find((x) => x.recurring_id === r.id && x.month === m)
      if (rij && (rij.invoice_id || rij.verwijderd_op || rij.status === 'geannuleerd')) continue
      const gef = ['verstuurd', 'betaald'].includes(rij?.status)
      if (!gef && !r.active) continue
      uit.push({ ...basis, datum: rij?.billing_date ?? billingDateFor(m, r.invoice_day), bedrag: r.amount_excl, gef, telt: gef || mag(r.contract_id) })
    }
  }
  return uit
}
const perMaand = <T,>(xs: T[], datum: (x: T) => string, bedrag: (x: T) => number) => {
  const uit: Record<string, number> = {}
  for (const x of xs) { const m = datum(x).slice(0, 7); uit[m] = rond((uit[m] ?? 0) + bedrag(x)) }
  return Object.fromEntries(Object.entries(uit).filter(([, v]) => v !== 0).sort())
}

/** De Werkvoorraad toont hele euro's. */
const opEuro = (is: number, hoort: number, wat: string) => assert.ok(Math.abs(is - hoort) <= 0.51, `${wat}: ${is} in plaats van ${hoort}`)

for (let zaad = 1; zaad <= 25; zaad++) {
  test(`ronde ${zaad}: elk scherm toont hetzelfde bedrag`, async () => {
    leegDb()
    const t = maakGegevens(zaad)
    Object.assign(db.tabellen, structuredClone(t))
    const alles = volgensDeRegel(t), gef = alles.filter((x) => x.gef), open = alles.filter((x) => !x.gef && x.telt)
    const van = `${shiftYM(NU, -7)}-01`, tot = `${shiftYM(NU, 20)}-28`

    // Facturen
    const { momenten } = await laadMomenten(admin, van, tot, vandaag)
    assert.deepEqual(perMaand(momenten.filter((m) => ['verstuurd', 'betaald'].includes(m.status)), (m) => m.datum, (m) => m.bedrag_excl), perMaand(gef, (x) => x.datum, (x) => x.bedrag), 'Facturen: gefactureerd')
    assert.deepEqual(perMaand(momenten.filter((m) => OPEN_STATUSSEN.includes(m.status)), (m) => m.datum, (m) => m.bedrag_excl), perMaand(open, (x) => x.datum, (x) => x.bedrag), 'Facturen: te factureren')

    // Omzetrapportage, per maand
    const { feiten } = await (await rapportage.GET()).json()
    for (const m of Object.keys(perMaand(alles, (x) => x.datum, () => 1))) {
      const v = totalen(feiten, { van: `${m}-01`, tot: `${m}-31`, label: m }).gefactureerd / 100
      assert.equal(rond(v), som(gef.filter((x) => x.datum.startsWith(m)), (x) => x.bedrag), `Omzetrapportage ${m}`)
    }

    // Scorecard, per week
    const kaart = await scorecard(admin), rij = kaart.rijen.find((x) => x.key === 'gefactureerd')!
    assert.deepEqual(rij.waarden.map((v) => rond(Number(v))), kaart.weken.map((w) => som(gef.filter((x) => x.datum >= w.van && x.datum <= w.tot), (x) => x.bedrag)), 'Scorecard')

    // Werkvoorraad, per bedrijf
    for (const w of await werkvoorraadPerBedrijf(admin)) {
      opEuro(w.teFactureren, som(open.filter((x) => x.bedrijf === w.bedrijf), (x) => x.bedrag), `Werkvoorraad ${w.bedrijf}: te factureren`)
      opEuro(w.gefactureerd13, som(gef.filter((x) => x.bedrijf === w.bedrijf && x.datum >= kaart.weken[0].van), (x) => x.bedrag), `Werkvoorraad ${w.bedrijf}: gefactureerd`)
    }

    // Klantwaarde, per klant
    for (const k of KLANTEN) {
      const w = await klantWaardeVan(admin, k)
      assert.equal(rond(w.gefactureerd), som(gef.filter((x) => x.klant === k), (x) => x.bedrag), 'Klantwaarde: gefactureerd')
      assert.equal(rond(w.teFactureren), som(open.filter((x) => x.klant === k), (x) => x.bedrag), 'Klantwaarde: nog te factureren')
    }

    // Cijfers van NextGenSolutions
    const solutions = await gefactureerdSolutions(admin)
    assert.deepEqual(perMaand(solutions.filter((x) => x.verstuurd), (x) => x.maand, (x) => x.bedrag), perMaand(gef.filter((x) => x.bedrijf === 'nextgensolutions'), (x) => x.datum, (x) => x.bedrag), 'Cijfers Solutions')
    // "Klaar om te versturen" telt enkel facturen, geen maanden die nog moeten komen.
    assert.deepEqual(perMaand(solutions.filter((x) => !x.verstuurd), (x) => x.maand, (x) => x.bedrag), perMaand(open.filter((x) => x.factuur && x.bedrijf === 'nextgensolutions'), (x) => x.datum, (x) => x.bedrag), 'Cijfers Solutions: klaar om te versturen')

    // Het contract
    for (const [id, a] of await laadAflettering(admin, t.contracts.map((c) => c.id))) {
      assert.equal(a.aflettering.gefactureerdCent / 100, som(gef.filter((x) => x.contract === id), (x) => x.bedrag), `Contract ${id}`)
    }

    // De export voor de boekhouding
    const { NextRequest } = require('next/server') as typeof import('next/server')
    const csv = (await (await exporteer.GET(new NextRequest(`https://app.voorbeeld.test/api?van=${van}&tot=${tot}`))).text()).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
    const kop = csv[0].split(';').map((x) => x.replace(/"/g, '')), kol = kop.findIndex((x) => /totaal excl|excl/i.test(x) && !/prijs/i.test(x))
    assert.ok(kol > 0, `kolommen: ${kop.join(' | ')}`)
    const getal = (s: string) => Number(s.replace(/"/g, '').replace(/\./g, '').replace(',', '.'))
    assert.equal(som(csv.slice(1), (l) => getal(l.split(';')[kol])), som(gef, (x) => x.bedrag), 'Export')

    // Financiële planning, per maand van het boekjaar. Alles vertrok hier na de eerste factuur via Peppol, op de dag van de factuur.
    db.tabellen.factuur_peppol = [{ id: uuid('7', 0), invoice_id: uuid('7', 1), recurring_id: null, maand: null, status: 'verstuurd', verstuurd_op: '2020-01-01T10:00:00Z' }]
    for (const f of db.tabellen.invoices) if (f.status !== 'te_versturen' && f.status !== 'geannuleerd') f.sent_at = `${f.invoice_date}T10:00:00Z`
    for (const m of db.tabellen.recurring_invoice_months) if (['verstuurd', 'betaald'].includes(m.status)) m.sent_at = `${m.billing_date ?? billingDateFor(m.month, t.recurring_invoices.find((x) => x.id === m.recurring_id)!.invoice_day)}T10:00:00Z`
    db.tabellen.app_settings = [{ key: 'fiscaal', value: { bv: { eerste_boekjaar_start: '2026-10-01', eerste_boekjaar_einde: '2027-09-30', boekjaar_einde: '09-30' } } }]
    const plan = await laadPlanning(null)
    assert.equal(plan.basis.length, 12)
    for (const b of plan.basis) {
      const vanMaand = (x: Regel) => x.datum.startsWith(b.maand)
      assert.equal(rond(b.omzetGefactureerd), som(gef.filter(vanMaand), (x) => x.bedrag), `Planning ${b.maand}: gefactureerd`)
      assert.equal(rond(b.omzetTeFactureren), som(open.filter(vanMaand), (x) => x.bedrag), `Planning ${b.maand}: nog te factureren`)
    }
  })
}
