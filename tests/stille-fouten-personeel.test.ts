/**
 * Personeel als de databank even niet antwoordt of iets weigert: geen tweede dossier of login, geen dubbel werkblok,
 * niets overschreven of weggegooid op een gok, en nooit "gelukt" zonder dat het bewaard is.
 * Draaien: npx tsx --test tests/stille-fouten-personeel.test.ts
 */
import { U, mail, staat, zet, mislukt, goed, t, vraag, type Rij } from './hulp-personeel-nep'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

/* eslint-disable @typescript-eslint/no-require-imports */
const P = require('../lib/personeel/server') as typeof import('../lib/personeel/server')
const K = require('../lib/personeel/koppeling') as typeof import('../lib/personeel/koppeling')
const B = require('../lib/personeel/beschikbaarheid-server') as typeof import('../lib/personeel/beschikbaarheid-server')
const { controleerInplanning } = require('../lib/personeel/werkblok') as typeof import('../lib/personeel/werkblok')
const { syncWerkblokNaarClickup } = require('../lib/personeel/planning-clickup') as typeof import('../lib/personeel/planning-clickup')
const { brusselNaarIso } = require('../lib/personeel/tijd') as typeof import('../lib/personeel/tijd')
const dossierRoute = require('../app/api/admin/personeel/[id]/route')
const gevoeligRoute = require('../app/api/admin/personeel/[id]/gevoelig/route')
const accountRoute = require('../app/api/admin/personeel/[id]/account/route')
const gesprekRoute = require('../app/api/admin/personeel/[id]/een-op-een/route')
const fotoRoute = require('../app/api/admin/personeel/[id]/foto/route')
const planningRoute = require('../app/api/admin/personeel/planning/[id]/route')
const meldingenRoute = require('../app/api/admin/personeel/meldingen/route')
const mijnPlanning = require('../app/api/team/planning/[id]/route')
/* eslint-enable @typescript-eslint/no-require-imports */

const [JAN, BLOK, GESPREK, LOGIN] = [1, 2, 3, 4].map(U)
const DAG = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10)
const jan = (over: Rij = {}): Rij => ({ id: JAN, voornaam: 'Jan', achternaam: 'Peeters', email: mail('jan'), type: 'student', auth_user_id: null, actief: true, account_status: 'geen', profielfoto_pad: null, ...over })
const blok = (over: Rij = {}): Rij => ({ id: BLOK, personeel_id: JAN, datum: DAG, start_tijd: '10:00', eind_tijd: '12:00', status: 'gepland', bevestiging: 'te_bevestigen', taak: 'Montage', werkstatus: 'gepland', voortgang: null, clickup_task_id: null, ...over })
const vrij = (over: Rij = {}): Rij => ({ id: 'v1', personeel_id: JAN, datum: DAG, start_tijd: '09:00', eind_tijd: '17:00', status: 'ingediend', ...over })
beforeEach(() => { console.warn = () => {}; console.error = () => {} })

test('dossier voor een nieuwe login: niet kunnen nakijken of koppelen geeft een fout en nooit een tweede dossier', async () => {
  const login = { id: 's1', auth_user_id: LOGIN, email: mail('jan'), name: 'Jan Peeters' }
  for (const [soort, keer] of [['select', 1], ['select', 2], ['update', 1]] as const) {
    zet({ personeel: [jan()] })
    mislukt('personeel', soort, keer)
    await assert.rejects(K.dossierVoorWerknemer(staat.bank, login, null), /timeout/, `${soort} ${keer}`)
    assert.equal(t('personeel').length, 1)
  }
  goed()
  assert.deepEqual(await K.dossierVoorWerknemer(staat.bank, login, null), { id: JAN, nieuw: false })
})

