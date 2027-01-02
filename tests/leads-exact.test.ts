// Leads van buiten (websiteformulier, Meta): een vreemde typt de naam en het adres, dus enkel een
// exacte overeenkomst mag aan een bestaande klant of kaart hangen, en een aanvraag gaat nooit verloren.
// Uitvoeren: npx tsx --test tests/leads-exact.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { bevatAdres, zelfdeNaam, klantVoorLead } from '../lib/leads/bestaand'

let tabellen: Record<string, any[]> = {}

/** Zoals Postgres en PostgREST het doen: % en * = eender wat, _ = één teken, \ ervoor = letterlijk. */
function ilike(waarde: unknown, patroon: string): boolean {
  let re = ''
  const p = patroon.replace(/\*/g, '%')
  for (let i = 0; i < p.length; i++) {
    let c = p[i]
    if (c === '%') { re += '.*'; continue }
    if (c === '_') { re += '.'; continue }
    if (c === '\\') c = p[++i] ?? '\\'
    re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return waarde != null && new RegExp(`^${re}$`, 'is').test(String(waarde))
}

const nepAdmin = () => ({
  from(naam: string) {
    let rijen = [...(tabellen[naam] ??= [])]
    let n = Infinity
    const q: any = {
      select: () => q, order: () => q,
      limit: (x: number) => { n = x; return q },
      in: (k: string, w: any[]) => { rijen = rijen.filter((r) => w.includes(r[k])); return q },
      is: (k: string, w: any) => { rijen = rijen.filter((r) => (r[k] ?? null) === w); return q },
      ilike: (k: string, w: string) => { rijen = rijen.filter((r) => ilike(r[k], w)); return q },
      insert: (r: any) => { const rij = { id: `nieuw-${tabellen[naam].length + 1}`, ...r }; tabellen[naam].unshift(rij); rijen = [rij]; return q },
      single: async () => ({ data: rijen[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: rijen[0] ?? null, error: null }),
      then: (ok: any, nok: any) => Promise.resolve({ data: rijen.slice(0, n), error: null }).then(ok, nok),
    }
    return q
  },
}) as any

const notities: { kaart: string; tekst: string }[] = []
const M = Module as any
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: nepAdmin }
  if (req === '@/lib/opdrachten-notities') return { voegNotitieToe: async (_a: any, kaart: string, tekst: string) => { notities.push({ kaart, tekst }); return { id: 'n' } } } // bewaard; null = niet bewaard
  if (req === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ werking: {} }) }
  if (req === '@/lib/leads/google-sheets-server') return {}
  return origineel.call(this, req, parent, isMain)
}
const { POST } = require('../app/api/leads/website/route') as typeof import('../app/api/leads/website/route')
const { zoekLopend } = require('../lib/leads/meta-leads-server') as typeof import('../lib/leads/meta-leads-server')

const mail = (naam: string, domein = 'voorbeeld.test') => [naam, domein].join('@')
const TOKEN = 'geheim-token-voor-de-test'
process.env.WEBSITE_LEAD_TOKEN = TOKEN
let ip = 0
const stuur = async (body: Record<string, unknown>, token = TOKEN) => {
  const r = await POST({ headers: { get: (k: string) => (k === 'x-lead-token' ? token : `10.0.0.${++ip}`) }, json: async () => body } as any)
  return { status: r.status, ...(await r.json()) }
}
const klanten = () => [
  { id: 'k1', company_name: 'Bakkerij Test BV', email: mail('info'), archived_at: null },
  { id: 'k2', company_name: 'A_B', email: mail('jan.p'), archived_at: null },
  { id: 'k3', company_name: 'Oud', email: mail('oud'), archived_at: '2026-01-01' },
]

test('e-mailadres enkel als geheel', () => {
  const adres = mail('jan')
  assert.equal(bevatAdres(`Contact: Jan\nE-mail: ${adres}\nTelefoon: 1`, adres), true)
  assert.equal(bevatAdres(`Mail ${adres.toUpperCase()}.`, adres), true)
  assert.equal(bevatAdres(mail('stefjan'), adres), false)
  assert.equal(bevatAdres(`${adres}.com`, adres), false)
  assert.equal(bevatAdres(mail('a+b'), mail('a+b')), true)
  assert.equal(bevatAdres('tekst', ''), false)
})

