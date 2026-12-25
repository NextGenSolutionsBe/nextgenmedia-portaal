// Rechten van beheerders en medewerkers: niemand verlegt zijn eigen grenzen, en een recht hangt
// nooit aan een naam of adres dat iemand zelf kiest (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/rechten-beheerder.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import Module from 'module'
import { samenvoegen, standaardInstellingen, standaardRechten, LOGBOEK_ENKEL_HOOFDBEHEERDERS, MODULE_INSTELLINGEN_KEY, type AlleInstellingen } from '../lib/instellingen/model'
import { redenNietVoorBeheerder, valideerModules, valideerRechten } from '../lib/instellingen/valideer'
import { dagGrenzen } from '../lib/instellingen/logboek'
import { loginWeerOpen } from '../lib/instellingen/medewerkers'
import { isGedeeldePostbus } from '../lib/account'

// ── Nepdatabank: tabellen als lijsten, met eq en ilike zoals de routes ze gebruiken ──
let tabellen: Record<string, any[]> = {}
let fouten: Record<string, string> = {}
let rol: string | undefined
const db = {
  from(tabel: string) {
    let rijen = [...(tabellen[tabel] ?? [])], weg = false
    const uit = () => {
      if (fouten[tabel]) return { data: null, error: { message: fouten[tabel] } }
      if (weg) tabellen[tabel] = (tabellen[tabel] ?? []).filter((r) => !rijen.includes(r))
      return { data: rijen, error: null }
    }
    const q: any = {
      select() { return q }, order() { return q }, limit() { return q }, delete() { weg = true; return q },
      eq(k: string, v: unknown) { rijen = rijen.filter((r) => r[k] === v); return q },
      neq(k: string, v: unknown) { rijen = rijen.filter((r) => r[k] !== v); return q },
      ilike(k: string, v: string) {
        const re = new RegExp(`^${v.replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/(?<!\\)_/g, '.').replace(/(?<!\\)%/g, '.*')}$`, 'i')
        rijen = rijen.filter((r) => re.test(r[k] ?? '')); return q
      },
      insert(r: any) { const rij = { id: 'nieuw', teruggezet_op: null, ...r }; (tabellen[tabel] ??= []).push(rij); rijen = [rij]; return q },
      async maybeSingle() { const u = uit(); return { data: u.data?.[0] ?? null, error: u.error } },
      async single() { const u = uit(); return { data: u.data?.[0] ?? null, error: u.error } },
      then(ok: any, nok: any) { return Promise.resolve(uit()).then(ok, nok) },
    }
    return q
  },
  async rpc(naam: string) { return fouten[naam] ? { data: null, error: { message: fouten[naam] } } : { data: 1, error: null } },
  auth: { admin: {
    async signOut() { return { error: afmeldFout } },
    async getUserById(id: string) { return { data: { user: { id, email: logins[id] } }, error: null } },
  } },
}
let afmeldFout: { name: string; message: string } | null = null
const logins: Record<string, string> = {}
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'react') return { ...(origineel.call(this, req, parent, isMain) as object), cache: (f: unknown) => f }
  if (/lib\/supabase\/server$/.test(req)) return { createAdminSupabaseClient: () => db, createClient: async () => db, getUserRole: async () => rol, getSessionUser: async () => null, getStaffRow: async () => null }
  return origineel.call(this, req, parent, isMain)
}
const { magLoginAdresKiezen } = require('../lib/account-server') as typeof import('../lib/account-server')
const { vasteNaam } = require('../lib/admin-identiteit') as typeof import('../lib/admin-identiteit')
const { stopKlant, stopTerugzetten } = require('../lib/klanten/v3-server') as typeof import('../lib/klanten/v3-server')
const { rechtenVoor } = require('../lib/aankopen/rechten') as typeof import('../lib/aankopen/rechten')
const { loginOokVoor } = require('../lib/instellingen/medewerkers-server') as typeof import('../lib/instellingen/medewerkers-server')
const { trekAlleSessiesIn, trekAndereSessiesIn } = require('../lib/twofa/server') as typeof import('../lib/twofa/server')
const { aankoopRegels } = require('../lib/aankopen/goedkeuring-server') as typeof import('../lib/aankopen/goedkeuring-server')
const { FOUNDER_EMAILS } = require('../lib/founders') as typeof import('../lib/founders')

