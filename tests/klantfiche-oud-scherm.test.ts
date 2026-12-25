/**
 * Een klantfiche die open bleef staan: wat intussen elders ingevuld werd of erbij kwam, blijft staan. Het scherm
 * stuurt enkel wat je zelf veranderde.
 * Draaien: npx tsx --test tests/klantfiche-oud-scherm.test.ts
 */
import { open, server, nep } from './hulp-scherm'
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { NextRequest } from 'next/server'

const KLANT = '11111111-1111-4111-8111-111111111111'
let db: ReturnType<typeof nepDatabank>
const gebruiker = { auth: { getUser: async () => ({ data: { user: { id: 'team', email: null } } }) }, from: (t: string) => db.from(t) }
nep['@/lib/supabase/server'] = { createAdminSupabaseClient: () => db, createClient: async () => gebruiker, isActiveStaff: async () => true }
nep['@/lib/bedrijven/afscherming-server'] = { magKlantZien: async () => true, vastVoor: async () => null }
nep['@/lib/audit'] = { logAudit: async () => {}, requestMeta: () => ({}) }
nep['@/lib/content/metricool-plannen-server'] = {}
nep['@/lib/klanten/logins-opruimen'] = {}

/** De fiche zoals de pagina ze gaf, en wat het scherm bij elk bewaren stuurde. */
async function fiche(o: { social?: Rij } = {}) {
  const klant = { id: KLANT, company_name: 'Bakkerij Voorbeeld', contact_name: 'Jan', niche: null, website_url: null, btw_nummer: null, adres_straat: null, adres_postcode: null, adres_gemeente: null, adres_land: null, facturatie_email: null }
  db = nepDatabank({
    clients: [{ ...klant }], user_roles: [{ user_id: 'team', role: 'admin' }],
    client_services: [{ id: 's1', client_id: KLANT, service_slug: 'webdesign', active: true, config: { maintenance_included: true } }, ...(o.social ? [{ id: 's2', client_id: KLANT, service_slug: 'social-media', active: true, config: { ...o.social } }] : [])],
    service_contracts: [{ id: 'c1', client_id: KLANT, service_slug: 'webdesign', model: 'webdesign_project', start_date: '2026-01-15', end_date: '2027-01-15', config: { contract_months: 12 } }],
  })
  const { ClientEditForm } = await import('../app/admin/clients/[id]/client-edit-form')
  const route = await import('../app/api/admin/clients/[id]/route')
  const verstuurd: Rij[] = []
  server.antwoord = async (v) => {
    if (!v.url.endsWith(KLANT)) return {}
    verstuurd.push(v.body)
    const r = await route.PATCH(new NextRequest(`http://app.test${v.url}`, { method: 'PATCH', body: JSON.stringify(v.body) }), { params: Promise.resolve({ id: KLANT }) })
    const j = await r.json()
    return r.ok ? j : new Error(j.error)
  }
  const scherm = await open(createElement(ClientEditForm, {
    client: klant, services: ['webdesign', ...(o.social ? ['social-media'] : [])], serviceContracts: { webdesign: { start_month: '2026-01', contract_months: 12 } },
    socialConfig: o.social ?? {}, adsConfig: {}, webdesignConfig: { maintenance_included: true },
  }))
  await scherm.klik('Klant & diensten bewerken')
  const bewaar = () => scherm.klik(scherm.knoppen().find((k: string) => /Opslaan|Bewaren/.test(k))!)
  const dienst = (slug: string) => db.tabellen.client_services.find((s) => s.service_slug === slug)
  return { scherm, verstuurd, bewaar, dienst, klant: db.tabellen.clients[0] }
}