test('login blokkeren of dossier verwijderen: is niet te lezen of het een interne login is, dan gebeurt er niets', async () => {
  const wereld = () => zet({ personeel: [jan({ auth_user_id: LOGIN, account_status: 'actief' })], staff_members: [{ id: 's1', auth_user_id: LOGIN, email: mail('jan') }], user_roles: [], personeel_documenten: [] }, { logins: { [LOGIN]: { id: LOGIN, user_metadata: { personeel_id: JAN } } } })
  wereld(); mislukt('staff_members')
  assert.equal((await vraag(accountRoute, 'POST', { actie: 'blokkeren' }, { id: JAN })).status, 400)
  assert.deepEqual([t('personeel')[0].account_status, staat.logins[LOGIN].ban_duration], ['actief', undefined])
  goed()
  assert.equal((await vraag(accountRoute, 'POST', { actie: 'blokkeren' }, { id: JAN })).status, 409)
  // Verwijderen: ook de rol en de lijst van documenten moeten zeker zijn.
  for (const tabel of ['staff_members', 'user_roles', 'personeel_documenten']) {
    wereld(); t('staff_members').length = tabel === 'staff_members' ? 1 : 0
    mislukt(tabel)
    assert.equal((await vraag(dossierRoute, 'DELETE', { bevestig_naam: 'Jan Peeters' }, { id: JAN })).status, 400, tabel)
    assert.deepEqual([t('personeel').length, !!staat.logins[LOGIN]], [1, true], tabel)
  }
  goed()
  assert.equal((await vraag(dossierRoute, 'DELETE', { bevestig_naam: 'Jan Peeters' }, { id: JAN })).loginVerwijderd, true)
})

test('login aanmaken: is niet te lezen of het adres al gebruikt wordt, dan komt er geen login', async () => {
  for (const [tabel, keer] of [['staff_members', 1], ['personeel', 2]] as const) {
    zet({ personeel: [jan(), jan({ id: U(9), email: mail('jan') })], staff_members: [] })
    mislukt(tabel, 'select', keer)
    assert.equal((await vraag(accountRoute, 'POST', { actie: 'aanmaken' }, { id: JAN })).status, 400, tabel)
    assert.deepEqual([staat.logins, t('personeel')[0].auth_user_id], [{}, null], tabel)
  }
  goed()
  assert.equal((await vraag(accountRoute, 'POST', { actie: 'aanmaken' }, { id: JAN })).status, 409)
})

test('beschikbaarheid: niet kunnen lezen wat er staat is niet "er staat niets"', async () => {
  const wereld = () => zet({ personeel_beschikbaarheid: [vrij()], personeel_planning: [blok()] })
  wereld(); mislukt('personeel_beschikbaarheid', 'select')
  await assert.rejects(B.voegBeschikbaarheidToe(staat.bank, { personeelId: JAN, datum: DAG, start: '10:00', eind: '12:00' }), /timeout/)
  wereld(); mislukt('personeel_planning')
  await assert.rejects(B.wijzigBeschikbaarheid(staat.bank, { id: 'v1', start: '13:00', eind: '17:00' }), /timeout/)
  await assert.rejects(B.verwijderBeschikbaarheid(staat.bank, { id: 'v1' }), /timeout/)
  assert.deepEqual([t('personeel_beschikbaarheid').length, t('personeel_beschikbaarheid')[0].start_tijd, t('personeel_beschikbaarheid')[0].status], [1, '09:00', 'ingediend'])
  goed()
  assert.equal((await B.voegBeschikbaarheidToe(staat.bank, { personeelId: JAN, datum: DAG, start: '10:00', eind: '12:00' })).ok, false)
  assert.equal((await B.verwijderBeschikbaarheid(staat.bank, { id: 'v1' })).ok, false)
})

test('inplannen: een onleesbare planning laat geen tweede werkblok op hetzelfde uur toe', async () => {
  zet({ personeel: [jan()], personeel_beschikbaarheid: [vrij()], personeel_planning: [blok()] })
  const plan = () => controleerInplanning(staat.bank, { personeel_id: JAN, datum: DAG, start_tijd: '11:00', eind_tijd: '13:00' })
  mislukt('personeel_planning')
  await assert.rejects(plan(), /timeout/)
  goed()
  assert.equal((await plan()).ok, false)
})

