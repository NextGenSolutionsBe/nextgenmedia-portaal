// De bladwijzer van een mailbox (nieuwe projecten en meetinguitnodigingen uit de mail) met een
// nagebootste mailbox en databank: valt de verbinding weg, of lukt het aanmelden niet, dan worden de
// ongelezen mails de volgende ronde opnieuw gelezen. Een onleesbare mail houdt de rest nooit tegen.
import assert from 'node:assert/strict'
import Module from 'module'
import { test, beforeEach } from 'node:test'

const adres = (naam: string, domein: string) => [naam, domein].join('@')
const BUS = adres('info', 'eigen.test')

type Mail = { uid: number; onderwerp: string; groot?: boolean; onleesbaar?: boolean; verbreekt?: boolean }
const staat = { mails: [] as Mail[], aanmelden: true, opgehaald: [] as number[], luistert: false }

class FakeImap {
  usable = false
  mailbox: { uidValidity: bigint } | false = false
  on(naam: string) { if (naam === 'error') staat.luistert = true; return this }
  async connect() {
    if (!staat.aanmelden) throw Object.assign(new Error('nee'), { authenticationFailed: true })
    this.usable = true
  }
  async list() { return [{ path: 'INBOX', specialUse: '\\Inbox' }] }
  async getMailboxLock() { this.mailbox = { uidValidity: BigInt(7) }; return { release() { /* niets */ } } }
  async search() { return staat.mails.map((m) => m.uid) }
  async *fetch(uids: number[]) {
    for (const m of staat.mails.filter((x) => uids.includes(x.uid))) {
      yield {
        uid: m.uid, size: m.groot ? 40_000_000 : 1000, headers: Buffer.from(''),
        bodyStructure: { type: 'multipart/mixed', childNodes: [{ type: 'text/calendar' }] },
        envelope: { from: [{ address: adres(`klant${m.uid}`, 'prospect.test') }], to: [{ address: BUS }], subject: m.onderwerp, date: new Date(), messageId: `<${m.uid}>` },
      }
    }
  }
  async fetchOne(uid: string) {
    const m = staat.mails.find((x) => x.uid === Number(uid))!
    staat.opgehaald.push(m.uid)
    if (m.verbreekt) { this.usable = false; this.mailbox = false; throw new Error('Connection not available') }
    if (m.onleesbaar) throw new Error('kapotte mail')
    return { source: Buffer.from(`Subject: ${m.onderwerp}\r\n\r\nHallo, een vraag.\r\n`) }
  }
  async logout() { /* niets */ }
  close() { /* niets */ }
}

const laad = (Module as unknown as { _load: (n: string, ...r: unknown[]) => unknown })._load
;(Module as unknown as { _load: unknown })._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === 'imapflow') return { ImapFlow: FakeImap }
  return laad.call(this, naam, ...rest)
}
process.env.IMAP_HOST = 'imap.eigen.test'
process.env.IMAP_USER = BUS
process.env.IMAP_PASSWORD = 'x'
process.env.ANTHROPIC_API_KEY = 'x'
// Nooit naar buiten: de AI zegt altijd "geen project".
globalThis.fetch = (async () => new Response(JSON.stringify({ content: [{ text: '{"nieuw_project": false, "zekerheid": 0.9}' }] }), { status: 200 })) as typeof fetch

const scan = new Map<string, Record<string, unknown>>()
/** Net genoeg databank: elke lezing is leeg, behalve de bladwijzer; upsert voegt samen zoals Postgres. */
function admin() {
  const from = (tabel: string) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'gte', 'not', 'is', 'neq', 'order', 'limit', 'insert', 'update']) q[m] = () => q
    q.maybeSingle = async () => ({ data: scan.get(tabel) ?? null, error: null })
    q.upsert = async (rij: Record<string, unknown>) => { scan.set(tabel, { ...(scan.get(tabel) ?? {}), ...rij }); return { error: null } }
    q.then = (goed: (x: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(goed)
    return q
  }
  return { from } as never
}
const boek = { adressen: new Map(), domeinen: new Map(), namen: new Map() } as never
const projecten = async () => (await import('../lib/mail-opvolging/projecten-server')).zoekNieuweProjecten(admin(), boek, { tot: Date.now() + 60_000 })
const uitnodigingen = async () => (await import('../lib/agenda/mail-uitnodigingen')).leesUitnodigingen(admin())

const RONDES = [['mail_project_scan', projecten], ['ag_mail_scan', uitnodigingen]] as const

beforeEach(() => { scan.clear(); staat.mails = []; staat.aanmelden = true; staat.opgehaald = []; staat.luistert = false })

for (const [tabel, ronde] of RONDES) {
  test(`${tabel}: valt de verbinding weg, dan schuift de bladwijzer niet voorbij de ongelezen mail`, async () => {
    scan.set(tabel, { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
    staat.mails = [{ uid: 11, onderwerp: 'Vraag', verbreekt: true }, { uid: 12, onderwerp: 'Nog een vraag' }]
    const [r] = await ronde()
    assert.equal(scan.get(tabel)!.laatste_uid, 10)
    assert.match(String(r.fout), /Connection not available/)
    assert.ok(staat.luistert, 'zonder luisteraar laat een verbroken verbinding de functie crashen')
  })

  test(`${tabel}: lukt het aanmelden niet, dan blijft de bladwijzer staan`, async () => {
    scan.set(tabel, { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
    staat.aanmelden = false
    const [r] = await ronde()
    assert.equal(scan.get(tabel)!.laatste_uid, 10)
    assert.equal(scan.get(tabel)!.uidvalidity, 7)
    assert.ok(r.fout)
  })

  test(`${tabel}: een onleesbare of te grote mail houdt de rest niet tegen`, async () => {
    scan.set(tabel, { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
    staat.mails = [{ uid: 11, onderwerp: 'Kapot', onleesbaar: true }, { uid: 12, onderwerp: 'Groot', groot: true }, { uid: 13, onderwerp: 'Gewoon' }]
    const [r] = await ronde()
    assert.equal(r.fout, null)
    assert.equal(scan.get(tabel)!.laatste_uid, 13)
    assert.deepEqual(staat.opgehaald, [11, 13], 'een te grote mail wordt niet eens opgehaald')
  })
}
