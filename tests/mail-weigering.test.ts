// Mail-opvolging: weigert de databank één mail, dan blijft enkel die achter en leest de app gewoon verder.
// Is de databank even weg, dan wordt er niets overgeslagen. En het adresboek kent elke lead met een klant
// of een kaart, ook als er duizenden leads in de bellijsten staan (25 dec 2026). Is het adresboek even niet te
// lezen, dan stopt de ronde voor ze een mailbox opent. Een afgekapte uitnodiging houdt de agenda niet tegen.
// Uitvoeren: npx tsx --test tests/mail-weigering.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { db, leegDb, rijen, strengeAi, type Weiger } from './hulp-postgrest'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const adres = (naam: string, domein = 'klant.test') => [naam, domein].join('@')
const BUS = adres('info', 'eigen.test')
type Mail = { uid: number; van: string; onderwerp: string; tekst: string; datum?: Date }
let mails: Mail[] = []

class FakeImap {
  mailbox: { uidValidity: bigint } | false = false
  private pad = ''
  on() { return this }
  async connect() { /* niets */ }
  async list() { return [{ path: 'INBOX', specialUse: '\\Inbox' }, { path: 'Sent', specialUse: '\\Sent' }] }
  async getMailboxLock(pad: string, o: { readOnly?: boolean }) {
    assert.equal(o?.readOnly, true, 'de app opent een mailbox enkel om te lezen')
    this.pad = pad
    this.mailbox = { uidValidity: BigInt(7) }
    return { release() { /* niets */ } }
  }
  private lijst() { return this.pad === 'INBOX' ? mails : [] }
  async search(q: { uid?: string }) { const van = q.uid ? Number(q.uid.split(':')[0]) : 0; return this.lijst().map((m) => m.uid).filter((u) => u >= van) }
  async *fetch(uids: number[]) {
    for (const m of this.lijst().filter((x) => uids.includes(x.uid))) {
      yield { uid: m.uid, size: 1000, envelope: { from: [{ address: m.van }], to: [{ address: BUS }], subject: m.onderwerp, date: m.datum ?? new Date(), messageId: `<${m.uid}@klant.test>` } }
    }
  }
  async fetchOne(uid: string) {
    const m = this.lijst().find((x) => x.uid === Number(uid))!
    return { source: Buffer.from(`Subject: x\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${m.tekst}\r\n`) }
  }
  async logout() { /* niets */ }
  close() { /* niets */ }
}
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === 'imapflow') return { ImapFlow: FakeImap }
  if (naam === '@/lib/sales/google-calendar') return { lijstAgendaEvents: async () => [] }
  if (naam === './projecten-server') return { zoekNieuweProjecten: async () => [] }
  if (naam === '@/lib/supabase/server') return { createAdminSupabaseClient }
  return laad.call(this, naam, ...rest)
}
Object.assign(process.env, { IMAP_HOST: 'imap.eigen.test', IMAP_USER: BUS, IMAP_PASSWORD: 'x', ANTHROPIC_API_KEY: 'x', CRON_SECRET: 'geheim' })
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { leesMailEnAgenda } = require('../lib/mail-opvolging/sync-server') as typeof import('../lib/mail-opvolging/sync-server')
const { laadAdresboek } = require('../lib/mail-opvolging/adresboek-server') as typeof import('../lib/mail-opvolging/adresboek-server')
const { leesMailInhoud, beoordeelProject } = require('../lib/mail-opvolging/ai') as typeof import('../lib/mail-opvolging/ai')
const { mailDatum } = require('../lib/mail-opvolging/mailboxen') as typeof import('../lib/mail-opvolging/mailboxen')
const { leesUitnodigingen } = require('../lib/agenda/mail-uitnodigingen') as typeof import('../lib/agenda/mail-uitnodigingen')
const planner = require('../app/api/cron/mail-opvolging/route') as typeof import('../app/api/cron/mail-opvolging/route')