test('werkblok naar de agenda: zonder de medewerker of de personen geen blok voor niemand, wel een zichtbare fout', async () => {
  const wereld = () => zet({ personeel: [jan({ auth_user_id: LOGIN })], personeel_planning: [blok({ bevestiging: 'bevestigd' })], ag_personen: [{ id: U(20), naam: 'Jan Peeters', email: null, user_id: LOGIN, actief: true }], ag_items: [], ag_toegewezen: [], sales_pipelines: [{ key: 'nextgenmedia', ag_lijst_id: U(21) }], ag_lijsten: [{ id: U(21), verwijderd_op: null }] })
  for (const tabel of ['personeel', 'ag_personen']) {
    wereld(); mislukt(tabel)
    assert.equal((await syncWerkblokNaarClickup(staat.bank, BLOK)).status, 'fout', tabel)
    assert.deepEqual([t('ag_items').length, t('personeel_planning')[0].clickup_status], [0, 'fout'], tabel)
  }
  goed()
  assert.equal((await syncWerkblokNaarClickup(staat.bank, BLOK)).status, 'toegewezen')
  assert.deepEqual(t('ag_toegewezen').map((r) => r.persoon_id), [U(20)])
})

test('melding over documenten: kan de app niet onthouden dat ze gemeld is, dan vertrekt er geen mail', async () => {
  const stuur = () => P.meld(staat.bank, { personeel_id: null, event: 'documenten', titel: 'Contract verloopt', sleutel: 'doc:1' })
  for (const inapp of [true, false]) {
    zet({ app_settings: [{ key: 'personeel_meldingen', value: { documenten: { inapp, email: true } } }, { key: 'organisatie', value: { email: mail('kantoor') } }], personeel_meldingen: [], email_messages: [] })
    mislukt(inapp ? 'personeel_meldingen' : 'email_messages', 'insert')
    await stuur()
    assert.deepEqual(staat.mails, [], `in de app: ${inapp}`)
    goed(); await stuur()
    assert.equal(staat.mails.length, 1, `in de app: ${inapp}`)
  }
})

test('gevoelige gegevens en meldingen: een formulier dat niet te lezen is, komt nooit leeg of met de standaard op het scherm', async () => {
  zet({ personeel: [jan()], personeel_gevoelig: [{ personeel_id: JAN, adres: 'Dorpsstraat 1', geboortedatum: null, noodcontact: null, rijksregisternummer_enc: null, iban_enc: null }], app_settings: [{ key: 'personeel_meldingen', value: { documenten: { inapp: false, email: false } } }] })
  mislukt('personeel_gevoelig')
  assert.equal((await vraag(dossierRoute, 'GET', undefined, { id: JAN })).status, 400)
  assert.equal((await vraag(gevoeligRoute, 'PUT', { noodcontact: 'An' }, { id: JAN })).status, 400)
  assert.deepEqual(staat.bank.schrijf, [])
  mislukt('app_settings')
  assert.equal((await vraag(meldingenRoute, 'GET')).status, 400)
  goed()
  assert.equal((await vraag(dossierRoute, 'GET', undefined, { id: JAN })).gevoelig.adres, 'Dorpsstraat 1')
  assert.deepEqual((await vraag(meldingenRoute, 'GET')).instellingen.documenten, { inapp: false, email: false })
})

test('nieuwe profielfoto: niet kunnen lezen gooit de foto niet weg', async () => {
  const pad = `${JAN}/foto/${U(30)}.png`
  zet({ personeel: [jan()] }, { bestanden: [pad] })
  mislukt('personeel')
  assert.equal((await vraag(fotoRoute, 'PUT', { pad }, { id: JAN })).status, 400)
  assert.deepEqual(staat.bestanden, [pad])
  goed()
  assert.equal((await vraag(fotoRoute, 'PUT', { pad }, { id: JAN })).status, 200)
  assert.equal(t('personeel')[0].profielfoto_pad, pad)
})

