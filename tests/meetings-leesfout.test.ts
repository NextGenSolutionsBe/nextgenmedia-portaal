// Meetings: kan de databank even iets niet lezen of bewaren, dan vertrekt er geen tweede uitnodiging of herinnering die er
// niet meer hoort te zijn, en zegt de app nooit "geannuleerd", "gepland" of "niet ingepland" als dat niet zo is.
// Uitvoeren: npx tsx --test tests/meetings-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { tabellen, nepDb, google, resend } from './hulp-meetings-nep'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

console.error = () => {}
const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const ik = { id: 'u-ik', email: adres('ik') }
const STORING = { data: null, error: { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' } }
const dood = () => { const p: any = new Proxy({}, { get: (_o, k) => (k === 'then' ? (g: any, s: any) => Promise.resolve(STORING).then(g, s) : () => p) }); return p }

/** De nagebootste databank, maar de zoveelste vraag van deze soort aan deze tabel mislukt (0 = elke). */
let stuk: { tabel: string; soort: 'select' | 'insert' | 'update' | 'delete'; welke: number } | null = null, n = 0
const db = { ...(nepDb as any), from: (t: string) => {
  const q = (nepDb as any).from(t)
  let schrijft = false
  for (const s of ['select', 'insert', 'update', 'delete']) {
    const echt = q[s].bind(q)
    q[s] = (...a: any[]) => {
      if (s === 'select' && schrijft) return echt(...a)
      schrijft = s !== 'select'
      return stuk?.tabel === t && stuk.soort === s && (++n === stuk.welke || !stuk.welke) ? dood() : echt(...a)
    }
  }
  return q
} } as any
const mislukt = async <T,>(tabel: string, soort: NonNullable<typeof stuk>['soort'], welke: number, doe: () => Promise<T>) => {
  stuk = { tabel, soort, welke }; n = 0
  try { return await doe() } finally { assert.ok(n >= Math.max(welke, 1), `${tabel}.${soort} kwam niet voor`); stuk = null }
}

const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => db, requireStaff: async () => ik, getSessionUser: async () => ik }
  if (/(^|\/)weergave$/.test(req)) return { vastBedrijfVan: async () => null, leesBedrijfFilter: async () => 'alles' }
  if (req === '@/lib/meetings/rechten') { const alles = { bekijken: true, toevoegen: true, aanpassen: true }; return { plannerRechten: async () => ({ persoon: { userId: ik.id, email: ik.email, naam: 'Ik' }, meetings: alles, verkoop: alles }), magMeeting: () => true } }
  if (req === '@/lib/audit') return { logAudit: async () => null, requestMeta: () => ({ ip: null, userAgent: null }) }
  const x = vorige.call(this, req, parent, isMain)
  return req === 'react' && !x.cache ? { ...x, cache: (f: unknown) => f } : x
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const s = require('../lib/meetings/server') as typeof import('../lib/meetings/server')
const { valideerMeeting, dag, uur } = require('../lib/meetings/model') as typeof import('../lib/meetings/model')
const lijst = require('../app/api/admin/meetings/route') as typeof import('../app/api/admin/meetings/route')
const afspraak = require('../app/api/admin/meetings/afspraak/[id]/route') as typeof import('../app/api/admin/meetings/afspraak/[id]/route')
const detail = require('../app/api/admin/meetings/[id]/route') as typeof import('../app/api/admin/meetings/[id]/route')

const AGENDA = 'a0000000-0000-4000-8000-000000000001', T = tabellen as Record<string, any[]>
T.sales_calendar_connections.push({ id: AGENDA, name: 'Test', calendar_id: 'test-agenda', access_token: 'plain:tok', refresh_token: 'plain:ref', token_expires_at: new Date(Date.now() + 3600e3).toISOString(), status: 'connected', active: true, pipeline_id: null, clickup_assignee_id: null, signature_email: adres('organisator') })
// In een andere agenda dan die van de afspraak vindt Google niets.
const echteFetch = globalThis.fetch
globalThis.fetch = (async (u: any, o: any) => (String(u).includes('/calendars/primary/') ? new Response('{"error":{"message":"Not Found"}}', { status: 404, headers: { 'content-type': 'application/json' } }) : echteFetch(u, o))) as typeof fetch
const overUren = (u: number) => new Date(Date.now() + u * 3600e3).toISOString()
const START = overUren(72)
const invoer = (extra: object = {}) => ({ titel: 'Overleg', beschrijving: 'Punten', dag: dag(START), uur: uur(START), duur_minuten: 45, klant_ontvangers: [{ naam: 'Ann', email: adres('ann') }], deelnemers: [], herinnering_aan: true, ...extra })
const meeting = async (extra: object = {}) => {
  const v: any = valideerMeeting(invoer() as any)
  return (await (nepDb as any).from('klant_meetings').insert({ aanvraag_sleutel: crypto.randomUUID(), client_id: null, klant_naam: 'Ann', titel: v.waarde.titel, beschrijving: null, starts_at: v.waarde.startsAt, ends_at: v.waarde.endsAt, agenda_id: AGENDA, organisator_naam: 'Test', organisator_email: adres('organisator'), klant_ontvangers: v.waarde.klant_ontvangers, deelnemers: [], herinnering_aan: true, created_by_email: null, ...extra }).select().single()).data
}
const herinneringen = (id: string) => T.klant_meeting_herinneringen.filter((h) => h.meeting_id === id)
const plan = async (body: object) => { const r = await lijst.POST(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify({ aanvraag_sleutel: crypto.randomUUID(), agenda_id: AGENDA, ...invoer(), ...body }) })); return [r.status, await r.json()] as const }