const klantmail = (uid: number, tekst = 'Wanneer kunnen we starten?', onderwerp = `Re: contract ${uid}`): Mail => ({ uid, van: adres('info'), onderwerp, tekst })
const logboek: string[] = []
const ronde = async () => {
  const warn = console.warn
  console.warn = (...a: unknown[]) => { logboek.push(JSON.stringify(a)) }
  try { return (await leesMailEnAgenda(createAdminSupabaseClient())).mappen.find((m) => m.map === 'inbox')! } finally { console.warn = warn }
}
const bladwijzer = () => rijen('mail_sync_status').find((r) => r.map === 'inbox')?.laatste_uid
const bewaard = () => rijen('mail_berichten').map((r) => r.uid).sort((a, b) => a - b)
const weigerMail = (f: Weiger, uid: number) => { db.weiger = (tabel, r) => (tabel === 'mail_berichten' && r.uid === uid ? f : null) }
const WAARDE: Weiger = { code: '22001', message: 'value too long for type character varying(500)' }

beforeEach(() => {
  leegDb()
  logboek.length = 0
  db.tabellen = {
    clients: [{ id: 'k1', company_name: 'Klant', email: adres('info'), facturatie_email: null, website_url: null, archived_at: null }],
    opdrachten: [{ id: 'o1', client_id: 'k1', lead_id: null, status: 'contract_verstuurd', updated_at: '2026-12-20', titel: 'Website', klant_vrij: null }],
    // Een genodigde van een meeting, zonder klant of kaart.
    klant_meetings: [{ id: 'm1', client_id: null, project_id: null, lead_id: null, klant_ontvangers: [{ email: adres('bezoeker', 'elders.test') }] }],
    mail_sync_status: [{ mailbox: BUS, map: 'inbox', uidvalidity: 7, laatste_uid: 10 }],
  }
  db.buiten = strengeAi(() => new Response(JSON.stringify({ content: [{ text: '{"soort":"vraag","samenvatting":"Vraagt een datum","taken":[]}' }] })))
})

test('vreemde tekens in een onderwerp of een antwoord houden de mailbox niet tegen', async () => {
  mails = [
    { uid: 11, van: adres('bezoeker', 'elders.test'), onderwerp: 'Hallo\u0000 daar', tekst: 'x' },
    klantmail(12, 'a'.repeat(299) + '\u{1F600} tot morgen'),
    klantmail(13),
  ]
  const r = await ronde()
  assert.equal(r.fout, null)
  assert.deepEqual(bewaard(), [11, 12, 13])
  assert.equal(rijen('mail_berichten').find((x) => x.uid === 11)?.onderwerp, 'Hallo daar')
  assert.equal(rijen('mail_berichten').find((x) => x.uid === 12)?.fragment, 'a'.repeat(299))
  assert.equal(bladwijzer(), 13)
})

test('een lange mail die midden in een emoji afgekapt wordt, leest de AI gewoon', async () => {
  const lang = (max: number) => 'a'.repeat(max - 1) + '\u{1F600}'
  const mail = { onderwerp: lang(200), datum: '2026-12-20', klant: lang(80) }
  assert.equal((await leesMailInhoud({ ...mail, richting: 'in', tekst: lang(2500), fase: null }))?.soort, 'vraag')
  await assert.doesNotReject(beoordeelProject({ ...mail, tekst: lang(3000), van: adres('info'), vanNaam: lang(80), lopend: [], merk: 'NextGenMedia', formulier: false }))
})

test('weigert de databank één mail, dan staan de andere er en leest de volgende ronde verder', async () => {
  mails = [klantmail(11), klantmail(12, 'x', 'Vertrouwelijk onderwerp'), klantmail(13)]
  weigerMail(WAARDE, 12)
  const r = await ronde()
  assert.equal(r.fout, null)
  assert.equal(r.bewaard, 2)
  assert.deepEqual(bewaard(), [11, 13])
  assert.equal(bladwijzer(), 13)
  assert.equal(rijen('mail_sync_status').find((x) => x.map === 'inbox')?.aantal_bewaard, 2)
  // In het logboek staat welke mail (map en uid), nooit wat erin staat of van wie ze komt.
  assert.equal(logboek.length, 1)
  assert.match(logboek[0], /"uid":12/)
  assert.doesNotMatch(logboek[0], /Vertrouwelijk|klant\.test/)
  mails.push(klantmail(14))
  assert.equal((await ronde()).bewaard, 1)
  assert.deepEqual(bewaard(), [11, 13, 14])
})