const leeg = () => { tabellen = {}; fouten = {}; rol = 'employee' }
const adres = (l: string, d = 'voorbeeld.test') => [l, d].join('@')

// ── Instellingen bewaren als beheerder ─────────────────────────────────────

const beheer = (modules: string[]) => ({ rol: 'beheerder' as const, modules })
/** De matrix zoals het scherm ze stuurt: volledig, met enkel deze wijziging. */
const metRechten = (inst: AlleInstellingen, wijzig: (r: AlleInstellingen['rechten']) => void) => {
  const kopie = structuredClone(inst.rechten); wijzig(kopie)
  const v = valideerRechten(kopie); assert.ok(v.ok); return v.waarde
}
const metModules = (inst: AlleInstellingen, wijzig: (m: AlleInstellingen['modules']) => void) => {
  const kopie = structuredClone(inst.modules); wijzig(kopie)
  const v = valideerModules(kopie, inst.modules, ['invoices', 'contracts', 'purchases', 'werknemers']); assert.ok(v.ok); return v.waarde
}

test('een beheerder zet een recht dat hem afgenomen is niet zelf terug', () => {
  const rechten = standaardRechten(); rechten.beheerder.invoices = ['bekijken']
  const inst = samenvoegen({ rechten })
  assert.match(redenNietVoorBeheerder(beheer(['invoices']), inst, 'rechten', metRechten(inst, (r) => { r.beheerder.invoices = ['bekijken', 'verwijderen'] }))!, /eigen rol/)
  assert.match(redenNietVoorBeheerder(beheer(['invoices']), inst, 'rechten', metRechten(inst, (r) => { r.alleen_lezen.invoices = ['bekijken', 'exporteren', 'verwijderen'] }))!, /zelf niet hebt/)
})

test('een beheerder opent Instellingen niet voor medewerkers', () => {
  const inst = standaardInstellingen()
  assert.ok(redenNietVoorBeheerder(beheer(['clients']), inst, 'rechten', metRechten(inst, (r) => { r.medewerker[MODULE_INSTELLINGEN_KEY] = ['bekijken', 'instellingen'] })))
  assert.ok(redenNietVoorBeheerder(beheer(['clients']), inst, 'modules', metModules(inst, (m) => { m[MODULE_INSTELLINGEN_KEY].rollen = ['hoofdbeheerder', 'beheerder', 'medewerker'] })))
})

test('wat binnen zijn modules valt, blijft hij gewoon bewaren', () => {
  const inst = standaardInstellingen(), ik = beheer(['clients', 'invoices'])
  assert.equal(redenNietVoorBeheerder(ik, inst, 'rechten', metRechten(inst, () => {})), null, 'opslaan zonder wijziging')
  assert.equal(redenNietVoorBeheerder(ik, inst, 'rechten', metRechten(inst, (r) => { r.medewerker.clients = ['bekijken'] })), null)
  assert.equal(redenNietVoorBeheerder(ik, inst, 'rechten', metRechten(inst, (r) => { r.medewerker.clients = [...r.medewerker.clients, 'goedkeuren'] })), null)
  assert.equal(redenNietVoorBeheerder(ik, inst, 'modules', metModules(inst, (m) => { m.clients.volgorde = 90; m.vesting.volgorde = 1 })), null, 'de volgorde is van iedereen')
  assert.equal(redenNietVoorBeheerder(ik, inst, 'modules', metModules(inst, (m) => { m.clients.rollen = m.clients.rollen.filter((r) => r !== 'medewerker') })), null)
})

test('een tabblad voor iedereen verbergen of terug tonen doet enkel een hoofdbeheerder', () => {
  const inst = standaardInstellingen(), ik = beheer(['clients', 'invoices'])
  const verborgen = metModules(inst, (m) => { m.invoices.zichtbaar = false })
  assert.match(redenNietVoorBeheerder(ik, inst, 'modules', verborgen)!, /hoofdbeheerder/)
  const daarna = { ...inst, modules: verborgen }
  assert.match(redenNietVoorBeheerder(ik, daarna, 'modules', metModules(daarna, (m) => { m.invoices.zichtbaar = true }))!, /hoofdbeheerder/)
  assert.equal(redenNietVoorBeheerder(ik, daarna, 'modules', metModules(daarna, (m) => { m.clients.volgorde = 5 })), null)
})

