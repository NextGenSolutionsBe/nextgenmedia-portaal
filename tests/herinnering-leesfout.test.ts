// Een meeting die even niet te lezen is, trekt haar herinnering nooit in: ze blijft klaarstaan en vertrekt in een latere ronde.
// Uitvoeren: npx tsx --test tests/herinnering-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { tabellen, nepDb, resend } from './hulp-meetings-nep'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stapGoogle, stapClickup, planHerinnering, verwerkHerinneringen, laatsteHerinnering, leesMeeting, afspraakHerinneringBijwerken } from '../lib/meetings/server'
import { valideerMeeting, dag, uur } from '../lib/meetings/model'

console.error = () => {}
const adres = (n: string) => [n, 'klant.test'].join('@')
const AGENDA = 'a0000000-0000-4000-8000-000000000001'
tabellen.sales_calendar_connections.push({ id: AGENDA, name: 'Test', calendar_id: 'test-agenda', access_token: 'plain:tok', refresh_token: 'plain:ref', token_expires_at: new Date(Date.now() + 3600e3).toISOString(), status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: null })
const overUren = (u: number) => new Date(Date.now() + u * 3600e3).toISOString()

/** De nagebootste databank, maar de eerstvolgende `keren` lezingen van `tabel` mislukken. */
let stuk: { tabel: string; keren: number } | null = null
const db = { ...(nepDb as any), from: (t: string) => {
  const q = (nepDb as any).from(t), echt = q.select.bind(q)
  q.select = (...a: any[]) => {
    if (stuk?.tabel !== t || stuk.keren <= 0) return echt(...a)
    stuk.keren--
    const fout = { data: null, error: { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' } }
    const p: any = new Proxy({}, { get: (_o, k) => (k === 'then' ? (g: any, s: any) => Promise.resolve(fout).then(g, s) : () => p) })
    return p
  }
  return q
} } as any
const rij = (id: string) => (tabellen.klant_meeting_herinneringen as any[]).find((h) => h.id === id)

test('meeting: mislukte lezing = later opnieuw met dezelfde sleutel, precies één mail', async () => {
  const start = overUren(30)
  const v: any = valideerMeeting({ titel: 'Overleg', beschrijving: 'Punten', dag: dag(start), uur: uur(start), duur_minuten: 45, klant_ontvangers: [{ naam: 'Klant', email: adres('klant') }], deelnemers: [], herinnering_aan: true } as any)
  const { data } = await (nepDb as any).from('klant_meetings').insert({ aanvraag_sleutel: crypto.randomUUID(), client_id: 'c1', klant_naam: 'Klant', titel: v.waarde.titel, beschrijving: null, starts_at: v.waarde.startsAt, ends_at: v.waarde.endsAt, agenda_id: AGENDA, organisator_naam: 'Test', organisator_email: null, klant_ontvangers: v.waarde.klant_ontvangers, deelnemers: [], herinnering_aan: true, created_by_email: null }).select().single()
  let m = await stapGoogle(nepDb as any, data); m = await stapClickup(nepDb as any, m); await planHerinnering(nepDb as any, m)
  const h = (await laatsteHerinnering(nepDb as any, m.id))!
  rij(h.id).gepland_voor = new Date(Date.now() - 60e3).toISOString()
  const mails = resend.verstuurd.length, sleutel = rij(h.id).verzend_sleutel
  stuk = { tabel: 'klant_meetings', keren: 1 }
  assert.equal((await verwerkHerinneringen(db)).onzeker, 1)
  assert.deepEqual([rij(h.id).status, rij(h.id).bezig_sinds, resend.verstuurd.length - mails], ['gepland', null, 0])
  assert.equal((await verwerkHerinneringen(db)).verzonden, 1)
  assert.deepEqual([rij(h.id).status, rij(h.id).verzend_sleutel, resend.verstuurd.length - mails], ['verzonden', sleutel, 1])
  // Rechtstreeks lezen: een storing is een fout, "bestaat niet" is null.
  stuk = { tabel: 'klant_meetings', keren: 1 }
  await assert.rejects(leesMeeting(db, m.id), /Timed out/)
  assert.equal(await leesMeeting(db, crypto.randomUUID()), null)
})

test('verplaatst terwijl een verzending nog hing: de herinnering volgt het nieuwe moment en vertrekt niet te vroeg', async () => {
  tabellen.sales_appointments ??= []
  const meeting = (start: string) => ({ id: crypto.randomUUID(), titel: 'Overleg', status: 'ingepland', starts_at: start, ends_at: new Date(Date.parse(start) + 1800e3).toISOString(), tijdzone: 'Europe/Brussels', meet_url: 'https://meet.google.com/a-b-c', vorm: 'online', met_meet: true, klant_naam: 'Klant', klant_ontvangers: [{ naam: 'Klant', email: adres('klant') }], deelnemers: [], herinnering_aan: true })
  const afspraak = (start: string) => ({ id: crypto.randomUUID(), starts_at: start, status: 'booked', titel: 'Kennismaking', attendee_email: adres('prospect'), meet_url: 'https://meet.google.com/a-b-c', adres: null, pipeline_id: null, calendar_id: null })
  for (const [tabel, maakRij, kolom] of [['klant_meetings', meeting, 'meeting_id'], ['sales_appointments', afspraak, 'afspraak_id']] as const) {
    const nieuw = overUren(7 * 24), x = maakRij(nieuw)
    tabellen[tabel].push(x)
    const h: any = { id: crypto.randomUUID(), meeting_id: null, afspraak_id: null, [kolom]: x.id, moment: '24u', gepland_voor: overUren(-1), voor_start: overUren(23), ontvangers: [{ naam: 'Klant', email: adres('klant') }], status: 'bezig', bezig_sinds: overUren(-1), pogingen: 1, verzend_sleutel: `km-${crypto.randomUUID()}`, created_at: overUren(-30) }
    tabellen.klant_meeting_herinneringen.push(h)
    const mails = resend.verstuurd.length, sleutel = h.verzend_sleutel
    assert.equal((await verwerkHerinneringen(db)).overgeslagen, 1, tabel)
    assert.deepEqual([rij(h.id).status, Date.parse(rij(h.id).voor_start), resend.verstuurd.length - mails], ['gepland', Date.parse(nieuw), 0], tabel)
    assert.equal(Date.parse(rij(h.id).gepland_voor), Date.parse(nieuw) - 24 * 3600e3)
    assert.notEqual(rij(h.id).verzend_sleutel, sleutel)
    tabellen.klant_meeting_herinneringen.splice(tabellen.klant_meeting_herinneringen.indexOf(rij(h.id)), 1)
  }
})

test('verkoopafspraak: een mislukte lezing van de afspraak of de lijst verandert niets aan de geplande herinnering', async () => {
  tabellen.sales_appointments ??= []
  const id = crypto.randomUUID()
  tabellen.sales_appointments.push({ id, starts_at: overUren(72), status: 'booked', titel: 'Kennismaking', attendee_email: adres('prospect'), meet_url: 'https://meet.google.com/a-b-c', adres: null, pipeline_id: null, calendar_id: null })
  await afspraakHerinneringBijwerken(db, id)
  const lijst = () => (tabellen.klant_meeting_herinneringen as any[]).filter((h) => h.afspraak_id === id).map((h) => h.status)
  assert.deepEqual(lijst(), ['gepland'])
  for (const tabel of ['sales_appointments', 'klant_meeting_herinneringen']) {
    stuk = { tabel, keren: 1 }
    await afspraakHerinneringBijwerken(db, id)
    assert.deepEqual(lijst(), ['gepland'], tabel)
  }
  stuk = null
})