test('werkblok annuleren of verwijderen: weigert de databank, dan blijft het in de agenda en hoort niemand iets', async () => {
  const wereld = () => zet({ personeel: [jan()], personeel_planning: [blok()], ag_items: [{ id: U(40), bron_ref: `werkblok:${BLOK}`, status: 'open', verwijderd_op: null }] })
  for (const [zoek, soort] of [['', 'update'], ['?definitief=1', 'delete']] as const) {
    wereld(); mislukt('personeel_planning', soort)
    assert.equal((await vraag(planningRoute, 'DELETE', undefined, { id: BLOK, zoek })).status, 400, soort)
    assert.deepEqual([t('personeel_planning')[0].status, t('ag_items')[0].verwijderd_op, t('personeel_meldingen').length, staat.mails.length], ['gepland', null, 0, 0], soort)
    goed()
    assert.equal((await vraag(planningRoute, 'DELETE', undefined, { id: BLOK, zoek })).status, 200, soort)
    assert.ok(t('ag_items')[0].verwijderd_op, soort)
  }
})

test('werkblok annuleren of verwijderen: raakt het niet uit de agenda, dan zegt het antwoord dat', async () => {
  for (const zoek of ['', '?definitief=1']) {
    const wereld = () => zet({ personeel: [jan()], personeel_planning: [blok()], ag_items: [{ id: U(40), bron_ref: `werkblok:${BLOK}`, status: 'open', verwijderd_op: null }] })
    const weg = () => vraag(planningRoute, 'DELETE', undefined, { id: BLOK, zoek })
    for (const soort of ['select', 'update']) {
      wereld(); mislukt('ag_items', soort)
      const r = await weg()
      assert.equal(r.status, 200, `${zoek} ${soort}`)
      assert.match(String(r.waarschuwing), /niet uit de agenda/, `${zoek} ${soort}`)
      assert.equal(t('ag_items')[0].verwijderd_op, null)
    }
    wereld()
    assert.equal('waarschuwing' in await weg(), false, zoek)
    assert.ok(t('ag_items')[0].verwijderd_op)
  }
})

/** Een blok dat bevestigd is en dus in de agenda staat, van een medewerker met een login. */
const inAgenda = (over: Rij = {}) => zet({
  personeel: [jan({ auth_user_id: LOGIN, account_status: 'actief' })], personeel_planning: [blok({ bevestiging: 'bevestigd', ...over })], personeel_beschikbaarheid: [vrij()], staff_members: [], user_roles: [],
  ag_personen: [{ id: U(20), naam: 'Jan Peeters', email: null, user_id: LOGIN, actief: true }], ag_toegewezen: [{ item_id: U(40), persoon_id: U(20) }], sales_pipelines: [{ key: 'nextgenmedia', ag_lijst_id: 'L' }],
  ag_items: [{ id: U(40), bron_ref: `werkblok:${BLOK}`, titel: 'Jan: Montage', status: 'open', start_op: `${DAG}T08:00:00.000Z`, eind_op: `${DAG}T10:00:00.000Z`, verwijderd_op: null }],
}, { gebruiker: { id: LOGIN, email: mail('jan') } })

