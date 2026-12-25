// Uitnodigingen uit de mail: een onleesbaar antwoord van de AI houdt de volgende mails niet tegen, en na een hapering van de
// databank gaat geen uitnodiging, verplaatsing of annulering verloren. Uitvoeren: npx tsx --test tests/uitnodiging-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import Module from 'module'
import { db, leegDb, rijen } from './hulp-postgrest'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const adres = (n: string, d: string) => [n, d].join('@')
type Mail = { uid: number; onderwerp: string; tekst: string; ics?: string }
let mails: Mail[] = []
const ruw = (m: Mail) => Buffer.from(m.ics
  ? ['MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="G"', '', '--G', 'Content-Type: text/plain; charset=utf-8', '', m.tekst, '--G', 'Content-Type: text/calendar; name="uitnodiging.ics"', 'Content-Disposition: attachment; filename="uitnodiging.ics"', '', m.ics, '--G--', ''].join('\r\n')
  : ['MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', m.tekst, ''].join('\r\n'))
class NepImap {
  usable = true
  mailbox: any = false
  on() { return this }
  async connect() {}
  async list() { return [{ path: 'INBOX', specialUse: '\\Inbox', flags: new Set() }] }
  async getMailboxLock(_p: string, o: any) { assert.ok(o?.readOnly, 'enkel lezen'); this.mailbox = { uidValidity: BigInt(7) }; return { release() {} } }
  async search(q: any) { const van = q.uid ? Number(q.uid.split(':')[0]) : 0; return mails.map((m) => m.uid).filter((u) => u >= van) }
  async *fetch(uids: number[]) {
    for (const m of mails.filter((x) => uids.includes(x.uid))) yield {
      uid: m.uid, size: 2000, headers: Buffer.from(''), bodyStructure: m.ics ? { type: 'multipart/mixed', childNodes: [{ type: 'text/plain' }, { type: 'text/calendar' }] } : { type: 'text/plain' },
      envelope: { messageId: `<${m.uid}@vreemd.test>`, subject: m.onderwerp, date: new Date(), from: [{ address: adres('iemand', 'vreemd.test'), name: 'Iemand' }], to: [{ address: adres('info', 'agency.test') }] },
    }
  }
  async fetchOne(uid: string) { return { source: ruw(mails.find((x) => x.uid === Number(uid))!) } }
  async logout() { this.usable = false }
  close() { this.usable = false }
}
const laad = (Module as any)._load
;(Module as any)._load = function (n: string, ...r: unknown[]) { return n === 'server-only' ? {} : n === 'imapflow' ? { ImapFlow: NepImap } : laad.call(this, n, ...r) }
for (const k of Object.keys(process.env)) if (k.startsWith('IMAP_')) delete process.env[k]
Object.assign(process.env, { IMAP_HOST: 'mail.test', IMAP_USER: adres('info', 'agency.test'), IMAP_PASSWORD: 'x', ANTHROPIC_API_KEY: 'x' })
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { leesUitnodigingen, bewaar, annuleerKeren } = require('../lib/agenda/mail-uitnodigingen') as typeof import('../lib/agenda/mail-uitnodigingen')

