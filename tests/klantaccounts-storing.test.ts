// Klanten en hun accounts aanmaken terwijl de databank hapert: nooit een half account, nooit een dubbele klant en nooit
// "gelukt" als er iets niet bewaard is. Uitvoeren: npx tsx --test tests/klantaccounts-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TEAM = ID(1), KLANT = ID(2), LOGIN = ID(3)
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const STORING = 'canceling statement due to statement timeout'

let bank: any, accounts: string[] = [], nietWeg = 0, uitgelogd = true, gewist: string[] = [], intern: (id: string) => Promise<string | null>
const M = Module as any, vorige = M._load
const NEP: Record<string, any> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => bank, isActiveStaff: async () => true, requireAdmin: async () => ({ id: TEAM, email: null }),
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: TEAM } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { role: 'admin' }, error: null }) }) }) }) }),
    insertResilient: (admin: any, tabel: string, rij: any, o: any) => admin.from(tabel).insert(rij).select(o.select).single(),
  },
  '@/lib/instellingen/laden': { magIk: async () => ({ userId: TEAM, naam: 'Team', email: null, isAdmin: true }) },
  '@/lib/bedrijven/afscherming-server': { magKlantKoppelen: async () => true },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/twofa/kern': { herbevestigAdmin: async () => ({ ok: true }) },
  '@/lib/twofa/server': { interneRol: (id: string) => intern(id), wachtwoordKlopt: async () => true, trekAlleSessiesIn: async () => uitgelogd },
  '@/lib/twofa/meldingen': { stuurBeveiligingsmelding: async () => undefined },
  '@/lib/twofa/route': { csrfFout: () => null, eigenAccount: async () => ({ ok: true, sessie: { user: { email: null } }, kern: { opslag: { lees: async () => ({ actief: true }), verwijder: async (id: string) => { gewist.push(id) }, vervangHerstelcodes: async () => undefined } } }) },
}
M._load = function (req: string, parent: unknown, isMain: boolean) {
  // `cache` bestaat enkel in de serverversie van React.
  if (req === 'react') return { ...vorige.call(this, req, parent, isMain), cache: (f: unknown) => f }
  return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const { AccountFout, maakKlantAccount, rondActivatieAf, maakActivatie, wisselActivatie } = require('../lib/klant-account-server') as typeof import('../lib/klant-account-server')
const nieuweKlant = require('../app/api/admin/clients/route') as typeof import('../app/api/admin/clients/route')
const snel = require('../app/api/admin/clients/snel/route') as typeof import('../app/api/admin/clients/snel/route')
const gebruikers = require('../app/api/admin/clients/[id]/users/route') as typeof import('../app/api/admin/clients/[id]/users/route')
const subaccount = require('../app/api/admin/clients/[id]/users/[userId]/route') as typeof import('../app/api/admin/clients/[id]/users/[userId]/route')
const tweestap = require('../app/api/admin/clients/[id]/tweestap/route') as typeof import('../app/api/admin/clients/[id]/tweestap/route')
const { interneRol } = require('../lib/twofa/server') as typeof import('../lib/twofa/server')
const wegInfo = require('../app/api/admin/clients/[id]/verwijder-info/route') as typeof import('../app/api/admin/clients/[id]/verwijder-info/route')

/** Een databank met één klant; `mis` = welke vragen mislukken (tabel.soort). */
function zet(mis: string[] = [], extra: Record<string, any[]> = {}) {
  accounts = []; gewist = []
  bank = nepDatabank({ user_roles: [], client_users: [], client_services: [], service_contracts: [], client_upload_folders: [], klant_activaties: [], contracts: [], invoices: [], clients: [{ id: KLANT, company_name: 'Bakkerij Voorbeeld', contact_name: 'An', email: null, owner_user_id: null, btw_nummer: null }], ...extra })
  if (mis.length) bank.fout = (t: string, s: string) => (mis.includes(`${t}.${s}`) ? STORING : undefined)
  bank.auth = { admin: {
    createUser: async (o: { email: string }) => { const user = { id: LOGIN, email: o.email }; accounts.push(user.id); return { data: { user }, error: null } },
    // Supabase geeft een mislukking terug als antwoord, het gooit ze niet.
    deleteUser: async (id: string) => { if (nietWeg-- > 0) return { error: { message: 'Database error deleting user' } }; accounts = accounts.filter((x) => x !== id); return { error: null } },
    getUserById: async (id: string) => ({ data: { user: { id, email: adres('an') } } }),
  } }
}
const post = (body: unknown) => new NextRequest('http://app.test/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const bij = (id: string) => ({ params: Promise.resolve({ id }) })
const antwoord = async (r: Response) => ({ status: r.status, ...(await r.json()) as any })
beforeEach(() => { nietWeg = 0; uitgelogd = true; intern = async () => null; console.error = () => {}; console.warn = () => {} })

test('account bij een klant: wordt de rol of de koppeling geweigerd, dan blijft er geen half account staan', async () => {
  for (const mis of ['user_roles.insert', 'clients.update']) {
    zet([mis])
    await assert.rejects(maakKlantAccount(bank, KLANT, adres('an')), /timeout/, mis)
    assert.deepEqual([accounts, bank.tabellen.clients[0].owner_user_id], [[], null], mis)
  }
  zet()
  assert.equal((await maakKlantAccount(bank, KLANT, adres('an'))).userId, LOGIN)
  assert.deepEqual([accounts, bank.tabellen.clients[0].owner_user_id, bank.tabellen.user_roles[0].role], [[LOGIN], LOGIN, 'client'])
})

test('wachtwoord gekozen: kon de link niet afgesloten worden, dan is dat een fout en nooit stil "gebruikt"', async () => {
  for (const mis of ['klant_activaties.select', 'klant_activaties.update']) {
    zet()
    const token = (await maakActivatie(bank, { clientId: KLANT, userId: LOGIN, email: adres('an'), door: null })).url.split('/').pop()!
    bank.fout = (t: string, s: string) => (`${t}.${s}` === mis ? STORING : undefined)
    await assert.rejects(rondActivatieAf(bank, token, LOGIN), /timeout/, mis)
    bank.fout = null
    assert.equal(await rondActivatieAf(bank, token, LOGIN), true)
    assert.ok(bank.tabellen.klant_activaties[0].gebruikt_op)
  }
})

test('de link uit de welkomstmail: hapert de databank, dan nooit "deze link klopt niet" of "dit account bestaat niet meer"', async () => {
  zet()
  bank.auth.admin.generateLink = async () => ({ data: { properties: { hashed_token: 'h' } }, error: null })
  bank.tabellen.user_roles.push({ user_id: LOGIN, role: 'client' })
  const token = (await maakActivatie(bank, { clientId: KLANT, userId: LOGIN, email: adres('an'), door: null })).url.split('/').pop()!
  for (const mis of ['klant_activaties.select', 'user_roles.select', 'login']) {
    bank.fout = (t: string, s: string) => (`${t}.${s}` === mis ? STORING : undefined)
    const heel = bank.auth.admin.getUserById
    if (mis === 'login') bank.auth.admin.getUserById = async () => ({ data: { user: null }, error: { message: STORING, status: 500 } })
    await assert.rejects(wisselActivatie(bank, token), (e: Error) => !(e instanceof AccountFout) && /timeout/.test(e.message), mis)
    bank.fout = null; bank.auth.admin.getUserById = heel
  }
  assert.equal((await wisselActivatie(bank, token)).email, adres('an'))
  // Bestaat de login echt niet meer, dan zegt de pagina dat wel.
  bank.auth.admin.getUserById = async () => ({ data: { user: null }, error: { message: 'User not found', status: 404 } })
  await assert.rejects(wisselActivatie(bank, token), /bestaat niet meer/)
})

const NIEUW = { company_name: 'Slagerij Voorbeeld', contact_name: 'Jan', email: adres('jan'), password: 'tijdelijk-123', services: ['social-media'], btw_nummer: 'BE0123456749' }
test('nieuwe klant: zonder rol komt er niets, en diensten of btw-nummer verdwijnen nooit stil', async () => {
  zet(['user_roles.insert'])
  let r = await antwoord(await nieuweKlant.POST(post(NIEUW)))
  assert.deepEqual([r.status, r.ok, accounts, bank.tabellen.clients.length], [400, undefined, [], 1])
  assert.match(r.error, /Account aanmaken mislukt/)

  zet(['client_services.insert'])
  r = await antwoord(await nieuweKlant.POST(post(NIEUW)))
  assert.deepEqual([r.status, r.ok, accounts], [200, true, [LOGIN]])
  assert.match(r.waarschuwing, /De diensten zijn niet bewaard/)

  // Het btw-nummer hoort bij de klant zelf: één keer bewaren, niet achteraf.
  zet(['clients.update'])
  r = await antwoord(await nieuweKlant.POST(post(NIEUW)))
  assert.deepEqual([r.status, r.waarschuwing, bank.tabellen.clients[1].btw_nummer, bank.tabellen.client_services.length], [200, undefined, 'BE0123456749', 1])
})

test('klant toevoegen (volledig formulier): dezelfde onderneming nooit twee keer', async () => {
  const al = { id: ID(9), company_name: 'Slagerij Voorbeeld', email: null, btw_nummer: 'BE 0123.456.749', archived_at: null as string | null }
  zet([], { clients: [al] })
  const r = await antwoord(await nieuweKlant.POST(post({ ...NIEUW, company_name: 'Voorbeeld Slagerij' })))
  assert.deepEqual([r.status, r.bestaand, accounts, bank.tabellen.clients.length], [409, { id: ID(9), naam: 'Slagerij Voorbeeld' }, [], 1])
  assert.match(r.error, /Er bestaat al een klant met hetzelfde btw-nummer: Slagerij Voorbeeld/)
  // Niet te lezen wie er al is: dan ook niets aanmaken.
  zet(['clients.select'], { clients: [al] })
  assert.deepEqual([(await antwoord(await nieuweKlant.POST(post(NIEUW)))).status >= 400, accounts, bank.tabellen.clients.length], [true, [], 1])
  // Een gearchiveerde klant, een ander nummer of geen nummer houdt niets tegen (zoals bij de snelle klant).
  for (const [klant, body] of [[{ ...al, archived_at: '2026-01-01T00:00:00Z' }, NIEUW], [{ ...al, btw_nummer: 'BE0999999922' }, NIEUW], [al, { ...NIEUW, btw_nummer: '' }]] as const) {
    zet([], { clients: [{ ...klant }] })
    assert.deepEqual([(await antwoord(await nieuweKlant.POST(post(body)))).status, bank.tabellen.clients.length], [200, 2])
  }
})

test('snelle klant: is niet te lezen wie er al is, dan komt er geen tweede bij', async () => {
  const al = { id: ID(9), company_name: 'Slagerij Voorbeeld', email: null, btw_nummer: 'BE0123456749', archived_at: null }
  zet(['clients.select'], { clients: [al] })
  const zelfde = { company_name: 'Slagerij Voorbeeld', btw_nummer: 'BE 0123.456.749' }
  assert.equal((await antwoord(await snel.POST(post(zelfde)))).status, 500)
  assert.equal(bank.tabellen.clients.length, 1)
  bank.fout = null
  assert.equal((await antwoord(await snel.POST(post(zelfde)))).status, 409)
  assert.equal((await antwoord(await snel.POST(post({ company_name: 'Kapper Voorbeeld' })))).status, 200)
  assert.equal(bank.tabellen.clients.length, 2)
})

test('gebruiker van een klant: zonder rol geen login die nergens binnen kan', async () => {
  const ann = { name: 'Ann', email: adres('ann'), password: 'tijdelijk-123', preset: 'eigenaar' }
  zet(['user_roles.insert'])
  const r = await antwoord(await gebruikers.POST(post(ann), bij(KLANT)))
  assert.deepEqual([r.status, accounts, bank.tabellen.client_users.length], [400, [], 0])
  zet()
  assert.equal((await antwoord(await gebruikers.POST(post(ann), bij(KLANT)))).status, 200)
  assert.deepEqual([accounts, bank.tabellen.client_users.length, bank.tabellen.user_roles.length], [[LOGIN], 1, 1])
})

test('een nieuwe login waarvan de rest mislukt, gaat weg; lukt dat niet, dan zegt de melding dat het adres bezet blijft', async () => {
  const ann = { name: 'Ann', email: adres('ann'), password: 'tijdelijk-123', preset: 'eigenaar' }
  const stromen: [string, () => Promise<{ status?: number; error?: string }>][] = [
    ['gebruiker', async () => antwoord(await gebruikers.POST(post(ann), bij(KLANT)))], ['nieuwe klant', async () => antwoord(await nieuweKlant.POST(post(NIEUW)))],
    ['account', async () => maakKlantAccount(bank, KLANT, adres('an')).then(() => ({}), (e: Error) => ({ error: e.message }))],
  ]
  for (const [naam, doe] of stromen) {
    // Eén keer mislukt: de tweede poging haalt ze weg.
    zet(['user_roles.insert']); nietWeg = 1
    assert.doesNotMatch(String((await doe()).error), /bezet/, naam); assert.deepEqual(accounts, [], naam)
    zet(['user_roles.insert']); nietWeg = 2
    assert.match(String((await doe()).error), /De login zelf bleef staan en houdt dit e-mailadres bezet/, naam); assert.deepEqual(accounts, [LOGIN], naam)
  }
})

test('een subaccount verwijderen: de login gaat mee, behalve als ze nog ergens anders voor dient', async () => {
  const weg = (extra: Record<string, any[]> = {}) => {
    zet([], { client_users: [{ id: ID(5), client_id: KLANT, auth_user_id: LOGIN, email: adres('ann') }], user_roles: [{ user_id: LOGIN, role: 'client' }], staff_members: [], kantoor_leden: [], personeel: [], ...extra })
    accounts = [LOGIN]
    return subaccount.DELETE(new NextRequest('http://app.test/api', { method: 'DELETE' }), { params: Promise.resolve({ id: KLANT, userId: ID(5) }) }).then(antwoord)
  }
  assert.deepEqual([await weg(), accounts, bank.tabellen.client_users.length], [{ status: 200, ok: true }, [], 0])
  const elders: Record<string, any[]>[] = [{ staff_members: [{ id: 1, auth_user_id: LOGIN }] }, { user_roles: [{ user_id: LOGIN, role: 'admin' }] }, { personeel: [{ id: 1, auth_user_id: LOGIN }] }]
  for (const extra of elders) {
    const r = await weg(extra)
    assert.deepEqual([r.status, accounts, bank.tabellen.client_users.length], [200, [LOGIN], 0])
    assert.match(r.waarschuwing, /de login bleef staan/)
  }
})

test('tweestap resetten: wie nog ingelogd bleef, staat in het antwoord', async () => {
  const reset = () => tweestap.POST(post({ authUserId: LOGIN, reden: 'Telefoon kwijt', wachtwoord: 'x' }), bij(KLANT))
  zet([], { clients: [{ id: KLANT, owner_user_id: LOGIN, email: null, contact_name: 'An' }] })
  assert.deepEqual(await antwoord(await reset()), { status: 200, ok: true })
  uitgelogd = false
  const r = await antwoord(await reset())
  assert.deepEqual([r.status, r.ok, gewist], [200, true, [LOGIN, LOGIN]])
  assert.match(r.waarschuwing, /kon niet uitgelogd worden/)
})

test('tweestap resetten: is niet te lezen of het een intern account is, dan wordt er niets gewist', async () => {
  intern = interneRol
  const reset = async (extra: Record<string, any[]>, mis: string[] = []) => {
    zet(mis, { clients: [{ id: KLANT, owner_user_id: LOGIN, email: null, contact_name: 'An' }], staff_members: [], ...extra })
    return antwoord(await tweestap.POST(post({ authUserId: LOGIN, reden: 'Telefoon kwijt', wachtwoord: 'x' }), bij(KLANT)))
  }
  const beheerder = { user_roles: [{ user_id: LOGIN, role: 'admin' }] }, medewerker = { staff_members: [{ auth_user_id: LOGIN, active: true }] }
  for (const [wie, mis] of [[beheerder, 'user_roles.select'], [medewerker, 'staff_members.select']] as const) {
    assert.deepEqual([(await reset(wie, [mis])).status, gewist], [400, []], mis)
    assert.match((await reset(wie)).error, /intern account/)
    assert.deepEqual(gewist, [])
  }
  assert.deepEqual([(await reset({})).status, gewist], [200, [LOGIN]])
})

test('klant verwijderen: het venster zegt nooit "geen contracten" als ze niet te lezen zijn', async () => {
  const rijen = { contracts: [{ id: ID(20), client_id: KLANT, title: 'Social media', status: 'signed', signed_at: '2026-12-01', created_at: '2026-11-01' }] }
  for (const mis of ['contracts.select', 'invoices.select']) {
    zet([mis], rijen)
    const r = await antwoord(await wegInfo.GET(post({}), bij(KLANT)))
    assert.deepEqual([r.status, r.contracten], [400, undefined], mis)
  }
  zet([], rijen)
  assert.deepEqual((await antwoord(await wegInfo.GET(post({}), bij(KLANT)))).contracten.map((c: any) => c.titel), ['Social media'])
})
