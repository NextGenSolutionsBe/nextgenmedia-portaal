/**
 * Accounts en rechten als de databank even niet antwoordt of iets weigert: geen login zonder dat het adres nagekeken is,
 * nooit meer rechten dan bedoeld, login en fiche op hetzelfde adres, en wat niet lukte staat op het scherm.
 * Draaien: npx tsx --test tests/stille-fouten-accounts.test.ts
 */
import { U, mail, BAAS, staat, zet, mislukt, goed, t, vraag, type Rij } from './hulp-personeel-nep'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-require-imports */
const medewerkers = require('../app/api/admin/instellingen/medewerkers/route')
const medewerker = require('../app/api/admin/instellingen/medewerkers/[id]/route')
const werknemer = require('../app/api/admin/staff/[id]/route')
const profiel = require('../app/api/admin/account/profiel/route')
const instructies = require('../app/api/admin/werkinstructies/route')
const opdrachten = require('../app/api/admin/assignments/route')
const kantoor = require('../app/api/kantoor/bedrijven/route')
/* eslint-enable @typescript-eslint/no-require-imports */

const [STAFF, LOGIN, ANDER, STUK, LID] = [1, 2, 3, 4, 5].map(U)
const OUD = mail('jan'), NIEUW = mail('jan.peeters')
const jan = (over: Rij = {}): Rij => ({ id: STAFF, auth_user_id: LOGIN, email: OUD, name: 'Jan Peeters', active: true, rol: 'medewerker', permissions: ['agenda', 'nextgensolutions'], rol_sjabloon: null, verwijderd_at: null, ...over })
const logins = () => ({ [LOGIN]: { id: LOGIN, email: OUD } })
beforeEach(() => { console.warn = () => {}; console.error = () => {} })

test('nieuwe medewerker: is niet te lezen of het adres of het sjabloon klopt, dan komt er geen login', async () => {
  const nieuw = () => vraag(medewerkers, 'POST', { voornaam: 'Jan', achternaam: 'Peeters', email: OUD, sjabloon: 'eigen' })
  for (const tabel of ['staff_members', 'rol_sjablonen']) {
    zet({ staff_members: [jan()], rol_sjablonen: [] }); mislukt(tabel)
    assert.equal((await nieuw()).status, 400, tabel)
    assert.deepEqual([staat.logins, t('staff_members').length], [{}, 1], tabel)
  }
  goed()
  assert.equal((await nieuw()).status, 409)
  // Het account bestaat, maar de checklist of het dossier weigert: dat staat op het scherm.
  const sjabloon = { key: 'eigen', naam: 'Eigen', rol: 'medewerker', modules: [], bedrijven: [], onboarding: ['Rondleiding'], volgorde: 1, actief: true }
  for (const [tabel, wat] of [['onboarding_stappen', /onboarding-checklist/], ['personeel', /dossier in Personeel/], ['', null]] as const) {
    zet({ staff_members: [], personeel: [], onboarding_stappen: [], rol_sjablonen: [sjabloon] }); mislukt(tabel, 'insert')
    const r = await nieuw()
    assert.deepEqual([r.status, Object.keys(staat.logins).length], [200, 1], tabel)
    if (wat) assert.match(r.waarschuwing, wat); else assert.equal(r.waarschuwing, undefined)
  }
})

test('medewerker aanpassen: een onleesbare controle geeft geen dubbel adres en geen dealwaarden voor Uitvoerder Solutions', async () => {
  const pas = (b: Rij) => vraag(medewerker, 'PATCH', b, { id: STAFF })
  zet({ staff_members: [jan(), jan({ id: ANDER, auth_user_id: ANDER, email: NIEUW })] }, { logins: logins() })
  mislukt('staff_members', 'select', 2)
  assert.equal((await pas({ email: NIEUW })).status, 400)
  assert.equal(staat.logins[LOGIN].email, OUD)
  goed()
  assert.equal((await pas({ email: NIEUW })).status, 409)
  mislukt('staff_members', 'select', 2)
  assert.equal((await pas({ rol_sjabloon: 'uitvoerder_solutions' })).status, 400)
  assert.equal(t('staff_members')[0].rol_sjabloon, null)
  goed()
  assert.equal((await pas({ rol_sjabloon: 'uitvoerder_solutions' })).status, 200)
  assert.deepEqual(t('staff_members')[0].permissions, ['agenda'])
})