test('modules die hij niet heeft of enkel voor zaakvoerders zijn, laat hij staan', () => {
  const inst = standaardInstellingen(), ik = beheer(['clients'])
  for (const k of ['vesting', 'invoices', 'personeel', 'fiscaal']) assert.ok(redenNietVoorBeheerder(ik, inst, 'modules', metModules(inst, (m) => { m[k].zichtbaar = false })), k)
  assert.match(redenNietVoorBeheerder(ik, inst, 'modules', metModules(inst, (m) => { m.clients.rollen = ['hoofdbeheerder'] }))!, /eigen rol/)
})

test('facturatie-instellingen vragen het recht op Facturen; een hoofdbeheerder mag altijd alles', () => {
  const inst = standaardInstellingen()
  assert.ok(redenNietVoorBeheerder(beheer(['clients']), inst, 'facturatie', inst.facturatie))
  assert.equal(redenNietVoorBeheerder(beheer(['invoices']), inst, 'facturatie', inst.facturatie), null)
  const hoofd = { rol: 'hoofdbeheerder' as const, modules: null }
  assert.equal(redenNietVoorBeheerder(hoofd, inst, 'modules', metModules(inst, (m) => { m.vesting.zichtbaar = false })), null)
})

// ── Logboek ────────────────────────────────────────────────────────────────

test('een filterdag loopt van middernacht tot middernacht in België, winter en zomer', () => {
  assert.deepEqual(dagGrenzen('2026-12-24', '2026-12-24'), { vanaf: '2026-12-23T23:00:00.000Z', voor: '2026-12-24T23:00:00.000Z' })
  assert.deepEqual(dagGrenzen('2026-07-01', '2026-07-01'), { vanaf: '2026-06-30T22:00:00.000Z', voor: '2026-07-01T22:00:00.000Z' })
  // De klok verspringt: 25 uur in oktober, 23 uur in maart.
  assert.deepEqual(dagGrenzen('2026-10-25', '2026-10-25'), { vanaf: '2026-10-24T22:00:00.000Z', voor: '2026-10-25T23:00:00.000Z' })
  assert.deepEqual(dagGrenzen('2027-03-28', '2027-03-28'), { vanaf: '2027-03-27T23:00:00.000Z', voor: '2027-03-28T22:00:00.000Z' })
  assert.deepEqual(dagGrenzen('', 'gisteren'), { vanaf: null, voor: null })
})

