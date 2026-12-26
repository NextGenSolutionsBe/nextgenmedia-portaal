// Een bezet moment lijkt nooit vrij omdat een lezing even mislukte: dan zijn er geen momenten, en kan je opnieuw proberen.
// Uitvoeren: npx tsx --test tests/vrije-momenten-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { tabellen, nepDb, agendaKlaarzetten, AG } from './hulp-meetings-nep'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...r: unknown[]) { const x = laad.call(this, naam, ...r); return naam === 'react' && !x.cache ? { ...x, cache: (f: unknown) => f } : x }
const { berekenVrijeSlots, boekKlantmeeting, verplaatsKlantboeking, klantappMeeting, BoekingFout } = require('../lib/meetings/klantboeking-server') as typeof import('../lib/meetings/klantboeking-server')
const { leesMeeting } = require('../lib/meetings/server') as typeof import('../lib/meetings/server')
const { controleerConflicten } = require('../lib/meetings/kalender-server') as typeof import('../lib/meetings/kalender-server')
const { afwezigheidInBereik } = require('../lib/team/medewerkers-server') as typeof import('../lib/team/medewerkers-server')
const { shootsInBereik } = require('../lib/agenda/server') as typeof import('../lib/agenda/server')

console.error = () => {}
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const AGENDA = 'a0000000-0000-4000-8000-000000000001', KLANT = 'c0000000-0000-4000-8000-00000000000a', BLOK = 'b0000000-0000-4000-8000-000000000001', BRAM = 'd0000000-0000-4000-8000-000000000001'
const Vraag = Object.getPrototypeOf(nepDb.from('klant_meetings')) as { range?: () => unknown }
Vraag.range = function () { return this }
tabellen.sales_clients = [{ id: 'org1', name: 'NextGenMedia', status: 'active', timezone: 'Europe/Brussels', created_at: '2026-01-01T00:00:00Z', slot_interval_min: 30, default_duration_min: 30, buffer_before_min: 0, buffer_after_min: 0, min_notice_min: 60, max_horizon_days: 60, max_per_day: 8 }]
tabellen.sales_calendar_connections.push({
  id: AGENDA, sales_client_id: 'org1', name: 'Agenda', provider: 'google', calendar_id: 'x@agenda', access_token: 'plain:tok', refresh_token: 'plain:ref', token_expires_at: new Date(Date.now() + 3600e3).toISOString(),
  status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: 200511713, account_email: adres('team'), busy_calendar_ids: ['x@agenda'], signature_email: adres('organisator'),
})
tabellen.sales_availability_rules = [0, 1, 2, 3, 4].map((weekday) => ({ sales_client_id: 'org1', weekday, start_time: '09:00:00', end_time: '17:00:00', calendar_id: null }))
tabellen.sales_pipelines.push({ id: 'p-ngm', key: 'nextgenmedia', name: 'NextGenMedia', clickup_list_id: 'L-NGM', default_calendar_id: AGENDA })
tabellen.clients = [{ id: KLANT, company_name: 'Bakkerij Test' }]
tabellen.personeel = [{ id: BRAM, voornaam: 'Bram', achternaam: 'Test', clickup_user_id: 200511713, meeting_agenda_id: null, actief: true, meeting_zichtbaar: true }]
for (const t of ['sales_availability_exceptions', 'sales_appointments', 'app_settings', 'ag_items', 'ag_toegewezen']) tabellen[t] ??= []
agendaKlaarzetten()
// Elke werkdag een vast blok tot 15 uur: enkel 15:00, 15:30, 16:00 en 16:30 zijn vrij.
tabellen.ag_reeksen = [{ id: BLOK, soort: 'blok', blok_type: 'focus', titel: 'Focuswerk', personen: [AG.BRAM], prive: false, dagen: [1, 2, 3, 4, 5], interval_weken: 1, van: '09:00', tot: '15:00', start_datum: '2026-01-05', eind_datum: null, uitzonderingen: [], verwijderd_op: null }]

