// Partnerboekhouding: een verkoop en haar commissie, een opdracht en haar bedrag, een betaling en haar bewijs gaan samen.
// Lukt een van de twee niet, dan zegt de app dat en klopt het geheel nog.
// Uitvoeren: npx tsx --test tests/partners-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { db, leegDb, rijen } from './hulp-postgrest'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  if (req === '@/lib/audit') return { logAudit: async () => {}, requestMeta: () => ({}) }
  const uit = origineel.call(this, req, parent, isMain) as any
  if (req === 'react') return { ...uit, cache: (f: unknown) => f }
  // De echte insertResilient op de nagebootste databank; ingelogd als partner én als team.
  if (req === '@/lib/supabase/server') return { ...uit, createAdminSupabaseClient: () => admin, requireStaff: async () => ({ id: 'u1' }), isActiveStaff: async () => true, createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', email: null } } }) }, from: (t: string) => admin.from(t) }) }
  return uit
}
const admin = (require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')).createAdminSupabaseClient()
const deals = require('../app/api/admin/partners/[id]/commission-deals/route') as typeof import('../app/api/admin/partners/[id]/commission-deals/route')
const afrekening = require('../app/api/admin/partners/[id]/settle/route') as typeof import('../app/api/admin/partners/[id]/settle/route')
const betalingTeam = require('../app/api/admin/partners/[id]/payments/route') as typeof import('../app/api/admin/partners/[id]/payments/route')
const betalingPartner = require('../app/api/partner/payments/route') as typeof import('../app/api/partner/payments/route')
const opdrachten = require('../app/api/partner/assignments/route') as typeof import('../app/api/partner/assignments/route')

/** Eén verzoek loopt mis: 'fout' = geweigerd, 'antwoord weg' = wel uitgevoerd, maar het antwoord kwam niet aan. */
let mis: ((url: string, methode: string) => 'fout' | 'antwoord weg' | false) | null = null
const databank = globalThis.fetch
globalThis.fetch = (async (u: any, i: any = {}) => {
  const wat = mis?.(String(u), i.method ?? 'GET')
  if (wat === 'fout') return new Response(JSON.stringify(TIMEOUT), { status: 500 })
  const r = await databank(u, i)
  if (wat) throw new TypeError('fetch failed')
  return r
}) as typeof fetch
const weerGoed = () => { db.weiger = null; db.leesfout = null; mis = null }

const PARTNER = 'p1', LEDGER = 'partner_ledger_entries', VERKOOP = 'partner_commission_sales'
const vraag = async (route: any, methode: string, zoek: string, body?: BodyInit) => { const r = await route[methode](new NextRequest(`http://x.test/?${zoek}`, { method: methode, body }), { params: Promise.resolve({ id: PARTNER }) }); return { ...(await r.json()) as any, status: r.status } }
const aantal = (...t: string[]) => t.map((x) => rijen(x).length)

beforeEach(() => {
  leegDb(); mis = null
  rijen('freelancers').push({ id: PARTNER, user_id: 'u1', active: true })
  rijen('partner_commission_deals').push({ id: 'd1', freelancer_id: PARTNER, label: 'Klant', start_date: '2026-06-01', pct_year_1: 10, pct_year_2: 5, pct_year_3: 5, direction: 'we_pay_partner', client_id: null })
})

test('verkoop toevoegen: is de verkoop niet bewaard, dan blijft er geen losse commissie staan', async () => {
  const voegToe = () => vraag(deals, 'PATCH', '', JSON.stringify({ deal_id: 'd1', action: 'add_sale', sale_amount: 1000, sale_date: '2026-12-01' }))
  db.weiger = (t) => (t === VERKOOP ? TIMEOUT : null)
  assert.equal((await voegToe()).status, 400)
  assert.deepEqual(aantal(LEDGER, VERKOOP), [0, 0])
  weerGoed()
  assert.equal((await voegToe()).status, 200)
  assert.deepEqual(aantal(LEDGER, VERKOOP), [1, 1])
  // Kwam er geen antwoord, dan zegt de databank zelf of de verkoop er staat.
  mis = (url, m) => m === 'POST' && url.includes(VERKOOP) && 'antwoord weg'
  assert.equal((await voegToe()).status, 200)
  assert.deepEqual(aantal(LEDGER, VERKOOP), [2, 2])
  weerGoed(); db.weiger = (t) => (t === VERKOOP ? 'weg' : null)
  assert.equal((await voegToe()).status, 400)
  assert.deepEqual(aantal(LEDGER, VERKOOP), [2, 2])
  // Ging het antwoord op de commissie zelf verloren, dan blijft ook die niet los staan.
  weerGoed(); mis = (url, m) => m === 'POST' && url.includes(LEDGER) && 'antwoord weg'
  assert.equal((await voegToe()).status, 400)
  assert.deepEqual(rijen(LEDGER).map((l) => l.id), rijen(VERKOOP).map((v) => v.ledger_id))
  // Is ook dat niet te zien, dan vraagt de app om na te kijken.
  weerGoed(); db.weiger = (t) => (t === VERKOOP ? 'weg' : null); db.leesfout = (t) => (t === VERKOOP ? TIMEOUT : null)
  assert.match((await voegToe()).error, /half bewaard/)
})

test('verkoop aanpassen: niet te zien of ze al afgerekend is = niet aangepast', async () => {
  rijen(LEDGER).push({ id: 'l1', freelancer_id: PARTNER, status: 'settled', amount: 100 })
  rijen(VERKOOP).push({ id: 's1', deal_id: 'd1', freelancer_id: PARTNER, ledger_id: 'l1', sale_amount: 1000, sale_date: '2026-12-01' })
  const pasAan = () => vraag(deals, 'PATCH', '', JSON.stringify({ deal_id: 'd1', action: 'edit_sale', sale_id: 's1', sale_amount: 5000 }))
  db.leesfout = (t) => (t === LEDGER ? TIMEOUT : null)
  assert.equal((await pasAan()).status, 400)
  weerGoed()
  assert.equal((await pasAan()).status, 409)
  assert.equal(rijen(VERKOOP)[0].sale_amount, 1000)
})

test('verwijderen: blijven de posten staan, dan blijft ook de verkoop, de doorverwijzing of de afrekening', async () => {
  for (const [route, zoek, tabel] of [[deals, 'sale_id=s1', VERKOOP], [deals, 'deal_id=d1', 'partner_commission_deals'], [afrekening, 'settlement_id=a1', 'partner_settlements']] as const) {
    db.tabellen[LEDGER] = [{ id: 'l1', freelancer_id: PARTNER, commission_deal_id: 'd1', settlement_id: 'a1', status: 'pending', amount: 100 }]
    db.tabellen[VERKOOP] = [{ id: 's1', deal_id: 'd1', freelancer_id: PARTNER, ledger_id: 'l1' }]
    db.tabellen.partner_settlements = [{ id: 'a1', freelancer_id: PARTNER, status: 'paid' }]
    mis = (url, m) => m === 'DELETE' && url.includes(LEDGER) && 'fout'
    assert.equal((await vraag(route, 'DELETE', zoek)).status, 400, zoek)
    assert.deepEqual(aantal(LEDGER, tabel), [1, 1], zoek)
    weerGoed()
    assert.equal((await vraag(route, 'DELETE', zoek)).status, 200, zoek)
    assert.deepEqual(aantal(LEDGER, tabel), [0, 0], zoek)
  }
})

test('afrekenen: blijft er een afrekening staan zonder haar posten, dan zegt de app dat', async () => {
  rijen(LEDGER).push({ id: 'l1', freelancer_id: PARTNER, status: 'pending', amount: 100, occurred_on: '2026-12-01' })
  db.weiger = (t) => (t === LEDGER ? TIMEOUT : null)
  const r = await vraag(afrekening, 'POST', '', '{}')
  assert.equal(r.status, 500); assert.match(r.error, /een afrekening staan die niet klopt/)
})

test('betaling registreren: kan het bewijs niet opgeladen worden, dan is er niets bewaard', async () => {
  for (const route of [betalingTeam, betalingPartner]) {
    db.tabellen.partner_payments = []
    const registreer = () => {
      const fd = new FormData()
      fd.set('direction', 'we_pay_partner'); fd.set('amount', '100'); fd.set('proof', new File(['x'], 'bewijs.pdf', { type: 'application/pdf' }))
      return vraag(route, 'POST', '', fd)
    }
    mis = (url) => url.includes('/storage/') && 'fout'
    assert.match((await registreer()).error, /bewijs kon niet opgeladen worden/)
    assert.deepEqual(aantal('partner_payments'), [0])
    weerGoed()
    assert.equal((await registreer()).status, 200)
    assert.match(rijen('partner_payments')[0].proof_path, /^partner-payments\/p1\//)
  }
})

test('opdracht afronden: is het bedrag niet geboekt, dan loopt ze nog en rondt de partner ze opnieuw af, één keer geboekt', async () => {
  const rondAf = () => vraag(opdrachten, 'PATCH', '', JSON.stringify({ id: 'o1', status: 'completed' }))
  const storingen = {
    'boeken geweigerd': () => { db.weiger = (t) => (t === LEDGER ? TIMEOUT : null) },
    'niet te lezen of ze al geboekt is': () => { db.leesfout = (t) => (t === LEDGER ? TIMEOUT : null) },
    'geboekt, maar het antwoord ging verloren': () => { mis = (url, m) => m === 'POST' && url.includes(LEDGER) && 'antwoord weg' },
    'ze staat op afgerond, maar het antwoord ging verloren': () => { mis = (_, m) => { if (m !== 'PATCH') return false; mis = null; return 'antwoord weg' } },
  }
  for (const [wat, storing] of Object.entries(storingen)) {
    db.tabellen[LEDGER] = []
    db.tabellen.freelancer_assignments = [{ id: 'o1', freelancer_id: PARTNER, title: 'Montage', status: 'in_progress', origin: 'admin', deal_type: 'fixed', payout: 300, client_id: null }]
    storing()
    const r = await rondAf()
    assert.deepEqual([r.status, rijen('freelancer_assignments')[0].status], [500, 'in_progress'], wat)
    weerGoed()
    assert.equal((await rondAf()).status, 200, wat)
    assert.deepEqual([rijen('freelancer_assignments')[0].status, rijen(LEDGER).map((l) => l.amount)], ['completed', [300]], wat)
  }
})