const over = (d: number, u: number) => { const x = new Date(Date.now() + d * 86_400_000); x.setUTCHours(u, 0, 0, 0); return x.toISOString() }
const dag = (n: number) => over(n, 9).slice(0, 10)
const icsVan = (uid: string, titel: string) => ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTART:${dag(5).replace(/-/g, '')}T090000Z`, `DTEND:${dag(5).replace(/-/g, '')}T100000Z`, `SUMMARY:${titel}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
const ai = (tekst: string) => new Response(JSON.stringify({ content: [{ type: 'text', text: tekst }] }), { status: 200, headers: { 'content-type': 'application/json' } })
const ronde = async () => { const [s] = await leesUitnodigingen(createAdminSupabaseClient() as never); return { bladwijzer: rijen('ag_mail_scan')[0]?.laatste_uid ?? null, fout: s.fout, titels: rijen('ag_mail_voorstellen').map((v) => v.titel).sort() } }
const DRIE = ['Derde meeting', 'Eerste meeting', 'Groeien met AI']
const STORING = { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.', status: 504 }
const goedAntwoord = async () => ai(`{"titel": "Groeien met AI", "datum": "${dag(1)}", "van": "10:00", "tot": null, "zeker": 0.9}`)
beforeEach(() => {
  leegDb()
  mails = [
    { uid: 1, onderwerp: 'Uitnodiging kennismaking', tekst: 'x', ics: icsVan('u1', 'Eerste meeting') },
    { uid: 2, onderwerp: 'Meeting over groeien', tekst: 'Morgen om 10 uur, link: https://meet.google.com/abc-defg-hij' },
    { uid: 3, onderwerp: 'Uitnodiging overleg', tekst: 'x', ics: icsVan('u3', 'Derde meeting') },
  ]
  db.buiten = goedAntwoord
})

test('een AI-antwoord dat geen geldige JSON is: die mail overslaan, de volgende gewoon lezen', async () => {
  db.buiten = async () => ai(`{"titel": "Meeting "Groeien met AI"", "datum": "${dag(1)}", "van": "10:00"}`)
  assert.deepEqual(await ronde(), { bladwijzer: 3, fout: null, titels: ['Derde meeting', 'Eerste meeting'] })
})

test('valt de databank even weg bij het bewaren, dan leest de volgende ronde die mail opnieuw', async () => {
  for (const wat of ['weg' as const, { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }]) {
    leegDb()
    db.buiten = goedAntwoord
    let keer = 0
    db.weiger = (t) => (t === 'ag_mail_voorstellen' && keer++ === 0 ? wat : null)
    const een = await ronde()
    assert.deepEqual([een.bladwijzer, een.titels, !!een.fout], [null, [], true])
    assert.deepEqual(await ronde(), { bladwijzer: 3, fout: null, titels: DRIE })
  }
})

test('loopt een latere mail mis, dan zet een oudere uitnodiging een nieuwere niet terug', async () => {
  const uur = (u: string) => icsVan('u1', 'Overleg').replace(/T090000Z/, `T${u}0000Z`).replace(/T100000Z/, 'T170000Z')
  mails = [{ uid: 1, onderwerp: 'Uitnodiging', tekst: 'x', ics: uur('09') }, { uid: 2, onderwerp: 'Uitnodiging (bijgewerkt)', tekst: 'x', ics: uur('14') }, { uid: 3, onderwerp: 'Uitnodiging overleg', tekst: 'x', ics: icsVan('u3', 'Derde meeting') }]
  let stuk = true
  db.weiger = (t, r) => (stuk && t === 'ag_mail_voorstellen' && r.titel === 'Derde meeting' ? { code: '57014', message: 'canceling statement due to statement timeout', status: 500 } : null)
  const een = await ronde()
  assert.deepEqual([een.bladwijzer, een.titels], [2, ['Overleg']])
  stuk = false
  assert.deepEqual((await ronde()).titels, ['Derde meeting', 'Overleg'])
  assert.match(rijen('ag_mail_voorstellen').find((v) => v.titel === 'Overleg')!.start_op, /T14:00/)
})

test('weigert de databank één voorstel zelf, dan gaat het lezen verder', async () => {
  let keer = 0
  db.weiger = (t) => (t === 'ag_mail_voorstellen' && keer++ === 0 ? { code: '22P05', message: 'unsupported Unicode escape sequence', status: 400 } : null)
  assert.deepEqual(await ronde(), { bladwijzer: 3, fout: null, titels: ['Derde meeting', 'Groeien met AI'] })
})

test('zonder leesbare bladwijzer niets lezen en hem ook niet overschrijven', async () => {
  rijen('ag_mail_scan').push({ mailbox: process.env.IMAP_USER, uidvalidity: 7, laatste_uid: 2 })
  let een = true
  db.leesfout = (t) => { if (een && t === 'ag_mail_scan') { een = false; return STORING } return null }
  const r = await ronde()
  assert.deepEqual([r.bladwijzer, r.titels], [2, []])
  assert.deepEqual((await ronde()).titels, ['Derde meeting'])
})

test('verplaatst of geannuleerd: een mislukte lezing van het vorige voorstel is een fout, geen nieuw voorstel', async () => {
  const ctx = { eigenUids: new Set<string>(), eigenLinks: new Set<string>() }
  const ev = (o = {}) => ({ uid: 'uid-1', herhaling_van: null, titel: 'Overleg', start_op: over(5, 9), eind_op: over(5, 10), heel_dag: false, locatie: null, meet_url: null, platform: null, organisator: null, deelnemers: [], beschrijving: null, geannuleerd: false, bron: 'ics' as const, ...o })
  const mail = { message_id: 'mail-2', van: adres('iemand', 'vreemd.test'), vanNaam: null, onderwerp: 'Overleg', ontvangen: new Date().toISOString() }
  for (const e of [ev({ geannuleerd: true }), ev({ start_op: over(6, 14), eind_op: over(6, 15) })]) {
    leegDb()
    rijen('ag_mail_voorstellen').push({ id: 'v1', mailbox: 'm', message_id: 'mail-1', ics_uid: 'uid-1', status: 'ingepland', item_id: 'agenda-1', start_op: over(5, 9), eind_op: over(5, 10), geannuleerd: false, ontvangen_op: new Date(Date.now() - 3600e3).toISOString() })
    let een = true
    db.leesfout = (t) => { if (een && t === 'ag_mail_voorstellen') { een = false; return STORING } return null }
    await assert.rejects(bewaar(createAdminSupabaseClient() as never, 'm', mail, e as never, ctx as never))
    assert.equal(rijen('ag_mail_voorstellen').length, 1)
    assert.equal(await bewaar(createAdminSupabaseClient() as never, 'm', mail, e as never, ctx as never), true)
    assert.equal(rijen('ag_mail_voorstellen')[1].vervangt_item_id, 'agenda-1')
  }
})

test('een oudere mail (opnieuw gelezen, of ook in een andere mailbox toegekomen) zet een nieuwere nooit terug', async () => {
  const kom = (id: string, urenGeleden: number, dagen: number, uur: number, o = {}) => bewaar(createAdminSupabaseClient() as never, 'm',
    { message_id: id, van: adres('iemand', 'vreemd.test'), vanNaam: null, onderwerp: 'Overleg', ontvangen: new Date(Date.now() - urenGeleden * 3600e3).toISOString() },
    { uid: 'uid-1', herhaling_van: null, titel: 'Overleg', start_op: over(dagen, uur), eind_op: over(dagen, uur + 1), heel_dag: false, locatie: null, meet_url: null, platform: null, organisator: null, deelnemers: [], beschrijving: null, geannuleerd: false, bron: 'ics', ...o } as never,
    { eigenUids: new Set<string>(), eigenLinks: new Set<string>() } as never)
  const staat = () => rijen('ag_mail_voorstellen').map((v) => [v.message_id, v.start_op.slice(11, 13), v.geannuleerd, v.vervangt_item_id ?? null])
  await kom('mail-1', 5, 5, 9)
  assert.equal(await kom('mail-2', 1, 5, 14), true)
  assert.deepEqual([await kom('mail-1', 5, 5, 9), await kom('weg', 3, 5, 9, { geannuleerd: true }), staat()], [false, false, [['mail-2', '14', false, null]]])
  // Ook niet als ze intussen ingepland is; een nieuwere mail wijzigt ze gewoon.
  Object.assign(rijen('ag_mail_voorstellen')[0], { status: 'ingepland', item_id: 'agenda-1' })
  assert.deepEqual([await kom('mail-1', 5, 5, 9), staat().length], [false, 1])
  assert.equal(await kom('mail-3', 0, 6, 11), true)
  assert.deepEqual(staat()[1], ['mail-3', '11', false, 'agenda-1'])
})

test('een geannuleerde reeks: een keer die niet bewaard werd, volgt in de volgende ronde en verdwijnt niet stil', async () => {
  const keer = (n: number, o = {}) => ({ id: `k${n}`, mailbox: 'm', message_id: `keer-${n}`, ics_uid: `reeks#${n}`, titel: 'Overleg', start_op: over(n, 9), eind_op: over(n, 10), geannuleerd: false, ontvangen_op: over(-1, 9), item_id: null, status: 'voorstel', ...o })
  rijen('ag_mail_voorstellen').push(keer(3), keer(4, { status: 'ingepland', item_id: 'agenda-4' }))
  const mail = { message_id: 'weg', van: adres('iemand', 'vreemd.test'), vanNaam: null, onderwerp: 'Geannuleerd', ontvangen: new Date().toISOString() }
  let n = 0
  db.weiger = (t) => (t === 'ag_mail_voorstellen' && ++n === 2 ? 'weg' : null)
  await assert.rejects(annuleerKeren(createAdminSupabaseClient() as never, 'm', mail, 'reeks'))
  await annuleerKeren(createAdminSupabaseClient() as never, 'm', mail, 'reeks')
  assert.deepEqual(rijen('ag_mail_voorstellen').map((v) => [v.ics_uid, v.geannuleerd, v.vervangt_item_id ?? null]), [['reeks#3', true, null], ['reeks#4', false, null], ['reeks#4', true, 'agenda-4']])
})