test('een naam zonder letters of cijfers is nooit gelijk', () => {
  assert.equal(zelfdeNaam('Acme B.V.', 'acme bv'), true)
  for (const n of ['-', '...', '日本', '']) assert.equal(zelfdeNaam(null, n), false, n)
})

test('jokers in naam of adres vinden geen klant, een exacte wel', async () => {
  tabellen = { clients: klanten() }
  const a = nepAdmin()
  for (const bedrijf of ['%', '*', 'ba*', 'Bakkerij%', '_%']) assert.equal(await klantVoorLead(a, { email: '', bedrijf }), null, bedrijf)
  for (const email of ['%@%.%', '*@*.*', mail('jan_p')]) assert.equal(await klantVoorLead(a, { email, bedrijf: '' }), null, email)
  assert.equal(await klantVoorLead(a, { email: mail('INFO'), bedrijf: '' }), 'k1')
  assert.equal(await klantVoorLead(a, { email: mail('niemand'), bedrijf: 'bakkerij test bv' }), 'k1')
  assert.equal(await klantVoorLead(a, { email: '', bedrijf: 'a_b' }), 'k2')
  assert.equal(await klantVoorLead(a, { email: mail('oud'), bedrijf: 'Oud' }), null, 'gearchiveerd telt niet')
})

test('formulier met een joker als bedrijf wordt een gewone kaart zonder klant', async () => {
  tabellen = { clients: klanten(), opdrachten: [] }
  const r = await stuur({ bedrijf: 'ba*', telefoon: '0470000000', site: 'solutions' })
  assert.equal(r.bestaand, false)
  assert.equal(tabellen.opdrachten[0].client_id, null)
  assert.equal(tabellen.opdrachten[0].klant_vrij, 'ba*')
})

test('bedrijf "-" komt niet op de kaart van een andere klant', async () => {
  tabellen = { clients: klanten(), opdrachten: [{ id: 'van-klant', status: 'open', klant_vrij: null, omschrijving: null, client_id: 'k1' }] }
  const r = await stuur({ bedrijf: '-', naam: 'Piet', email: mail('piet') })
  assert.equal(r.bestaand, false)
  assert.notEqual(r.opdrachtId, 'van-klant')
})

test('dezelfde prospect nog eens: een notitie op zijn kaart, met wie het stuurde', async () => {
  tabellen = { clients: [], opdrachten: [{ id: 'kaart', status: 'open', klant_vrij: 'Acme BV', omschrijving: `E-mail: ${mail('stefjan')}`, client_id: null }] }
  notities.length = 0
  const r = await stuur({ bedrijf: 'ACME bv', naam: 'Piet', email: mail('piet'), telefoon: '0470000000', bericht: 'Bel me' })
  assert.deepEqual([r.bestaand, r.opdrachtId], [true, 'kaart'])
  assert.equal(notities[0].tekst, `Websiteaanvraag ontvangen\nContact: Piet\nE-mail: ${mail('piet')}\nTelefoon: 0470000000\nBel me`)
  assert.equal((await stuur({ naam: 'Jan', email: mail('jan') })).bestaand, false, 'een langer adres is iemand anders')
  assert.equal(zoekLopend([{ id: 'x', email: mail('stefjan'), tel: [] }], { email: mail('jan'), telefoon: '' }), null)
  assert.equal(zoekLopend([{ id: 'x', email: `e-mail: ${mail('jan')}`, tel: [] }], { email: mail('jan'), telefoon: '' }), 'x')
})

test('fout token is altijd 401, ook met een vreemd teken en dezelfde lengte', async () => {
  for (const t of ['', 'x', `${TOKEN.slice(0, -1)}x`, `${TOKEN.slice(0, -1)}é`]) assert.equal((await stuur({}, t)).status, 401, t)
  assert.equal((await stuur({})).status, 400)
})