test('alles wat de modules van de zaakvoerders in het logboek schrijven, staat op de lijst', () => {
  const bestanden = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? bestanden(join(map, d.name)) : d.name.endsWith('.ts') ? [join(map, d.name)] : []))
  let gezien = 0
  for (const map of ['vesting', 'vennoten', 'fiscaal', 'financiele-planning', 'aankoopfacturen', 'bv-transitie', 'ritme']) {
    for (const f of bestanden(join(__dirname, '..', 'app/api/admin', map))) {
      for (const m of readFileSync(f, 'utf8').matchAll(/action: [^,\n]*?['`]([a-z_]+\.[^'`]*)/g)) {
        gezien++
        assert.ok(LOGBOEK_ENKEL_HOOFDBEHEERDERS.some((p) => m[1].startsWith(p)), `${m[1]} in ${f}`)
      }
    }
  }
  assert.ok(gezien > 15, `maar ${gezien} acties gevonden`)
  // Een herinnering van een gewone afspraak blijft zichtbaar.
  assert.ok(!LOGBOEK_ENKEL_HOOFDBEHEERDERS.some((p) => 'afspraak.herinnering_opnieuw'.startsWith(p)))
})

// ── Klant stoppen: een zelfgekozen naam geeft geen recht ───────────────────

const ident = (r: string, naam: string) => ({ userId: 'u1', naam, email: adres('jan'), fotoVersie: null, role: r, modules: [], bron: 'database' as const })

test('wie zijn naam wijzigt in die van de verantwoordelijke, kan nog altijd geen klant stoppen', async () => {
  leeg()
  tabellen = { personeel: [{ auth_user_id: 'u1', voornaam: 'Jan' }], app_settings: [{ key: 'werking', value: { klanten: { stoppen_solutions: 'Sofie' } } }] }
  const spion = { naam: 'Sofie', email: adres('jan'), magNaam: await vasteNaam(ident('employee', 'Sofie')) }
  assert.equal(spion.magNaam, 'Jan')
  await assert.rejects(stopKlant(db, 'k1', { tak: 'nextgensolutions', soort: 'gestopt', reden: 'Een goede reden' }, spion), (e: any) => e.status === 403)
  tabellen.klant_stops = [{ id: 's1', client_id: 'k1', bedrijf: 'nextgensolutions', teruggezet_op: null }]
  await assert.rejects(stopTerugzetten(db, 'k1', 's1', spion), (e: any) => e.status === 403)
})

test('de echte verantwoordelijke wel: een medewerker via zijn dossier, een zaakvoerder via zijn account', async () => {
  leeg()
  tabellen = { personeel: [{ auth_user_id: 'u1', voornaam: ' Sofie ' }], app_settings: [{ key: 'werking', value: { klanten: { stoppen_solutions: 'Sofie' } } }] }
  const magNaam = await vasteNaam(ident('employee', 'Iemand'))
  const s = await stopKlant(db, 'k1', { tak: 'nextgensolutions', soort: 'gestopt', reden: 'Een goede reden' }, { naam: 'Sofie', email: null, magNaam })
  assert.equal(s.bedrijf, 'nextgensolutions')
  tabellen.personeel = []
  assert.equal(await vasteNaam(ident('admin', 'Sofie')), 'Sofie')
  assert.equal(await vasteNaam(ident('employee', 'Sofie')), null, 'zonder dossier geen recht')
  assert.equal(await vasteNaam(null), null)
})

// ── Eigen login op een ander adres ─────────────────────────────────────────

test('een medewerker kiest geen adres dat van iemand anders is of een gedeelde postbus', async () => {
  leeg()
  tabellen = {
    kantoor_leden: [{ email: adres('Partner'), auth_user_id: null }],
    personeel: [{ email: adres('collega'), auth_user_id: 'u2' }, { email: adres('jan.peeters'), auth_user_id: 'u1' }],
  }
  assert.equal(await magLoginAdresKiezen('u1', FOUNDER_EMAILS[0]), false)
  assert.equal(await magLoginAdresKiezen('u1', adres('legal', 'nextgenmedia.be')), false)
  assert.equal(await magLoginAdresKiezen('u1', FOUNDER_EMAILS[0].replace('@', '+x@')), false)
  assert.equal(await magLoginAdresKiezen('u1', adres('partner')), false)
  assert.equal(await magLoginAdresKiezen('u1', adres('collega')), false)
  // Zijn eigen dossier, een gewoon nieuw adres, of een adres dat er enkel op lijkt: wel.
  assert.equal(await magLoginAdresKiezen('u1', adres('jan.peeters')), true)
  assert.equal(await magLoginAdresKiezen('u1', adres('jan', 'nextgenmedia.be')), true)
  assert.equal(await magLoginAdresKiezen('u1', adres('colle_a')), true)
  rol = 'admin'
  assert.equal(await magLoginAdresKiezen('u9', FOUNDER_EMAILS[0]), true, 'een zaakvoerder kan altijd terug')
})

test('kan de controle niet lezen, dan gaat de wijziging niet door', async () => {
  leeg(); fouten = { personeel: 'timeout' }
  await assert.rejects(magLoginAdresKiezen('u1', adres('nieuw')))
})

test('gedeelde postbussen enkel op onze eigen domeinen', () => {
  assert.ok(isGedeeldePostbus(adres('INFO', 'NextGenSolutions.be')))
  assert.ok(!isGedeeldePostbus(adres('info')))
  assert.ok(!isGedeeldePostbus(adres('sofie', 'nextgenmedia.be')))
  // Een alias met een plus komt in de postbus van een ander uit.
  assert.ok(isGedeeldePostbus(adres('legal+x', 'nextgenmedia.be')))
  assert.ok(isGedeeldePostbus(adres('sofie+x', 'nextgensolutions.be')))
  assert.ok(!isGedeeldePostbus(adres('sofie+x')))
})

test('een aankoop is van de login die hem deed, niet van wie later het adres krijgt', () => {
  const ik = { id: 'u1', email: adres('oud'), isAdmin: false, isFounder: false, permissions: [] }
  const rij = { id: 'p', status: 'pending', requester_email: adres('oud'), cost_entry_id: null }
  assert.equal(rechtenVoor(ik, { ...rij, requester_user_id: 'u2' }).verwijderen, false)
  assert.equal(rechtenVoor(ik, { ...rij, requester_user_id: 'u1', requester_email: adres('anders') }).verwijderen, true)
  assert.equal(rechtenVoor(ik, rij).verwijderen, true, 'een oude rij zonder login gaat nog op adres')
})

test('een zaakvoerder die met een ander adres aanvroeg, staat nooit bij zijn eigen goedkeurders', async () => {
  leeg()
  tabellen = { user_roles: [{ user_id: 'u1', role: 'admin' }] }
  logins.u1 = FOUNDER_EMAILS[0]
  const r = await aankoopRegels(db, { userId: 'u1', email: adres('tijdelijk') })
  assert.deepEqual([...r.goedkeurders].sort(), FOUNDER_EMAILS.slice(1).sort())
})

// ── Een login blokkeren, heropenen of verwijderen ──────────────────────────

test('een gearchiveerde medewerker die ook klant is, kan na definitief verwijderen weer in de klantapp', () => {
  const weg = { active: false, verwijderd_at: '2026-12-01' }
  assert.ok(loginWeerOpen(weg, ['klant']))
  assert.ok(loginWeerOpen(weg, ['klant-subaccount', 'freelancer']))
  assert.ok(!loginWeerOpen(weg, ['klant', 'hoofdbeheerder']), 'een gedeactiveerde zaakvoerder blijft dicht')
  assert.ok(!loginWeerOpen(weg, []))
  assert.ok(!loginWeerOpen({ active: true, verwijderd_at: null }, ['klant']))
})

test('waarvoor een login nog dient; een leesfout is nooit "voor niets anders"', async () => {
  leeg()
  tabellen = { clients: [{ id: 'k', owner_user_id: 'u1' }], user_roles: [{ user_id: 'u1', role: 'admin' }] }
  assert.deepEqual(await loginOokVoor(db, 'u1'), ['klant', 'hoofdbeheerder'])
  assert.deepEqual(await loginOokVoor(db, 'u2'), [])
  tabellen.kantoor_leden = [{ id: 'l1', auth_user_id: 'u2', actief: true }, { id: 'l2', auth_user_id: 'u3', actief: false }]
  assert.deepEqual(await loginOokVoor(db, 'u2'), ['partner in het Kantoor'])
  assert.deepEqual(await loginOokVoor(db, 'u3'), [])
  fouten = { freelancers: 'timeout' }
  await assert.rejects(loginOokVoor(db, 'u2'))
})

test('sessies intrekken zegt of het lukte', async () => {
  leeg()
  tabellen = { twofa_sessies: [{ user_id: 'u1' }, { user_id: 'u2' }] }
  assert.equal(await trekAlleSessiesIn('u1'), true)
  assert.deepEqual(tabellen.twofa_sessies, [{ user_id: 'u2' }])
  fouten = { trek_auth_sessies_in: 'geen rechten' }
  const stil = console.error; console.error = () => {}
  try { assert.equal(await trekAlleSessiesIn('u2'), false) } finally { console.error = stil }
})

test('andere sessies intrekken zegt ook of het lukte en laat de eigen sessie staan', async () => {
  leeg(); afmeldFout = null
  const sessie = { user: { id: 'u1' }, sessionId: 's1', accessToken: 'nep' } as any
  tabellen = { twofa_sessies: [{ user_id: 'u1', session_id: 's1' }, { user_id: 'u1', session_id: 's2' }] }
  assert.equal(await trekAndereSessiesIn(sessie), true)
  assert.deepEqual(tabellen.twofa_sessies.map((r) => r.session_id), ['s1'])
  // Na een nieuw wachtwoord heeft Supabase alles al beëindigd: geen mislukking.
  afmeldFout = { name: 'AuthSessionMissingError', message: 'Auth session missing!' }
  assert.equal(await trekAndereSessiesIn(sessie), true)
  const stil = console.error; console.error = () => {}
  try {
    afmeldFout = { name: 'AuthApiError', message: 'timeout' }
    assert.equal(await trekAndereSessiesIn(sessie), false)
    afmeldFout = null; fouten = { twofa_sessies: 'timeout' }
    assert.equal(await trekAndereSessiesIn(sessie), false)
  } finally { console.error = stil; afmeldFout = null }
})