test('is dat de enige nieuwe mail, dan blijft de app er niet op hangen', async () => {
  mails = [klantmail(11)]
  weigerMail(WAARDE, 11)
  assert.equal((await ronde()).bewaard, 0)
  assert.equal(bladwijzer(), 11)
})

test('storing, timeout of een klant die net verwijderd werd: niets overgeslagen, de volgende ronde leest alles opnieuw', async () => {
  const gevallen: Weiger[] = ['weg', { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }, { code: '23503', message: 'insert or update on table "mail_berichten" violates foreign key constraint', status: 409 }]
  for (const f of gevallen) {
    db.tabellen.mail_berichten = []
    db.tabellen.mail_sync_status = [{ mailbox: BUS, map: 'inbox', uidvalidity: 7, laatste_uid: 10 }]
    mails = [klantmail(11), klantmail(12), klantmail(13)]
    weigerMail(f, 12)
    const r = await ronde()
    assert.ok(r.fout, JSON.stringify(f))
    assert.equal(bladwijzer(), 10)
    db.weiger = null
    assert.equal((await ronde()).bewaard, 3)
    assert.deepEqual(bewaard(), [11, 12, 13])
    assert.equal(bladwijzer(), 13)
  }
})

test('valt de databank weg terwijl we de geweigerde mail zoeken, dan schuift de bladwijzer niet op', async () => {
  mails = Array.from({ length: 8 }, (_, i) => klantmail(11 + i))
  // Het hele pakket wordt geweigerd om mail 11; bij de kleinere pakketten is de databank even weg.
  db.weiger = (tabel, r, aantal) => (tabel !== 'mail_berichten' ? null : aantal === 8 ? (r.uid === 11 ? WAARDE : null) : aantal === 2 ? 'weg' : r.uid === 11 ? WAARDE : null)
  assert.ok((await ronde()).fout)
  assert.equal(bladwijzer(), 10)
  weigerMail(WAARDE, 11)
  await ronde()
  assert.deepEqual(bewaard(), [12, 13, 14, 15, 16, 17, 18])
  assert.equal(bladwijzer(), 18)
})

test('adresboek: een lead met een klant of een kaart telt altijd mee, hoe lang de bellijsten ook zijn', async () => {
  db.tabellen.abm_bedrijven = Array.from({ length: 4854 }, (_, i) => ({ id: `lead-${String(i).padStart(5, '0')}`, email: adres(`lead${i}`, `bedrijf${i}.test`), website: null, client_id: null, opdracht_id: null }))
  Object.assign(db.tabellen.abm_bedrijven[3], { client_id: 'k1' })
  Object.assign(db.tabellen.abm_bedrijven[2500], { opdracht_id: 'o1' })
  Object.assign(db.tabellen.abm_bedrijven[4853], { client_id: 'k1', opdracht_id: 'o1' })
  const boek = await laadAdresboek(createAdminSupabaseClient())
  assert.deepEqual(boek.adressen.get(adres('lead3', 'bedrijf3.test')), { client_id: 'k1', opdracht_id: null })
  assert.deepEqual(boek.adressen.get(adres('lead2500', 'bedrijf2500.test')), { client_id: null, opdracht_id: 'o1' })
  assert.deepEqual(boek.adressen.get(adres('lead4853', 'bedrijf4853.test')), { client_id: 'k1', opdracht_id: 'o1' })
  // Een lead zonder klant of kaart hoort er nog altijd niet in.
  assert.ok(!boek.adressen.has(adres('lead4', 'bedrijf4.test')))
})

test('de datum van een mail blijft zoals ze is; ontbreekt ze of kan ze niet kloppen, dan telt nu', () => {
  const nu = Date.parse('2026-12-25T12:00:00Z'), dag = 86_400_000
  for (const goed of ['2000-01-01T00:00:00.000Z', '2026-11-24T08:15:30.000Z', '2026-12-25T12:00:00.000Z', '2026-12-26T02:00:00.000Z']) {
    assert.equal(mailDatum(new Date(goed), nu), goed)
    assert.equal(mailDatum(goed, nu), goed)
  }
  for (const fout of [undefined, null, '', 'gisteren', new Date('x'), new Date('+020266-12-25T00:00:00Z'), new Date('-000001-01-01T00:00:00Z'), new Date('1999-12-31T23:59:59Z'), new Date(nu + 3 * dag)]) {
    assert.equal(mailDatum(fout, nu), '2026-12-25T12:00:00.000Z', String(fout))
  }
})