test('herinnering: kan de vorige niet ingetrokken worden, dan is dat een fout en niet "gepland"', async () => {
  const m = await meeting()
  await s.planHerinnering(db, m)
  const nieuw = { ...m, klant_ontvangers: [{ naam: 'Jan', email: adres('jan') }] }
  await assert.rejects(mislukt('klant_meeting_herinneringen', 'update', 0, () => s.planHerinnering(db, nieuw)), /Timed out/)
  await s.planHerinnering(db, nieuw)
  assert.deepEqual(herinneringen(m.id).map((h) => [h.status, h.ontvangers[0].naam]), [['geannuleerd', 'Ann'], ['gepland', 'Jan']])
})

test('herinnering uitgezet of meeting geannuleerd terwijl het intrekken mislukte: er vertrekt niets', async () => {
  const uit = await meeting(), weg = await meeting()
  for (const m of [uit, weg]) await s.planHerinnering(db, m)
  uit.herinnering_aan = false
  T.klant_meetings.find((m) => m.id === uit.id).herinnering_aan = false
  await assert.rejects(mislukt('klant_meeting_herinneringen', 'update', 0, () => s.planHerinnering(db, uit)))
  // Annuleren gaat gewoon door.
  const na = await mislukt('klant_meeting_herinneringen', 'update', 0, () => s.annuleer(db, weg, 'Test', false))
  assert.deepEqual([na.status, na.google_status], ['geannuleerd', 'geannuleerd'])
  const mails = resend.verstuurd.length
  for (const m of [uit, weg]) for (const h of herinneringen(m.id)) h.gepland_voor = overUren(-1)
  assert.equal((await s.verwerkHerinneringen(db)).verzonden, 0)
  assert.deepEqual([resend.verstuurd.length, ...[uit, weg].flatMap((m) => herinneringen(m.id).map((h) => h.status))], [mails, 'geannuleerd', 'geannuleerd'])
})

test('Google: niet te lezen in welke agenda de afspraak staat = niet "bestaat niet" en niet "geannuleerd"', async () => {
  // Het antwoord van Google ging verloren: de afspraak staat er, maar de meeting kent haar agenda nog niet.
  google.verliesAntwoord = true
  const m = await s.stapGoogle(db, await meeting())
  assert.deepEqual([m.google_status, m.google_calendar_id], ['fout', null])
  assert.equal(await mislukt('sales_calendar_connections', 'select', 1, () => s.bestaatGoogleAfspraak(db, m)), 'onbekend')
  assert.equal(await s.bestaatGoogleAfspraak(db, m), 'ja')
  const event = [...google.events.values()].at(-1)!
  const na = await mislukt('sales_calendar_connections', 'select', 1, () => s.annuleerGoogle(db, m, false))
  assert.deepEqual([na.google_status, !!na.google_fout, event.status], ['fout', true, 'confirmed'])
  assert.deepEqual([(await s.annuleerGoogle(db, na, false)).google_status, event.status], ['geannuleerd', 'cancelled'])
})

test('inplannen: niet te lezen of de meeting er al staat = nog niets inplannen, dus geen tweede uitnodiging', async () => {
  assert.equal((await plan({ titel: 'Kennismaking' }))[0], 200)
  const vooraf = [T.klant_meetings.length, google.aangemaakt, resend.verstuurd.length]
  const [st, j] = await mislukt('klant_meetings', 'select', 2, () => plan({ titel: 'Kennismaking' }))
  assert.ok(st === 500 && j.error && !/connection/.test(j.error), `${st} ${j.error}`)
  assert.deepEqual([T.klant_meetings.length, google.aangemaakt, resend.verstuurd.length], vooraf)
  assert.equal((await plan({ titel: 'Kennismaking' }))[0], 409)
})

