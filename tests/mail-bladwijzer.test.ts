// De bladwijzer van een mailbox (nieuwe projecten en meetinguitnodigingen uit de mail) met een
// nagebootste mailbox en databank: valt de verbinding weg, of lukt het aanmelden niet, dan worden de
// ongelezen mails de volgende ronde opnieuw gelezen. Een onleesbare mail houdt de rest nooit tegen.
import assert from 'node:assert/strict'
import Module from 'module'
import { test, beforeEach } from 'node:test'

const adres = (naam: string, domein: string) => [naam, domein].join('@')
const BUS = adres('info', 'eigen.test')

type Mail = { uid: number; onderwerp: string; id?: string; groot?: boolean; onleesbaar?: boolean; verbreekt?: boolean }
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
        envelope: { from: [{ address: adres(`klant${m.uid}`, 'prospect.test') }], to: [{ address: BUS }], subject: m.onderwerp, date: new Date(), messageId: m.id ?? `<${m.uid}>` },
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
// Nooit naar buiten: de AI zegt "geen project", tenzij een test een ja vraagt.
let project = false
globalThis.fetch = (async () => new Response(JSON.stringify({ content: [{ text: JSON.stringify({ nieuw_project: project, zekerheid: 0.9, titel: 'Website', samenvatting: 'Wil een nieuwe website.' }) }] }), { status: 200 })) as typeof fetch

const scan = new Map<string, Record<string, unknown>>()
/** Wat de databank nu weigert, bv. 'lees mail_projecten', en de voorstellen die ze wel bewaarde. */
const stuk = new Map<string, { code?: string; message: string }>()
const voorstellen: unknown[] = []
/** Net genoeg databank: elke lezing is leeg, behalve de bladwijzer; upsert voegt samen zoals Postgres. Een te lange lijst lukt niet (die staat in het adres). */
function admin() {
  const from = (tabel: string) => {
    const q: Record<string, unknown> = {}
    let teLang = false
    const fout = () => stuk.get(`lees ${tabel}`) ?? (teLang ? { message: 'TypeError: fetch failed' } : null)
    for (const m of ['select', 'eq', 'gte', 'not', 'is', 'neq', 'order', 'limit', 'update']) q[m] = () => q
    q.in = (_kolom: string, lijst: unknown[]) => { teLang ||= encodeURIComponent(lijst.join()).length > 16_000; return q }
    q.insert = async (rij: unknown) => { const error = stuk.get(`bewaar ${tabel}`) ?? null; if (!error) voorstellen.push(rij); return { data: null, error } }
    q.maybeSingle = async () => ({ data: fout() ? null : scan.get(tabel) ?? null, error: fout() })
    q.upsert = async (rij: Record<string, unknown>) => { scan.set(tabel, { ...(scan.get(tabel) ?? {}), ...rij }); return { error: null } }
    q.then = (goed: (x: unknown) => unknown) => Promise.resolve({ data: fout() ? null : [], error: fout() }).then(goed)
    return q
  }
  return { from } as never
}
const boek = { adressen: new Map(), domeinen: new Map(), namen: new Map() } as never
const projecten = async () => (await import('../lib/mail-opvolging/projecten-server')).zoekNieuweProjecten(admin(), boek, { tot: Date.now() + 60_000 })
const uitnodigingen = async () => (await import('../lib/agenda/mail-uitnodigingen')).leesUitnodigingen(admin())

const RONDES = [['mail_project_scan', projecten], ['ag_mail_scan', uitnodigingen]] as const

beforeEach(() => { scan.clear(); stuk.clear(); voorstellen.length = 0; project = false; staat.mails = []; staat.aanmelden = true; staat.opgehaald = []; staat.luistert = false })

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

// De databank werkt even niet mee: dan leest de volgende ronde dezelfde mails opnieuw, en komt er niets dubbel of verloren.
const KAPOT = { message: 'canceling statement due to statement timeout', code: '57014' }
for (const wat of ['lees mail_project_scan', 'lees mail_projecten', 'bewaar mail_projecten']) test(`${wat} lukt niet: de bladwijzer blijft staan en de volgende ronde stelt het project één keer voor`, async () => {
  const T = 'mail_project_scan'
  scan.set(T, { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
  staat.mails = [{ uid: 11, onderwerp: 'Vraag voor een website' }]
  project = true
  stuk.set(wat, KAPOT)
  assert.ok((await projecten())[0].fout)
  assert.deepEqual([scan.get(T)!.uidvalidity, scan.get(T)!.laatste_uid, voorstellen.length], [7, 10, 0])
  stuk.clear()
  assert.equal((await projecten())[0].fout, null)
  assert.deepEqual([scan.get(T)!.laatste_uid, voorstellen.length], [11, 1])
})

test('weigert de databank dat ene voorstel zelf, dan leest de app gewoon verder', async () => {
  scan.set('mail_project_scan', { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
  staat.mails = [{ uid: 11, onderwerp: 'Vraag voor een website' }]
  project = true
  stuk.set('bewaar mail_projecten', { message: 'value too long for type character varying(500)', code: '22001' })
  assert.equal((await projecten())[0].fout, null)
  assert.equal(scan.get('mail_project_scan')!.laatste_uid, 11)
})

for (const [tabel, ronde, standen] of [['mail_project_scan', projecten, [55, 100]], ['ag_mail_scan', uitnodigingen, [260]]] as const) test(`${tabel}: staan er na een tijd zonder lezen honderden mails, dan leest de app ze gewoon bij`, async () => {
  scan.set(tabel, { mailbox: BUS, uidvalidity: 7, laatste_uid: 10 })
  // Zo lang zijn de id's van Outlook.
  staat.mails = Array.from({ length: 250 }, (_, i) => ({ uid: 11 + i, onderwerp: `Vraag ${i}`, id: `<${adres(String(i).padStart(40, 'A'), 'db9pr04mb8234.eurprd04.prod.outlook.test')}>` }))
  for (const tot of standen) {
    assert.equal((await ronde())[0].fout, null)
    assert.equal(scan.get(tabel)!.laatste_uid, tot)
  }
})

test('zijn de kaarten van de Pipeline niet te lezen, dan stelt de app deze ronde niets voor', async () => {
  staat.mails = [{ uid: 11, onderwerp: 'Vraag voor een website' }]
  project = true
  stuk.set('lees opdrachten', KAPOT)
  await assert.rejects(projecten)
  assert.equal(voorstellen.length, 0)
})