test('een mail met een datum die niet kan, wordt gewoon bewaard en telt als nu', async () => {
  mails = [{ ...klantmail(11), datum: new Date('+020266-12-25T00:00:00Z') }, { ...klantmail(12), datum: new Date('2026-12-20T09:30:00Z') }]
  assert.equal((await ronde()).bewaard, 2)
  const op = (uid: number) => rijen('mail_berichten').find((r) => r.uid === uid)!.verzonden_op
  assert.ok(Math.abs(Date.parse(op(11)) - Date.now()) < 60_000, op(11))
  assert.equal(op(12), '2026-12-20T09:30:00.000Z')
  assert.deepEqual(logboek, [])
})

const TRAAG: Weiger = { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.', status: 504 }

test('is een deel van het adresboek even niet te lezen, dan stopt de ronde en leest de volgende alles', async () => {
  mails = [klantmail(11), klantmail(12)]
  for (const deel of ['clients', 'client_users', 'contracts', 'offertes', 'klant_meetings', 'opdrachten', 'sales_appointments', 'abm_bedrijven', 'mail_projecten']) {
    db.leesfout = (tabel) => (tabel === deel ? TRAAG : null)
    await assert.rejects(ronde(), /connection pool/, deel)
    assert.equal(bladwijzer(), 10, deel)
  }
  db.leesfout = null
  assert.equal((await ronde()).bewaard, 2)
  assert.deepEqual(bewaard(), [11, 12])
})

test('is de bladwijzer even niet te lezen, dan begint de app niet opnieuw bij de oude mails', async () => {
  mails = [klantmail(5), klantmail(11)]
  db.leesfout = (tabel) => (tabel === 'mail_sync_status' ? TRAAG : null)
  assert.ok((await ronde()).fout)
  assert.deepEqual([bladwijzer(), bewaard()], [10, []])
  db.leesfout = null
  assert.equal((await ronde()).fout, null)
  assert.deepEqual([bladwijzer(), bewaard()], [11, [11]])
})

test('de planner meldt zo een ronde als mislukt', async () => {
  mails = [klantmail(11)]
  const vraag = async () => {
    const error = console.error
    console.error = () => {}
    try { const r = await planner.GET(new NextRequest('https://app.test/api', { headers: { authorization: 'Bearer geheim' } })); return { status: r.status, j: await r.json() } } finally { console.error = error }
  }
  db.leesfout = (tabel) => (tabel === 'clients' ? TRAAG : null)
  const mislukt = await vraag()
  assert.equal(mislukt.status, 500)
  assert.ok(mislukt.j.error)
  assert.equal(mislukt.j.ok, undefined)
  db.leesfout = null
  const goed = await vraag()
  assert.deepEqual([goed.status, goed.j.ok, goed.j.mappen[0].bewaard], [200, true, 1])
})

test('uitnodigingen: een mail die midden in een emoji afgekapt wordt, leest de AI gewoon', async () => {
  const dag = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
  db.buiten = strengeAi(() => new Response(JSON.stringify({ content: [{ text: JSON.stringify({ titel: 'Overleg', datum: dag, van: '10:00', tot: '11:00', zeker: 0.9 }) }] })))
  const link = 'https://meet.google.com/abc-defg-hij '
  mails = [
    klantmail(11, link, `Uitnodiging ${'a'.repeat(187)}\u{1F600}`),
    klantmail(12, `${link}${'a'.repeat(2499 - link.length)}\u{1F600} tot dan`, 'Uitnodiging overleg'),
  ]
  const [r] = await leesUitnodigingen(createAdminSupabaseClient())
  assert.equal(r.fout, null)
  assert.equal(r.voorstellen, 2)
  assert.equal(rijen('ag_mail_scan')[0].laatste_uid, 12)
})
