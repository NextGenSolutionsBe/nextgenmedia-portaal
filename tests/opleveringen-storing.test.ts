// Opleveringen terwijl de databank hapert: er gaat geen bestand weg van een oplevering die je niet mag zien, delen telt bij
// het juiste bedrijf en "Alle gebruikers" is nooit stil onvolledig. Uitvoeren: npx tsx --test tests/opleveringen-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OPL = ID(1), VERSIE = ID(2), BESTAND = ID(3), KLANT = ID(4), LOGIN = ID(5)
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const STORING = 'canceling statement due to statement timeout'

let bank: any, gewist = 0, magZien = true, teller: string[] = []
const M = Module as any, vorige = M._load
const NEP: Record<string, any> = {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => bank },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: 'u', naam: 'Team', email: null }), leesInstellingen: async () => ({ werking: { opleveringen: { bewaar_dagen: 3 } } }) },
  '@/lib/opleveringen-toegang': { magOpleveringZien: async () => magZien },
  '@/lib/opleveringen-server': { BUCKET: 'opleveringen', tekenBestand: async () => 'https://app.test/x', wisBestanden: async () => { gewist++ } },
  '@/lib/team/medewerkers-server': { controleVoor: async (_u: string, o: { soort: string }) => { teller.push(o.soort); return null } },
  '@/lib/branding/server': { brandingNaOplevering: async () => 0 },
}
M._load = function (req: string, parent: unknown, isMain: boolean) {
  return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const bestand = require('../app/api/admin/opleveringen/bestanden/[bid]/route') as typeof import('../app/api/admin/opleveringen/bestanden/[bid]/route')
const versie = require('../app/api/admin/opleveringen/[id]/versies/[vid]/route') as typeof import('../app/api/admin/opleveringen/[id]/versies/[vid]/route')
const { laadOntvangers } = require('../lib/opleveringen-ontvangers-server') as typeof import('../lib/opleveringen-ontvangers-server')

function zet(mis?: string) {
  bank = nepDatabank({
    opleveringen: [{ id: OPL, titel: 'Dashboard', bedrijf: 'nextgensolutions', client_id: KLANT }],
    oplevering_versies: [{ id: VERSIE, oplevering_id: OPL, gepubliceerd_op: null, verwijderd_op: null }],
    oplevering_bestanden: [{ id: BESTAND, versie_id: VERSIE, oplevering_id: OPL, pad: 'a/b.pdf', status: 'klaar' }],
    clients: [{ id: KLANT, company_name: 'Bakkerij Voorbeeld', contact_name: 'An', email: adres('info'), owner_user_id: LOGIN }],
    client_users: [{ id: ID(6), client_id: KLANT, email: adres('jan'), name: 'Jan', active: true, permissions: { opleveringen: { view: true } }, created_at: '2026-12-01' }],
  })
  if (mis) bank.fout = (t: string, s: string) => (`${t}.${s}` === mis ? STORING : undefined)
  bank.auth = { admin: { getUserById: async () => ({ data: { user: { email: adres('an'), user_metadata: { full_name: 'An' } } } }) } }
}
beforeEach(() => { gewist = 0; magZien = true; teller = []; console.error = () => {} })

test('bestand verwijderen: is niet te lezen bij welke oplevering het hoort, dan gaat er niets weg', async () => {
  const wis = async () => (await bestand.DELETE(new NextRequest('http://app.test/api', { method: 'DELETE' }), { params: Promise.resolve({ bid: BESTAND }) })).status
  magZien = false // iemand die deze oplevering niet mag zien
  zet('oplevering_bestanden.select')
  assert.deepEqual([await wis(), gewist, bank.tabellen.oplevering_bestanden.length], [500, 0, 1])
  bank.fout = null
  assert.deepEqual([await wis(), gewist, bank.tabellen.oplevering_bestanden.length], [404, 0, 1])
  magZien = true
  assert.deepEqual([await wis(), gewist, bank.tabellen.oplevering_bestanden.length], [200, 1, 0])
})

test('versie delen: is de oplevering niet te lezen, dan wordt er niets gedeeld en telt ze niet bij het andere bedrijf', async () => {
  const deel = async () => (await versie.PATCH(new NextRequest('http://app.test/api', { method: 'PATCH', body: JSON.stringify({ publiceer: true }) }), { params: Promise.resolve({ id: OPL, vid: VERSIE }) })).status
  zet('opleveringen.select')
  assert.deepEqual([await deel(), teller, bank.tabellen.oplevering_versies[0].gepubliceerd_op], [500, [], null])
  bank.fout = null
  assert.deepEqual([await deel(), teller], [200, ['solutions_oplevering']])
  assert.ok(bank.tabellen.oplevering_versies[0].verloopt_op)
})

test('klant verwittigen: zijn de accounts niet te lezen, dan een fout en geen lijst waar mensen in ontbreken', async () => {
  zet('client_users.select')
  await assert.rejects(laadOntvangers(bank, KLANT), /timeout/)
  bank.fout = null
  assert.deepEqual((await laadOntvangers(bank, KLANT)).ontvangers.map((o) => o.soort), ['eigenaar', 'gebruiker', 'klantadres'])
  // Vóór de migratie bestaat de tabel niet: dan gewoon het hoofdaccount en het klantadres.
  bank.fout = (t: string) => (t === 'client_users' ? 'relation "client_users" does not exist' : undefined)
  assert.equal((await laadOntvangers(bank, KLANT)).ontvangers.length, 2)
})

test('klant verwittigen: is het hoofdaccount niet te lezen, dan een fout; bestaat die login niet meer, dan de anderen', async () => {
  zet()
  const auth = (status: number) => { bank.auth.admin.getUserById = async () => ({ data: { user: null }, error: { message: 'x', status } }) }
  for (const status of [0, 503]) { // een storing gooit niet, ze komt als fout mee in het antwoord
    auth(status)
    await assert.rejects(laadOntvangers(bank, KLANT), /hoofdaccount van de klant is even niet te lezen/, String(status))
  }
  auth(404)
  assert.deepEqual((await laadOntvangers(bank, KLANT)).ontvangers.map((o) => o.soort), ['gebruiker', 'klantadres'])
})

test('bestand opgeladen maar de opslag even niet na te kijken: dat zeggen we, nooit "niet aangekomen"', async () => {
  let lijst: any
  const klaar = async () => {
    const r = await bestand.PATCH(new NextRequest('http://app.test/api', { method: 'PATCH', body: JSON.stringify({}) }), { params: Promise.resolve({ bid: BESTAND }) })
    return [r.status, (await r.json()).error ?? null]
  }
  zet()
  bank.storage = { from: () => ({ list: async () => lijst }) }
  bank.tabellen.oplevering_bestanden[0].status = 'uploaden'
  lijst = { data: null, error: { message: STORING } }
  const [status, fout] = await klaar()
  assert.equal(status, 500)
  assert.doesNotMatch(String(fout), /niet \(volledig\) aangekomen/)
  assert.equal(bank.tabellen.oplevering_bestanden[0].status, 'uploaden')
  lijst = { data: [], error: null }
  assert.equal((await klaar())[0], 400)
  lijst = { data: [{ name: 'b.pdf', metadata: { size: 10 } }], error: null }
  assert.deepEqual([await klaar(), bank.tabellen.oplevering_bestanden[0].status], [[200, null], 'klaar'])
})