test('een bevestigd werkblok verzetten: het schuift mee in de agenda, en lukt dat niet dan zegt het antwoord dat', async () => {
  const verzet = () => vraag(planningRoute, 'PATCH', { start_tijd: '14:00', eind_tijd: '16:00' }, { id: BLOK })
  inAgenda()
  assert.equal((await verzet()).status, 200)
  assert.deepEqual([t('ag_items')[0].start_op, t('ag_items')[0].eind_op], [brusselNaarIso(DAG, '14:00'), brusselNaarIso(DAG, '16:00')])
  assert.deepEqual([t('ag_items').length, t('personeel_planning')[0].bevestiging], [1, 'te_bevestigen'])
  for (const soort of ['select', 'update']) {
    inAgenda(); mislukt('ag_items', soort)
    const r = await verzet()
    assert.equal(r.status, 200, soort); assert.match(String(r.waarschuwing), /agenda kon niet mee aangepast/, soort)
  }
  // Nog nooit bevestigd: het staat niet in de agenda en komt er ook niet bij.
  inAgenda({ bevestiging: 'te_bevestigen' }); t('ag_items').length = 0
  const r = await verzet()
  assert.deepEqual([r.status, r.waarschuwing ?? null, t('ag_items').length], [200, null, 0])
})

test('mijn werk: wie een bevestigd blok toch weigert, is daar in de agenda niet meer bezet', async () => {
  const weiger = () => vraag(mijnPlanning, 'POST', { actie: 'weigeren', reden: 'Ziek' }, { id: BLOK })
  inAgenda()
  assert.equal((await weiger()).status, 200)
  assert.ok(t('ag_items')[0].verwijderd_op)
  assert.doesNotMatch(String(t('personeel_meldingen')[0].tekst), /agenda/)
  inAgenda(); mislukt('ag_items', 'update')
  assert.equal((await weiger()).status, 200)
  assert.match(String(t('personeel_meldingen')[0].tekst), /staat nog in de agenda/)
})

test('een dossier met gesprekken, verlof of werkopdrachten gaat niet definitief weg: die zouden mee verdwijnen', async () => {
  for (const tabel of ['een_op_een', 'personeel_afwezigheid', 'werkopdracht_mensen', 'werkopdracht_uren']) {
    zet({ personeel: [jan()], staff_members: [], user_roles: [], personeel_documenten: [], [tabel]: [{ id: U(50), personeel_id: JAN }] })
    const r = await vraag(dossierRoute, 'DELETE', { bevestig_naam: 'Jan Peeters' }, { id: JAN })
    assert.deepEqual([r.status, r.historiek?.overig, t('personeel').length], [409, 1, 1], tabel)
  }
})

test('mijn werk: voortgang of bevestiging die niet bewaard is, geeft een fout en geen melding', async () => {
  const wereld = () => zet({ personeel: [jan({ auth_user_id: LOGIN, account_status: 'actief' })], personeel_planning: [blok()], staff_members: [], user_roles: [], ag_items: [] }, { gebruiker: { id: LOGIN, email: mail('jan') } })
  for (const [methode, body] of [['PATCH', { werkstatus: 'geblokkeerd', voortgang: 'Bestand ontbreekt' }], ['POST', { actie: 'bevestigen' }]] as const) {
    wereld(); mislukt('personeel_planning', 'update')
    assert.equal((await vraag(mijnPlanning, methode, body, { id: BLOK })).status, 400, methode)
    assert.deepEqual([t('personeel_meldingen').length, t('ag_items').length, t('personeel_planning')[0].bevestiging], [0, 0, 'te_bevestigen'], methode)
    goed()
    assert.equal((await vraag(mijnPlanning, methode, body, { id: BLOK })).status, 200, methode)
    assert.equal(t('personeel_meldingen').length, 1, methode)
  }
})

test('1-op-1 weghalen: geweigerd is geen "weg"', async () => {
  zet({ personeel: [jan()], een_op_een: [{ id: GESPREK, personeel_id: JAN, met_user_id: null, medewerker_user_id: null, verwijderd_op: null }] })
  mislukt('een_op_een', 'update')
  assert.equal((await vraag(gesprekRoute, 'POST', { id: GESPREK, weg: true }, { id: JAN })).status, 400)
  goed()
  assert.equal((await vraag(gesprekRoute, 'POST', { id: GESPREK, weg: true }, { id: JAN })).status, 200)
  assert.ok(t('een_op_een')[0].verwijderd_op)
})
