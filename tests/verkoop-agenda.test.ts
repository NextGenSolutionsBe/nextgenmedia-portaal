// Verkoopagenda's, de terugkeer van Google en de limiet op mails uit de bellijst (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/verkoop-agenda.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { resultatenWerkmap, type ResultatenExportInvoer } from '../lib/excel/rapporten/resultaten'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
type Rij = Record<string, any>
const ORG = 'org-1'
const stand = { beheerder: true, omgeruild: 0, mails: 0, antwoord: 204, tellen: true }
const links: Rij[] = []
const koppeling: Rij = { id: 'a1', calendar_id: 'cal', access_token: 'plain:tok', refresh_token: null, token_expires_at: new Date(Date.now() + 3600e3).toISOString() }

/** Net genoeg databank: één agendakoppeling en de verstuurde links van de bellijst. */
class Vraag {
  private f: ((r: Rij) => boolean)[] = []; private soort = 'select'; private data: Rij = {}; private telt = false; private een = false
  constructor(private tabel: string) {}
  select(_k?: string, o?: { count?: string }) { if (o?.count) this.telt = true; return this }
  insert(d: Rij) { this.soort = 'insert'; this.data = d; return this }
  update(d: Rij) { this.soort = 'update'; this.data = d; return this }
  delete() { this.soort = 'delete'; return this }
  eq(k: string, v: any) { this.f.push((r) => r[k] === v); return this }
  is(k: string) { this.f.push((r) => r[k] == null); return this }
  gte(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] >= v); return this }
  single() { this.een = true; return this }
  maybeSingle() { this.een = true; return this }
  then(ok: (v: any) => any, nok?: (e: any) => any) { return new Promise((r) => setTimeout(r, 1)).then(() => this.uit()).then(ok, nok) }
  private uit() {
    if (this.tabel === 'sales_calendar_connections') return { data: this.een ? koppeling : [], error: null }
    if (this.tabel !== 'bel_afspraak_links') return { data: this.een ? { id: 'x' } : [], error: null }
    const past = links.filter((r) => this.f.every((g) => g(r)))
    if (this.soort === 'insert' && links.some((l) => l.verzend_sleutel === this.data.verzend_sleutel)) return { data: null, error: { message: 'dubbele sleutel' } }
    if (this.soort === 'insert') { const r = { id: `l${links.length + Math.random()}`, created_at: new Date().toISOString(), verstuurd_op: null, ...this.data }; links.push(r); return { data: r, error: null } }
    if (this.soort === 'update') { past.forEach((r) => Object.assign(r, this.data)); return { data: past.map((r) => ({ id: r.id })), error: null } }
    if (this.soort === 'delete') { for (const r of past) links.splice(links.indexOf(r), 1); return { data: null, error: null } }
    if (this.telt) return stand.tellen ? { count: past.length, data: null, error: null } : { count: null, data: null, error: { message: 'storing' } }
    return { data: this.een ? past[0] ?? null : past, error: null }
  }
}

/** Zoals de mailprovider: dezelfde sleutel is maar één mail. */
const vertrokken = new Set<string>()
const stuurNep = async (m: { idempotencyKey: string }) => {
  await new Promise((r) => setTimeout(r, 5))
  if (!vertrokken.has(m.idempotencyKey)) { vertrokken.add(m.idempotencyKey); stand.mails++ }
  return { ok: true, id: 'm' }
}

const NEP: Record<string, unknown> = {
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => ({ from: (t: string) => new Vraag(t) }), requireAdmin: async () => (stand.beheerder ? { id: 'u1', email: 'u1' } : null), requireStaff: async () => ({ id: 'u1', email: 'u1' }) },
  '@/lib/sales/service': { getOrCreateSalesOrg: async () => ({ id: ORG }) },
  '@/lib/sales/pipelines': { listPipelines: async () => [] },
  '@/lib/clickup': { listClickupMembers: async () => [] },
  '@/lib/email': { baseUrl: () => 'https://app.voorbeeld.test', sendEmail: (m: any) => stuurNep(m), sendEmailMetAfzenderTerugval: (m: any) => stuurNep(m) },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
  '@/lib/leads/google-sheets-server': { SHEET_STATE: 'sheet', SHEET_COOKIE: 's' },
  '@/lib/leads/meta-leads-server': {}, '@/lib/aankoopfacturen/server': {},
  '@/lib/aankoopfacturen/gmail': { GMAIL_STATE: 'gmail', GMAIL_COOKIE: 'g' },
  './server': { BelFout: class extends Error { constructor(m: string, public status = 400) { super(m) } } },
}
const M = Module as unknown as { _load: (req: string, parent: any, isMain: boolean) => unknown }
const oudLaden = M._load
M._load = function (req: string, parent: any, isMain: boolean) {
  if (req in NEP && (req !== './server' || String(parent?.filename ?? '').endsWith('mail-server.ts'))) return NEP[req]
  return oudLaden.call(this, req, parent, isMain)
}
process.env.BELMAIL_GEHEIM = 'test'