test('ander e-mailadres: weigert de fiche en lukt terugzetten niet, dan zegt het antwoord welk adres nu de login is', async () => {
  for (const [route, naam] of [[medewerker, 'instellingen'], [werknemer, 'staff']] as const) {
    zet({ staff_members: [jan()] }, { logins: logins() })
    mislukt('staff_members', 'update')
    // Terugzetten lukt: de login staat weer op het oude adres.
    assert.equal((await vraag(route, 'PATCH', { email: NIEUW }, { id: STAFF })).status, 400, naam)
    assert.equal(staat.logins[LOGIN].email, OUD, naam)
    staat.loginFout = (_id, w) => (w?.email === OUD ? 'even niet' : undefined)
    const r = await vraag(route, 'PATCH', { email: NIEUW }, { id: STAFF })
    assert.equal(r.status, 500, naam)
    assert.ok(r.error.includes(NIEUW), naam)
  }
})

test('oude werknemersroute: niet kunnen nakijken of het adres vrij is, dan verandert de login niet', async () => {
  zet({ staff_members: [jan(), jan({ id: ANDER, email: NIEUW })] }, { logins: logins() })
  mislukt('staff_members', 'select', 2)
  assert.equal((await vraag(werknemer, 'PATCH', { email: NIEUW }, { id: STAFF })).status, 400)
  assert.equal(staat.logins[LOGIN].email, OUD)
  goed()
  assert.equal((await vraag(werknemer, 'PATCH', { email: NIEUW }, { id: STAFF })).status, 409)
})

test('mijn account: login en werknemersfiche veranderen samen of niet', async () => {
  const wereld = () => zet({ staff_members: [jan()] }, { logins: logins(), gebruiker: { id: LOGIN, email: OUD, user_metadata: {} } })
  const adres = () => vraag(profiel, 'PATCH', { actie: 'email', email: NIEUW, huidigWachtwoord: 'x' })
  for (const keer of [1, 2]) {
    wereld(); mislukt('staff_members', 'select', keer)
    assert.equal((await adres()).status, 500, `lezing ${keer}`)
    assert.equal(staat.logins[LOGIN].email, OUD, `lezing ${keer}`)
  }
  goed()
  assert.equal((await adres()).status, 200)
  assert.deepEqual([staat.logins[LOGIN].email, t('staff_members')[0].email], [NIEUW, NIEUW])
  const naam = () => vraag(profiel, 'PATCH', { actie: 'naam', voornaam: 'Johan', achternaam: 'Peeters' })
  wereld(); mislukt('staff_members', 'update')
  assert.equal((await naam()).status, 500)
  goed()
  assert.equal((await naam()).status, 200)
  assert.equal(t('staff_members')[0].name, 'Johan Peeters')
})

test('werkinstructie publiceren: niet kunnen lezen is niet "al gepubliceerd"', async () => {
  zet({ werkinstructies: [{ id: STUK, titel: 'Waarden', versie: 1, concept: true }] })
  mislukt('werkinstructies', 'select', 2)
  assert.equal((await vraag(instructies, 'POST', { actie: 'publiceer', id: STUK })).status, 400)
  goed()
  assert.equal((await vraag(instructies, 'POST', { actie: 'publiceer', id: STUK })).status, 200)
  assert.equal(t('werkinstructies')[0].concept, false)
})

test('partneropdracht afronden: is de post in de boekhouding geweigerd, dan zegt de app dat', async () => {
  const rond = () => vraag(opdrachten, 'PATCH', { id: STUK, status: 'completed' })
  const wereld = () => zet({ user_roles: [{ user_id: BAAS.userId, role: 'admin' }], freelancer_assignments: [{ id: STUK, title: 'Montage', status: 'in_progress', freelancer_id: ANDER, budget: 100, origin: 'admin', deal_type: 'fixed' }], partner_ledger_entries: [] })
  wereld(); mislukt('partner_ledger_entries', 'insert')
  const r = await rond()
  assert.deepEqual([r.status, r.auto_payout], [200, false])
  assert.match(r.melding, /partnerboekhouding kon niet gemaakt worden/)
  wereld(); goed()
  const ok = await rond()
  assert.deepEqual([ok.auto_payout, ok.melding, t('partner_ledger_entries').length], [true, null, 1])
})

test('kantoor: een wachtwoord zonder koppeling is geen "gelukt"', async () => {
  const wachtwoord = () => vraag(kantoor, 'POST', { actie: 'wachtwoord', lid_id: LID, wachtwoord: 'tien-tekens-lang' })
  for (const bestaand of [{}, { [LOGIN]: { id: LOGIN, email: OUD } }]) {
    zet({ kantoor_leden: [{ id: LID, email: OUD, auth_user_id: ANDER }] }, { logins: bestaand })
    mislukt('kantoor_leden', 'update')
    assert.equal((await wachtwoord()).status, 400)
  }
  zet({ kantoor_leden: [{ id: LID, email: OUD, auth_user_id: ANDER }] }, { logins: logins() })
  assert.equal((await wachtwoord()).status, 200)
  assert.equal(t('kantoor_leden')[0].auth_user_id, LOGIN)
})