/** De nagebootste databank, maar de zoveelste lezing van deze tabel mislukt (`naBewaren`: geteld vanaf de nieuwe rij in klant_meetings). */
let stuk: { tabel: string; welke: number; naBewaren?: boolean } | null = null, n = 0
const FOUT = { data: null, error: { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' } }
const db = { ...(nepDb as any), from: (t: string) => {
  const q = (nepDb as any).from(t), echt = q.select.bind(q)
  let schrijft = false
  for (const s of ['insert', 'update', 'upsert', 'delete']) { const e = q[s].bind(q); q[s] = (...a: any[]) => { schrijft = true; if (stuk?.naBewaren && s === 'insert' && t === 'klant_meetings') { stuk.naBewaren = false; n = 0 } return e(...a) } }
  q.select = (...a: any[]) => {
    if (schrijft || stuk?.tabel !== t || stuk.naBewaren || ++n !== stuk.welke) return echt(...a)
    const p: any = new Proxy({}, { get: (_o, k) => (k === 'then' ? (g: any, s: any) => Promise.resolve(FOUT).then(g, s) : () => p) })
    return p
  }
  return q
} } as any
const mislukt = async <T,>(tabel: string, welke: number, doe: () => Promise<T>, naBewaren = false) => { stuk = { tabel, welke, naBewaren }; n = 0; try { return await doe() } finally { assert.ok(n >= welke, `${tabel} werd geen ${welke} keer gelezen`); stuk = null } }
const is503 = (e: unknown) => e instanceof BoekingFout && e.status === 503
const uren = (l: string[]) => [...new Set(l.map((s) => new Date(s).toLocaleTimeString('nl-BE', { timeZone: 'Europe/Brussels', hour: '2-digit', minute: '2-digit' })))].sort()
const VRIJ = ['15:00', '15:30', '16:00', '16:30']
const klantapp = { clientId: KLANT, bedrijf: 'Bakkerij Test', doorEmail: null }
const boek = (start: string, extra: object = {}, bank = db) => boekKlantmeeting(bank, { aanvraag_sleutel: crypto.randomUUID(), naam: 'Ann', email: adres('ann'), start }, new Date(), { ...klantapp, ...extra })

test('elke bron van de vrije momenten: niet te lezen = een fout, nooit extra momenten', async () => {
  const vrij = await berekenVrijeSlots(db, { vers: true })
  assert.deepEqual(uren(vrij.slots), VRIJ)
  for (const tabel of ['ag_reeksen', 'ag_personen', 'klant_meetings', 'app_settings', 'sales_pipelines', 'sales_calendar_connections']) {
    await assert.rejects(mislukt(tabel, 1, () => berekenVrijeSlots(db, { vers: true })), is503, tabel)
  }
  await assert.rejects(mislukt('personeel', 1, () => berekenVrijeSlots(db, { vers: true, teamlidId: BRAM })), is503)
  // Een fout komt nooit in het geheugen terecht: daarna klopt het weer.
  assert.deepEqual(uren((await berekenVrijeSlots(db, { vers: true })).slots), VRIJ)
})

test('boeken: een storing geeft een fout zonder halve boeking; dezelfde aanvraag lukt daarna gewoon', async () => {
  const { slots } = await berekenVrijeSlots(db, { vers: true }), voor = tabellen.klant_meetings.length
  await assert.rejects(mislukt('klant_meetings', 2, () => boek(slots[0])), is503)
  assert.equal(tabellen.klant_meetings.length, voor)
  const r = await boek(slots[0])
  assert.equal(tabellen.klant_meetings.length, voor + 1)
  // Een eigen boeking die even niet te lezen is, bestaat nog wel.
  await assert.rejects(mislukt('klant_meetings', 1, () => klantappMeeting(db, KLANT, r.id)), /Timed out/)
  assert.equal((await klantappMeeting(db, KLANT, r.id))!.id, r.id)
})

test('hapert de nacontrole, dan blijft er geen boeking half staan: ze gaat gewoon door', async () => {
  const { slots } = await berekenVrijeSlots(db, { vers: true })
  const r = await mislukt('sales_calendar_connections', 1, () => boek(slots[2]), true)
  const m = (await leesMeeting(db, r.id))!
  assert.deepEqual([m.status, m.google_status, m.bevestiging_status], ['ingepland', 'ok', 'verzonden'])
})

test('dezelfde boeking nog eens (dubbele klik, time-out) terwijl de databank hapert: niet "moment niet meer vrij", de klant boekte anders een tweede', async () => {
  const { slots } = await berekenVrijeSlots(db, { vers: true }), voor = tabellen.klant_meetings.length
  const invoer = { aanvraag_sleutel: crypto.randomUUID(), naam: 'Ann', email: adres('ann'), start: slots[1] }
  const zelfde = () => boekKlantmeeting(db, { ...invoer }, new Date(), klantapp)
  const r = await zelfde()
  await assert.rejects(mislukt('klant_meetings', 1, zelfde), is503)
  assert.equal((await zelfde()).id, r.id)
  assert.equal(tabellen.klant_meetings.length, voor + 1)
})

test('inplannen vanuit de kalender: een meeting of vast blok dat niet gelezen kon worden = overlap niet nagekeken, geen "niets in de weg"', async () => {
  const { slots } = await berekenVrijeSlots(db, { vers: true })
  const kijk = () => controleerConflicten(db, { agendaId: AGENDA, start: Date.parse(slots[6]), eind: Date.parse(slots[6]) + 1800e3 })
  assert.deepEqual(await kijk(), { betrouwbaar: true, fout: null, lijst: [] })
  for (const tabel of ['klant_meetings', 'ag_reeksen']) {
    const c = await mislukt(tabel, 1, kijk)
    assert.deepEqual([c.betrouwbaar, !!c.fout], [false, true], tabel)
  }
})

test('verplaatsen met een gekozen teamlid: niet te lezen = later opnieuw, niet meer te kiezen = mag nog', async () => {
  const { slots } = await berekenVrijeSlots(db, { vers: true, teamlidId: BRAM })
  tabellen.klant_meetings.splice(0)
  const m = (await leesMeeting(db, (await boek(slots[4], { teamlidId: BRAM })).id))!
  await assert.rejects(mislukt('personeel', 1, () => verplaatsKlantboeking(db, m, { soort: 'klantapp' }, slots[6])), is503)
  assert.equal((await leesMeeting(db, m.id))!.starts_at, m.starts_at)
  tabellen.personeel[0].meeting_zichtbaar = false
  const na = await verplaatsKlantboeking(db, m, { soort: 'klantapp' }, slots[6])
  assert.equal(Date.parse(na.starts_at), Date.parse(slots[6]))
})

test('verlof en shoots: enkel wie er vrije momenten uit afleidt, krijgt een fout', async () => {
  tabellen.personeel_afwezigheid = []; tabellen.shoot_briefings = []
  const van = new Date().toISOString(), tot = new Date(Date.now() + 7 * 86400e3).toISOString(), leeg = new Map<string, string>()
  assert.deepEqual(await mislukt('personeel_afwezigheid', 1, () => afwezigheidInBereik(db, van, tot)), [])
  await assert.rejects(mislukt('personeel_afwezigheid', 1, () => afwezigheidInBereik(db, van, tot, { streng: true })), /Timed out/)
  assert.deepEqual(await mislukt('shoot_briefings', 1, () => shootsInBereik(db, van, tot, leeg, leeg)), [])
  await assert.rejects(mislukt('shoot_briefings', 1, () => shootsInBereik(db, van, tot, leeg, leeg, { streng: true })), /Timed out/)
})

test('op shoot of met verlof kan een klant niets boeken, en niet te lezen = geen momenten', async () => {
  tabellen.klant_meetings.splice(0); tabellen.shoot_briefings = []; tabellen.personeel_afwezigheid = []
  tabellen.personeel = [{ id: BRAM, voornaam: 'Bram', achternaam: 'Test', auth_user_id: 'u-bram', clickup_user_id: 200511713, meeting_agenda_id: null, actief: true, meeting_zichtbaar: true }]
  const dagVan = (s: string) => new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  const vrij = async () => (await berekenVrijeSlots(db, { vers: true })).slots
  const alles = await vrij(), dag = dagVan(alles[8]), anders = alles.filter((s) => dagVan(s) !== dag), op = (l: string[]) => uren(l.filter((s) => dagVan(s) === dag))
  assert.deepEqual(op(alles), VRIJ)
  const shoot = (extra: object) => { tabellen.shoot_briefings = [{ id: 's1', client_id: KLANT, titel: 'Shoot', shoot_date: dag, start_time: '15:30:00', end_time: '16:30:00', status: 'gepland', betrokkenen: [{ email: adres('Organisator') }], created_by: 'u-ander', ...extra }] }

  shoot({}); assert.deepEqual(op(await vrij()), ['15:00', '16:30'])
  shoot({ start_time: null, end_time: null }); assert.deepEqual(op(await vrij()), [])
  shoot({ betrokkenen: [], created_by: 'u-bram' }); assert.deepEqual(op(await vrij()), ['15:00', '16:30']) // zolang niemand gekozen is, is de maker erbij
  // Geannuleerd, of een shoot van een collega: gewoon vrij.
  shoot({ status: 'geannuleerd' }); assert.deepEqual(op(await vrij()), VRIJ)
  shoot({ betrokkenen: [{ email: adres('collega') }] }); assert.deepEqual(op(await vrij()), VRIJ)
  tabellen.shoot_briefings = []

  const verlof = (extra: object) => { tabellen.personeel_afwezigheid = [{ id: 'v1', personeel_id: BRAM, soort: 'verlof', status: 'goedgekeurd', van: dag, tot: dag, ...extra }] }
  verlof({}); assert.deepEqual(op(await vrij()), [])
  assert.deepEqual((await vrij()).filter((s) => dagVan(s) !== dag), anders) // enkel die dag
  verlof({ status: 'aangevraagd' }); assert.deepEqual(op(await vrij()), VRIJ)
  verlof({ personeel_id: 'iemand-anders' }); assert.deepEqual(op(await vrij()), VRIJ)
  // De dossiers van de zaakvoerders hebben geen login: dan telt het ClickUp-nummer.
  tabellen.personeel[0].auth_user_id = null
  verlof({ soort: 'ziekte' }); assert.deepEqual(op(await vrij()), [])
  const weg = await afwezigheidInBereik(db, `${dag}T00:00:00Z`, `${dag}T23:00:00Z`)
  assert.deepEqual(weg.map((a) => [a.personen, a.label]), [[[AG.BRAM], 'Afwezig']])
  tabellen.personeel[0].clickup_user_id = 999; assert.deepEqual(op(await vrij()), VRIJ)
  tabellen.personeel[0] = { ...tabellen.personeel[0], auth_user_id: 'u-bram', clickup_user_id: 200511713 }
  // Staat zijn nummer per vergissing op het dossier van een collega met een eigen login, dan gaat die login voor: hij blijft vrij.
  tabellen.personeel.push({ ...tabellen.personeel[0], id: 'p-chiara', auth_user_id: 'u-chiara' })
  verlof({ personeel_id: 'p-chiara' }); assert.deepEqual(op(await vrij()), VRIJ)
  tabellen.personeel.pop(); verlof({})

  for (const tabel of ['shoot_briefings', 'personeel', 'personeel_afwezigheid']) await assert.rejects(mislukt(tabel, 1, vrij), is503, tabel)
})

test('wie in Personeel geen e-mailadres heeft, komt met het adres uit de agenda op een shoot, en is dan niet te boeken', async () => {
  const { teamLijst, ploegInfo } = require('../lib/shoots/server') as typeof import('../lib/shoots/server')
  tabellen.klant_meetings.splice(0); tabellen.shoot_briefings = []; tabellen.personeel_afwezigheid = []
  const basis = { achternaam: 'Test', telefoon: null, functie: 'Zaakvoerder', actief: true, einddatum: null, meeting_zichtbaar: true, meeting_agenda_id: null, auth_user_id: null }
  tabellen.personeel = [
    { ...basis, id: BRAM, voornaam: 'Bram', email: null, clickup_user_id: 200511713 },
    { ...basis, id: 'p2', voornaam: 'Eigen', email: adres('Eigen'), clickup_user_id: 200511713 },
    { ...basis, id: 'p3', voornaam: 'Onbekend', email: null, clickup_user_id: 999 },
  ]
  const uitAgenda = String(tabellen.ag_personen.find((p: any) => p.id === AG.BRAM)!.email).toLowerCase()
  assert.ok(uitAgenda.includes('@'))
  const team = await teamLijst(db)
  assert.deepEqual(team.map((x) => [x.naam, x.email]), [['Bram Test', uitAgenda], ['Eigen Test', adres('eigen')], ['Onbekend Test', '']])
  assert.equal(Object.values((await ploegInfo(db)).personen).find((x) => x.naam === 'Bram Test')?.email, uitAgenda)
  const vrij = async () => (await berekenVrijeSlots(db, { vers: true })).slots
  const slot = (await vrij())[8], dag = new Date(slot).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  tabellen.shoot_briefings = [{ id: 's1', client_id: KLANT, titel: 'Shoot', shoot_date: dag, start_time: null, end_time: null, status: 'gepland', betrokkenen: [team[0]], created_by: 'u-ander' }]
  assert.ok(!(await vrij()).includes(slot))
})