const google = require('../lib/sales/google-calendar') as typeof import('../lib/sales/google-calendar')
const gevraagd: { url: string; methode: string; body?: string }[] = []
globalThis.fetch = (async (url: any, init?: any) => { gevraagd.push({ url: String(url), methode: init?.method ?? 'GET', body: init?.body }); return new Response(stand.antwoord === 204 ? null : '{}', { status: stand.antwoord }) }) as typeof fetch

test('verplaatsen: de genodigde wordt verwittigd als dat gevraagd is, anders niet', async () => {
  stand.antwoord = 200
  await google.moveEvent('a1', 'e1', 1, 2, 'Europe/Brussels', true)
  await google.moveEvent('a1', 'e1', 1, 2, 'Europe/Brussels')
  assert.match(gevraagd.at(-2)!.url, /sendUpdates=all$/)
  assert.match(gevraagd.at(-1)!.url, /sendUpdates=none$/)
})

test('uur en details samen: één wijziging, met het nieuwe uur, en de genodigde wordt verwittigd', async () => {
  stand.antwoord = 200
  const voor = gevraagd.length
  await google.werkEventBij('a1', 'e1', { summary: 'Kennismaking', metGenodigde: true, tijd: { start: 0, eind: 60_000, zone: 'Europe/Brussels' } })
  assert.equal(gevraagd.length, voor + 1)
  assert.match(gevraagd.at(-1)!.url, /sendUpdates=all$/)
  const body = JSON.parse(gevraagd.at(-1)!.body!)
  assert.deepEqual([body.summary, body.start.dateTime, body.end.dateTime], ['Kennismaking', '1970-01-01T00:00:00.000Z', '1970-01-01T00:01:00.000Z'])
})

test('annuleren: zegt of Google het item echt weghaalde', async () => {
  stand.antwoord = 204; assert.equal(await google.deleteEvent('a1', 'e1'), null)
  stand.antwoord = 410; assert.equal(await google.deleteEvent('a1', 'e1'), null, 'al weg is ook goed')
  stand.antwoord = 403; assert.match(String(await google.deleteEvent('a1', 'e1')), /403/)
  const token = koppeling.access_token; koppeling.access_token = null
  assert.match(String(await google.deleteEvent('a1', 'e1')), /niet \(meer\) gekoppeld/)
  koppeling.access_token = token
})

const callback = (state: string, cookie?: string) => {
  const req = new NextRequest(`https://app.voorbeeld.test/api/admin/sales/calendar/callback?${new URLSearchParams({ state, code: 'c' })}`, { headers: cookie ? { cookie } : {} })
  return (require('../app/api/admin/sales/calendar/callback/route') as { GET: (r: NextRequest) => Promise<Response> }).GET(req)
}

test('terugkeer van Google: zonder de code uit deze browser wordt niets gekoppeld', async () => {
  const uitkomst = async (state: string, cookie?: string) => new URL((await callback(state, cookie)).headers.get('location')!).searchParams.get('cal')
  const voor = gevraagd.length
  stand.antwoord = 200
  assert.equal(await uitkomst(`${ORG}:n1:Naam:`), 'mislukt', 'geen cookie')
  assert.equal(await uitkomst(`${ORG}:n1:Naam:`, `${google.AGENDA_COOKIE}=n2`), 'mislukt', 'andere code')
  assert.equal(await uitkomst(`${ORG}::Naam:`, `${google.AGENDA_COOKIE}=`), 'mislukt', 'lege code')
  assert.equal(await uitkomst('iets-anders:n1:Naam:', `${google.AGENDA_COOKIE}=n1`), 'mislukt', 'andere organisatie')
  assert.equal(gevraagd.length, voor, 'Google werd nooit gevraagd')
  await uitkomst(`${ORG}:n1:Naam:`, `${google.AGENDA_COOKIE}=n1`)
  assert.ok(gevraagd.length > voor, 'met de juiste code gaat het verder')
  stand.beheerder = false
  assert.match((await callback(`${ORG}:n1:Naam:`, `${google.AGENDA_COOKIE}=n1`)).headers.get('location')!, /\/login$/)
  stand.beheerder = true
})