test('een adres invullen in een oude fiche laat al de rest staan', async () => {
  const f = await fiche()
  // Intussen: de klant aanvaardt een offerte met een socialmediapakket, en iemand vult zijn gegevens aan in Facturen.
  db.tabellen.client_services.push({ id: 's2', client_id: KLANT, service_slug: 'social-media', active: true, config: { posts: 12, reels: 4, stories: 8 } })
  Object.assign(f.klant, { btw_nummer: 'BE0403170701', adres_postcode: '3500', adres_gemeente: 'Hasselt' })
  await f.scherm.typ('Straat en nummer', 'Kerkstraat 1')
  await f.bewaar()
  assert.deepEqual(f.verstuurd, [{ adres_straat: 'Kerkstraat 1', services: ['webdesign'], services_bij_openen: ['webdesign'] }])
  assert.deepEqual([f.klant.adres_straat, f.klant.btw_nummer, f.klant.adres_postcode, f.klant.adres_gemeente, f.klant.contact_name], ['Kerkstraat 1', 'BE0403170701', '3500', 'Hasselt', 'Jan'])
  assert.deepEqual([f.dienst('social-media')!.active, f.dienst('social-media')!.config], [true, { posts: 12, reels: 4, stories: 8 }])
  assert.deepEqual([f.dienst('webdesign')!.active, f.dienst('webdesign')!.config], [true, { maintenance_included: true }])
  assert.equal(db.tabellen.service_contracts.find((c) => c.service_slug === 'webdesign')!.start_date, '2026-01-15')
})

test('een dienst uitvinken zet enkel die dienst stop, terug aanvinken haalt ze terug', async () => {
  const f = await fiche({ social: { posts: 12, reels: 4, stories: 8, channels: ['meta'] } })
  await f.scherm.klik('Social Media Management')
  await f.bewaar()
  assert.deepEqual([f.dienst('social-media')!.active, f.dienst('social-media')!.config.removed, f.dienst('social-media')!.config.posts], [false, true, 12])
  assert.equal(f.dienst('webdesign')!.active, true)
  // De pagina toont nog de fiche van bij het openen: opnieuw openen mag de dienst niet stil terugzetten.
  const g = await fiche()
  db.tabellen.client_services.push({ id: 's2', client_id: KLANT, service_slug: 'social-media', active: false, config: { posts: 12, removed: true } })
  await g.scherm.klik('Social Media Management')
  await g.bewaar()
  assert.equal('removed' in g.dienst('social-media')!.config, false)
  assert.equal(g.dienst('social-media')!.config.posts, 12)
})

test('enkel het aantal reels aanpassen laat posts en stories staan zoals een collega ze intussen zette', async () => {
  const f = await fiche({ social: { posts: 8, reels: 2, stories: 4, channels: ['meta'] } })
  f.dienst('social-media')!.config = { posts: 12, reels: 2, stories: 8, channels: ['meta', 'linkedin'] }
  await f.scherm.typ('Reels', '6')
  await f.bewaar()
  assert.deepEqual(f.dienst('social-media')!.config, { posts: 12, reels: 6, stories: 8, channels: ['meta', 'linkedin'] })
  const contract = db.tabellen.service_contracts.find((c) => c.service_slug === 'social-media')!
  assert.deepEqual([contract.config.posts, contract.config.reels, contract.config.stories], [12, 6, 8])
})

test('een kanaal aan- of uitvinken laat staan wat een collega er intussen bij zette', async () => {
  const f = await fiche({ social: { posts: 12, channels: ['meta', 'pinterest'] } })
  f.dienst('social-media')!.config = { posts: 12, channels: ['meta', 'pinterest', 'linkedin'] }
  await f.scherm.klik('TikTok'); await f.scherm.klik('Pinterest')
  await f.bewaar()
  assert.deepEqual([...f.dienst('social-media')!.config.channels].sort(), ['linkedin', 'meta', 'tiktok'])
  // Een stopgezette dienst terug aanzetten: haar oude kanalen stonden niet op het scherm, dus geldt wat je aanvinkt.
  const g = await fiche()
  db.tabellen.client_services.push({ id: 's2', client_id: KLANT, service_slug: 'social-media', active: false, config: { channels: ['meta', 'linkedin'], removed: true } })
  await g.scherm.klik('Social Media Management'); await g.scherm.klik('TikTok')
  await g.bewaar()
  assert.deepEqual(g.dienst('social-media')!.config.channels, ['tiktok'])
})

test('een nieuwe dienst krijgt de gewone beginwaarden, en een advertentiebudget van 1.500 is vijftienhonderd', async () => {
  const f = await fiche()
  await f.scherm.klik('Google Advertising')
  await f.scherm.typ('500', '1.500')
  await f.bewaar()
  assert.deepEqual([f.dienst('ads')!.active, f.dienst('ads')!.config], [false, { budget: 1500 }])
  assert.equal(db.tabellen.service_contracts.find((c) => c.service_slug === 'ads')!.config.budget, 1500)
})