test('inplannen mislukt bij Google en de rij kan niet weg: de app zegt dat de meeting nog bij Komend staat', async () => {
  google.weigerAanmaak = true
  const [st, j] = await mislukt('klant_meetings', 'delete', 0, () => plan({ titel: 'Geweigerd' }))
  assert.deepEqual([st, T.klant_meetings.some((m) => m.id === j.meeting?.id)], [502, true])
  assert.match(j.error, /staat bij Komend/)
  google.weigerAanmaak = true
  const [st2, j2] = await plan({ titel: 'Ook geweigerd' })
  assert.deepEqual([st2, T.klant_meetings.some((m) => m.titel === 'Ook geweigerd')], [502, false])
  assert.match(j2.error, /niet ingepland/)
})

test('verkoopafspraak: raakt de herinnering niet gepland, dan zegt de knop dat ook', async () => {
  const id = crypto.randomUUID()
  T.sales_appointments = [{ id, starts_at: START, status: 'booked', titel: 'Kennismaking', attendee_email: adres('prospect'), meet_url: 'https://meet.google.com/a-b-c', adres: null, pipeline_id: null, calendar_id: null }]
  const knop = async () => { const r = await afspraak.PATCH(new NextRequest('http://x/api', { method: 'PATCH', body: JSON.stringify({ actie: 'herinnering_plannen' }) }), { params: { id } }); return [r.status, await r.json()] as const }
  const van = () => T.klant_meeting_herinneringen.filter((h) => h.afspraak_id === id).map((h) => h.status)
  const [st, j] = await mislukt('klant_meeting_herinneringen', 'insert', 0, knop)
  assert.deepEqual([st, !!j.error, van()], [500, true, []])
  assert.deepEqual([(await knop())[0], van()], [200, ['gepland']])
  // Verplaatst, en de oude kan niet weg: ook dat is geen "gelukt".
  T.sales_appointments[0].starts_at = overUren(96)
  assert.equal((await mislukt('klant_meeting_herinneringen', 'update', 0, knop))[0], 500)
  assert.deepEqual([(await knop())[0], van()], [200, ['geannuleerd', 'gepland']])
})

test('verkoopafspraak met een andere genodigde: lukte het bijwerken niet, dan gaat de herinnering toch enkel naar wie er nu op staat', async () => {
  const jan = { naam: 'Jan', email: adres('jan') }
  // De nagebootste databank laat maar één geplande herinnering zonder meeting toe: die van de vorige test eerst weg.
  T.klant_meeting_herinneringen = T.klant_meeting_herinneringen.filter((h) => h.meeting_id)
  for (const [nieuw, uitkomst] of [[adres('nieuw'), 'verzonden'], [null, 'geannuleerd'], [jan.email, 'verzonden']] as const) {
    const a = { id: crypto.randomUUID(), starts_at: START, status: 'booked', titel: 'Kennismaking', attendee_email: jan.email as string | null, meet_url: 'https://meet.google.com/a-b-c', adres: null, pipeline_id: null, calendar_id: null, sales_leads: { sales_contacts: { name: 'Jan' } } }
    T.sales_appointments = [a]
    assert.equal(await s.afspraakHerinneringBijwerken(db, a.id), true)
    const h = T.klant_meeting_herinneringen.find((x) => x.afspraak_id === a.id)
    a.attendee_email = nieuw
    if (nieuw !== jan.email) assert.equal(await mislukt('klant_meeting_herinneringen', 'update', 0, () => s.afspraakHerinneringBijwerken(db, a.id)), false)
    assert.deepEqual([h.status, h.ontvangers], ['gepland', [jan]])
    h.gepland_voor = overUren(-1)
    const mails = resend.verstuurd.length
    await s.verwerkHerinneringen(db)
    const naar = uitkomst === 'verzonden' ? [nieuw] : []
    assert.deepEqual([h.status, resend.verstuurd.slice(mails).flatMap((m) => m.to)], [uitkomst, naar])
    if (nieuw) assert.deepEqual(h.ontvangers, [{ naam: 'Jan', email: nieuw }])
  }
})

test('meeting openen: niet te lezen aan welke kaart ze hangt = het veld blijft weg, "geen kaart" is null', async () => {
  const kaart = { id: crypto.randomUUID(), titel: 'Website', client_id: null, klant_vrij: 'Bakkerij', diensten: [], status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', verantwoordelijke: 'Bram' }
  T.opdrachten = [kaart]
  const m = await meeting({ project_id: kaart.id }), los = await meeting()
  const haal = async (id: string) => { const r = await detail.GET(new NextRequest('http://x/api'), { params: { id } }); return [r.status, await r.json()] as const }
  assert.equal((await haal(m.id))[1].kaart.id, kaart.id)
  assert.equal((await haal(los.id))[1].kaart, null)
  // De tweede vraag aan de Pipeline is die van de kaart (de eerste haalt enkel de titel).
  const [st, j] = await mislukt('opdrachten', 'select', 2, () => haal(m.id))
  assert.deepEqual([st, 'kaart' in j, j.project.id, j.meeting.id], [200, false, kaart.id, m.id])
})