test('mail uit de bellijst: een salvo raakt nooit voorbij de daglimiet, en zonder teller vertrekt er niets', async () => {
  const { verstuurBelMail } = require('../lib/bellijsten/mail-server') as typeof import('../lib/bellijsten/mail-server')
  const { BEL_MAIL_MAX_PER_DAG } = require('../lib/bellijsten/mail') as typeof import('../lib/bellijsten/mail')
  const nu = new Date().toISOString()
  for (let i = 0; i < BEL_MAIL_MAX_PER_DAG - 1; i++) links.push({ id: `oud${i}`, created_at: nu, verstuurd_op: nu, afzender_id: 'u1' })
  const lead = { id: 'lead', contactpersoon: null } as never
  const ik = { userId: 'u1', email: 'u1', naam: 'Jan', persoonId: null }
  const stuur = () => verstuurBelMail({ from: (t: string) => new Vraag(t) } as never, lead, ik, {
    aan: ['jan', 'voorbeeld.test'].join('@'), onderwerp: 'Hallo', tekst: 'Tekst', knop: '', knop2: '', merk: 'nextgenmedia', soort: null, verzend_sleutel: crypto.randomUUID(),
  }, null)
  await Promise.allSettled(Array.from({ length: 6 }, stuur))
  assert.ok(stand.mails <= 1, `${stand.mails} mails`)
  assert.equal(links.filter((l) => !l.verstuurd_op).length, 0, 'een geweigerde poging laat niets achter')
  stand.tellen = false
  const voor = stand.mails
  await assert.rejects(stuur(), /lukte even niet/)
  assert.equal(stand.mails, voor)
})

test('mail uit de bellijst: elke sleutel twee keer tegelijk raakt ook niet voorbij de daglimiet', async () => {
  const { verstuurBelMail } = require('../lib/bellijsten/mail-server') as typeof import('../lib/bellijsten/mail-server')
  const { BEL_MAIL_MAX_PER_DAG } = require('../lib/bellijsten/mail') as typeof import('../lib/bellijsten/mail')
  stand.tellen = true
  const stuur = (sleutel: string) => verstuurBelMail({ from: (t: string) => new Vraag(t) } as never, { id: 'lead', contactpersoon: null } as never, { userId: 'u1', email: 'u1', naam: 'Jan', persoonId: null }, {
    aan: ['jan', 'voorbeeld.test'].join('@'), onderwerp: 'Hallo', tekst: 'Tekst', knop: '', knop2: '', merk: 'nextgenmedia', soort: null, verzend_sleutel: sleutel,
  }, null)
  const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms))
  for (const tussen of [0, 2, 4, 8]) {
    links.length = 0; vertrokken.clear()
    await Promise.allSettled(Array.from({ length: 150 }, async (_, i) => {
      await wacht(i % 7)
      const sleutel = crypto.randomUUID()
      await Promise.allSettled([stuur(sleutel), wacht(tussen).then(() => stuur(sleutel))])
    }))
    assert.ok(vertrokken.size <= BEL_MAIL_MAX_PER_DAG, `${vertrokken.size} mails bij ${tussen} ms`)
    const geteld = new Set(links.filter((l) => l.verstuurd_op).map((l) => `belmail-${l.verzend_sleutel}`))
    assert.deepEqual([...vertrokken].filter((k) => !geteld.has(k)), [], 'elke vertrokken mail telt mee')
  }
  // Een gewone dubbele klik: één mail, en beide keren goed.
  links.length = 0; vertrokken.clear()
  const sleutel = crypto.randomUUID()
  await Promise.all([stuur(sleutel), stuur(sleutel)])
  assert.equal(vertrokken.size, 1)
  assert.equal((await stuur(sleutel)).al_verstuurd, true)
})

test('resultaten in Excel: een setter ziet geen rendement, een beheerder wel', () => {
  const inv = (isAdmin: boolean): ResultatenExportInvoer => ({
    monthParam: '2027-01-01', payouts: [], isAdmin,
    stats: [{ setter: { id: 's', name: 'Jan', hourly_rate_cents: 2000, commission_pct: 7 }, seconds: 3600, earnedCents: 2000, appointments: 1, won: 1, lost: 0, open: 0, dealValueCents: 100000, commissionCents: 7000, totalCents: 9000, gewogenOmzetCents: 90000, resultaatCents: 81000, roi: 9,
      deals: [{ id: 'd', bedrijf: 'X', dealValueCents: 100000, tijdsbelasting: 0.9, gewogenCents: 90000, commissionCents: 7000 }] }],
  })
  const tabel = (admin: boolean, naam: string) => resultatenWerkmap(inv(admin)).bladen.find((b) => b.naam === naam)!.blokken[0] as unknown as { kolommen: { kop: string }[]; rijen: unknown[][]; totaal: unknown[] }
  for (const naam of ['Per setter', 'Gewonnen deals']) for (const admin of [true, false]) {
    const t = tabel(admin, naam)
    assert.equal(t.rijen[0].length, t.kolommen.length)
    assert.equal(t.totaal.length, t.kolommen.length)
    assert.equal(t.kolommen.some((k) => /gewogen|resultaat|roi|tijdsbelasting|factor/i.test(k.kop)), admin, naam)
  }
  assert.equal(tabel(false, 'Gewonnen deals').kolommen.at(-1)!.kop, 'Commissie')
})
