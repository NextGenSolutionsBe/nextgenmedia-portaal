// Aankoopfacturen: weigert de databank een mail, dan telt dat als poging en leest de app na vijf pogingen
// gewoon verder. Een storing of een timeout telt nooit: een echte factuur wordt daardoor nooit overgeslagen
// (25 dec 2026). Kan een mail of een pdf nooit gelezen worden, dan houdt ze de volgende niet tegen.
// Hele rondes met een nagebootste mailbox, Gmail, databank en AI.
// Uitvoeren: npx tsx --test tests/aankoopfacturen-weigering.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { db, leegDb, rijen, strengeAi, type Rij, type Weiger } from './hulp-postgrest'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const adres = (naam: string, domein: string) => [naam, domein].join('@')
const BUS = adres('info', 'nextgenmedia.be'), GMAIL = adres('facturen', 'gmail.test')
/** `kapot`: de mail-lezer (mailparser) geeft een fout. `datum`: de datumkop van de mail, standaard nu. */
type Mail = { uid: number; map: string; onderwerp: string; naam: string; nr: string; kapot?: boolean; datum?: Date }
let mails: Mail[] = []
const mail = (uid: number, nr: string, o: Partial<Mail> = {}): Mail => ({ uid, nr, map: 'INBOX', onderwerp: `Factuur ${nr}`, naam: 'Leverancier', ...o })
const ruw = (m: Mail) => Buffer.from([
  ...(m.kapot ? ['X-Test: kapot'] : []),
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="G"', '',
  '--G', `Content-Type: application/pdf; name="factuur-${m.nr}.pdf"`, 'Content-Disposition: attachment', 'Content-Transfer-Encoding: base64', '',
  Buffer.from(`%PDF-1.4\n% NR:${m.nr}\n%%EOF\n`).toString('base64'), '--G--', '',
].join('\r\n'))

class FakeImap {
  usable = true
  mailbox: { uidValidity: bigint } | false = false
  private pad = ''
  on() { return this }
  async connect() { /* niets */ }
  async list() { return [{ path: 'INBOX', specialUse: '\\Inbox', flags: new Set() }, { path: 'INBOX.Junk', specialUse: '\\Junk', flags: new Set() }] }
  async getMailboxLock(pad: string, o: { readOnly?: boolean }) {
    assert.equal(o?.readOnly, true, 'de app opent een mailbox enkel om te lezen')
    this.pad = pad
    this.mailbox = { uidValidity: BigInt(7) }
    return { release() { /* niets */ } }
  }
  private lijst() { return mails.filter((m) => m.map === this.pad) }
  async search(q: { uid?: string }) { const van = q.uid ? Number(q.uid.split(':')[0]) : 0; return this.lijst().map((m) => m.uid).filter((u) => u >= van) }
  async *fetch(uids: number[]) {
    for (const m of this.lijst().filter((x) => uids.includes(x.uid))) {
      yield {
        uid: m.uid, size: 2000, headers: Buffer.from(''), bodyStructure: { type: 'multipart/mixed', childNodes: [{ type: 'application/pdf', dispositionParameters: { filename: `factuur-${m.nr}.pdf` } }] },
        envelope: { messageId: `<${m.uid}@leverancier.test>`, subject: m.onderwerp, date: m.datum ?? new Date(), from: [{ address: adres('boekhouding', 'leverancier.test'), name: m.naam }], to: [{ address: BUS }] },
      }
    }
  }
  async fetchOne(uid: string) { return { source: ruw(this.lijst().find((x) => x.uid === Number(uid))!) } }
  async logout() { this.usable = false }
  close() { this.usable = false }
}
const GISTEREN = Date.now() - 86_400_000
const gmail = {
  gmailToken: async () => ({ token: 't' }),
  gmailZoek: async () => mails.map((m) => String(m.uid)),
  gmailKop: async (_t: string, id: string) => {
    const m = mails.find((x) => String(x.uid) === id)!
    return { id, datum: GISTEREN + m.uid, grootte: 2000, van: adres('boekhouding', 'leverancier.test'), vanNaam: m.naam, onderwerp: m.onderwerp, ontvangers: [GMAIL], koppen: '', messageId: `<${id}@leverancier.test>` }
  },
  gmailRuw: async (_t: string, id: string) => ruw(mails.find((x) => String(x.uid) === id)!),
}
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === 'imapflow') return { ImapFlow: FakeImap }
  if (naam === './gmail') return gmail
  if (naam === 'mailparser') {
    const echt = laad.call(this, naam, ...rest)
    return { ...echt, simpleParser: async (bron: Buffer, o: unknown) => { if (bron.includes('X-Test: kapot')) throw new Error('kan deze mail niet lezen'); return echt.simpleParser(bron, o) } }
  }
  if (naam === '@/lib/email') return { sendEmail: async () => { throw new Error('nooit mailen in deze test') } }
  return laad.call(this, naam, ...rest)
}
for (const k of Object.keys(process.env)) if (k.startsWith('IMAP_')) delete process.env[k]
process.env.ANTHROPIC_API_KEY = 'x'
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { haalFacturenOp } = require('../lib/aankoopfacturen/server') as typeof import('../lib/aankoopfacturen/server')

/** Welke pdf's de AI las, in volgorde. */
const gelezen: string[] = []
const aantalKeer = (nr: string) => gelezen.filter((x) => x === nr).length
const ronde = async () => {
  const [log, warn] = [console.log, console.warn]
  console.log = console.warn = () => {}
  try { return await haalFacturenOp(createAdminSupabaseClient(), 80_000) } finally { console.log = log; console.warn = warn }
}
const rondes = async (n: number) => { for (let i = 0; i < n; i++) await ronde() }
const facturen = () => rijen('aankoop_facturen').map((f) => f.factuurnummer).sort()
const weigerFactuur = (f: Weiger, welke: (r: Rij) => boolean) => { db.weiger = (tabel, r) => (tabel === 'aankoop_facturen' && welke(r) ? f : null) }
const WAARDE: Weiger = { code: '22003', message: 'numeric field overflow' }

/** De AI weigert één pdf met deze melding, zoals ze dat doet (400); de andere leest ze gewoon. */
const aiWeigert = (nr: string, message: string) => {
  const gewoon = db.buiten!
  db.buiten = async (url, init) => {
    const r = await gewoon(url, init)
    return gelezen.at(-1) === nr ? new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }), { status: 400 }) : r
  }
}

/** Dezelfde test voor een gewone mailbox (IMAP) en voor Gmail. */
const BRONNEN = {
  'een mailbox': () => { Object.assign(process.env, { IMAP_HOST: 'imap.test', IMAP_USER: BUS, IMAP_PASSWORD: 'x' }) },
  Gmail: () => { delete process.env.IMAP_USER; rijen('aankoop_gmail').push({ account_email: GMAIL, access_token: 'x', refresh_token: 'x', token_verloopt_op: null, laatste_datum: null, bezig_tot: null }) },
}
const voortgang = () => (rijen('aankoop_factuur_scan').find((r) => r.mailbox === BUS) ?? rijen('aankoop_gmail')[0])?.halverwege ?? null

beforeEach(() => {
  leegDb()
  gelezen.length = 0
  db.uniek = { aankoop_facturen: [['sha256'], ['message_id', 'bijlage_index']] }
  db.buiten = strengeAi((init) => {
    const vraag = JSON.parse(String(init?.body)) as { messages: { content: { source?: { data: string } }[] }[] }
    const nr = /NR:(\S+)/.exec(Buffer.from(vraag.messages[0].content[0].source?.data ?? '', 'base64').toString())![1]
    gelezen.push(nr)
    const lezing = { is_factuur: true, zekerheid: 0.95, leverancier: 'Leverancier', factuurnummer: nr, factuurdatum: '2026-12-20', bedrag_incl: 121, bedrag_excl: 100, munt: 'EUR', klant_btw: 'BE1044961303' }
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(lezing) }] }))
  })
})

for (const [bron, klaarzetten] of Object.entries(BRONNEN)) {
  test(`${bron}: vreemde tekens in een onderwerp of een naam houden niets tegen`, async () => {
    klaarzetten()
    mails = [
      mail(100, 'F1', { onderwerp: 'Factuur\u0000 december', naam: 'a'.repeat(119) + '\u{1F600}' }),
      // Naar de AI gaan de eerste 200 tekens van het onderwerp, in de databank komen er 300.
      mail(101, 'F2', { onderwerp: 'a'.repeat(199) + '\u{1F600}' + 'b'.repeat(98) + '\u{1F600}' }),
      mail(102, 'F3'),
    ]
    await ronde()
    assert.deepEqual(facturen(), ['F1', 'F2', 'F3'])
    assert.equal(rijen('aankoop_facturen').find((f) => f.factuurnummer === 'F1')?.onderwerp, 'Factuur december')
  })

  test(`${bron}: een mail die de databank blijft weigeren, houdt de volgende niet voor altijd tegen`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1'), mail(101, 'F2')]
    weigerFactuur(WAARDE, (r) => r.onderwerp === 'Factuur F1')
    await rondes(5)
    assert.deepEqual(facturen(), [], 'na vijf pogingen nog niets overgeslagen')
    assert.equal(aantalKeer('F1'), 3, 'na drie pogingen geen betalende AI-lezing meer')
    await ronde()
    assert.deepEqual(facturen(), ['F2'])
    // De mail staat bij Overgeslagen, zodat iemand ze zelf kan openen.
    assert.deepEqual(rijen('aankoop_overgeslagen').map((r) => r.onderwerp), ['Factuur F1'])
    assert.match(rijen('aankoop_overgeslagen')[0].reden, /^Mail na vijf pogingen niet gelezen/)
    await rondes(2)
    assert.equal(aantalKeer('F1'), 3)
    assert.equal(aantalKeer('F2'), 1)
  })

  test(`${bron}: ligt het aan wat de AI las, dan staat de factuur er na drie pogingen om zelf na te kijken`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1'), mail(101, 'F2')]
    weigerFactuur(WAARDE, (r) => r.factuurnummer === 'F1')
    await rondes(4)
    const f = rijen('aankoop_facturen').find((r) => r.onderwerp === 'Factuur F1')
    assert.deepEqual([f?.status, f?.twijfel, f?.factuurnummer], ['te_verwerken', true, null])
    assert.ok(rijen('aankoop_facturen').some((r) => r.factuurnummer === 'F2'))
  })

  test(`${bron}: een mail die niet te lezen is, staat meteen bij Overgeslagen en houdt de volgende niet tegen`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1', { kapot: true }), mail(101, 'F2')]
    await ronde()
    assert.deepEqual(facturen(), ['F2'])
    assert.deepEqual(rijen('aankoop_overgeslagen').map((r) => [r.onderwerp, r.reden]), [['Factuur F1', 'Mail kon niet gelezen worden. Open ze zelf.']])
    await ronde()
    assert.equal(rijen('aankoop_overgeslagen').length, 1)
    assert.deepEqual(gelezen, ['F2'])
  })

  test(`${bron}: een pdf die te lang is voor de AI, staat er om zelf na te kijken en houdt de volgende niet tegen`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1'), mail(101, 'F2')]
    aiWeigert('F1', 'prompt is too long: 1201334 tokens > 1000000 maximum')
    await rondes(2)
    const f = rijen('aankoop_facturen').find((r) => r.onderwerp === 'Factuur F1')
    assert.deepEqual([f?.status, f?.twijfel, f?.factuurnummer], ['te_verwerken', true, null])
    assert.ok(rijen('aankoop_facturen').some((r) => r.factuurnummer === 'F2'))
    assert.deepEqual(gelezen, ['F1', 'F2'], 'elke pdf gaat één keer naar de AI')
  })

  test(`${bron}: heeft de AI geen tegoed meer, dan wordt er nooit iets overgeslagen`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1')]
    const gewoon = db.buiten
    aiWeigert('F1', 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.')
    await rondes(8)
    assert.deepEqual([rijen('aankoop_facturen'), rijen('aankoop_overgeslagen')], [[], []])
    db.buiten = gewoon
    await ronde()
    assert.deepEqual(facturen(), ['F1'])
  })

  test(`${bron}: een storing of een timeout telt nooit als poging, hoe lang ze ook duurt`, async () => {
    const storingen: Weiger[] = ['weg', { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }, { code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.', status: 504 }]
    for (const storing of storingen) {
      const uniek = db.uniek
      db.tabellen = {}
      db.uniek = uniek
      gelezen.length = 0
      klaarzetten()
      mails = [mail(100, 'F1'), mail(101, 'F2')]
      weigerFactuur(storing, () => true)
      await rondes(8)
      assert.equal(voortgang()?.pogingen, 0, JSON.stringify(storing))
      assert.deepEqual(rijen('aankoop_overgeslagen'), [])
      db.weiger = null
      await ronde()
      assert.deepEqual(facturen(), ['F1', 'F2'])
    }
  })
}

test('een mailbox: ook de andere mappen worden daarna weer gelezen', async () => {
  BRONNEN['een mailbox']()
  mails = [mail(100, 'F1'), mail(200, 'F3', { map: 'INBOX.Junk' })]
  weigerFactuur(WAARDE, (r) => r.onderwerp === 'Factuur F1')
  await rondes(5)
  assert.deepEqual(facturen(), [])
  await ronde()
  assert.deepEqual(facturen(), ['F3'])
})

test('een mailbox: een mail met een datum die niet kan, wordt gewoon gelezen en telt als nu ontvangen', async () => {
  BRONNEN['een mailbox']()
  mails = [mail(100, 'F1', { datum: new Date('+020266-12-25T00:00:00Z') }), mail(101, 'F2', { datum: new Date('2026-12-20T09:30:00Z') })]
  await ronde()
  assert.deepEqual(facturen(), ['F1', 'F2'])
  assert.deepEqual(gelezen, ['F1', 'F2'])
  const op = (nr: string) => rijen('aankoop_facturen').find((f) => f.factuurnummer === nr)!.ontvangen_op
  assert.ok(Math.abs(Date.parse(op('F1')) - Date.now()) < 60_000, op('F1'))
  assert.equal(op('F2'), '2026-12-20T09:30:00.000Z')
})

// ── Kan de app iets even niet lezen of bewaren: nooit een tweede factuur, een pdf die weg is of een mail die spoorloos verdwijnt ──
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
/** Enkel het verzoek dat `vang` tegenhoudt, loopt mis. */
async function metNet(vang: (url: string, methode: string, gewoon: () => Promise<Response>) => Promise<Response> | null) {
  const gewoon = globalThis.fetch
  globalThis.fetch = (async (u: any, i: any = {}) => vang(String(u), i.method ?? 'GET', () => gewoon(u, i)) ?? gewoon(u, i)) as typeof fetch
  try { await ronde() } finally { globalThis.fetch = gewoon }
}

for (const [bron, klaarzetten] of Object.entries(BRONNEN)) {
  test(`${bron}: niet te zien of een factuur er al staat = geen tweede, de mail wacht op de volgende ronde`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1'), mail(101, 'F2')]
    // Dezelfde factuur kwam al binnen als een andere pdf.
    rijen('aankoop_facturen').push({ sha256: 'andere pdf', sleutel: 'leverancier|f1', factuurnummer: 'F1', status: 'verwerkt', entiteit_gelezen_op: '2026-12-20' })
    db.leesfout = (t) => (t === 'aankoop_facturen' ? TIMEOUT : null)
    await rondes(2)
    assert.deepEqual(facturen(), ['F1'])
    db.leesfout = null
    await ronde()
    assert.deepEqual(facturen(), ['F1', 'F2'])
  })

  test(`${bron}: een mail die we overslaan, staat altijd bij Overgeslagen`, async () => {
    klaarzetten()
    mails = [mail(100, 'F1', { kapot: true }), mail(101, 'F2')]
    db.weiger = (t) => (t === 'aankoop_overgeslagen' ? 'weg' : null)
    await ronde()
    assert.deepEqual(facturen(), [])
    db.weiger = null
    await ronde()
    assert.deepEqual([facturen(), rijen('aankoop_overgeslagen').map((r) => r.onderwerp)], [['F2'], ['Factuur F1']])
    // Weigert de databank enkel die ene regel, dan lezen we verder.
    mails = [mail(102, 'F3', { kapot: true }), mail(103, 'F4')]
    db.weiger = (t) => (t === 'aankoop_overgeslagen' ? WAARDE : null)
    await ronde()
    assert.deepEqual(facturen(), ['F2', 'F4'])
  })
}

test('gaat het antwoord verloren nadat de factuur bewaard is, dan blijft haar pdf staan', async () => {
  BRONNEN['een mailbox']()
  mails = [mail(100, 'F1')]
  const weg: string[] = []
  const vang = (url: string, methode: string, gewoon: () => Promise<Response>) => {
    if (methode === 'DELETE' && url.includes('/storage/')) weg.push(url)
    return methode === 'POST' && url.includes('/rest/v1/aankoop_facturen') ? gewoon().then(() => { throw new TypeError('fetch failed') }) : null
  }
  await metNet(vang)
  await ronde()
  assert.deepEqual([facturen(), weg], [['F1'], []])
})

test('een mailbox: zijn de bladwijzers niet te lezen, dan begint geen enkele map opnieuw', async () => {
  BRONNEN['een mailbox']()
  mails = [mail(100, 'F1'), mail(200, 'F3', { map: 'INBOX.Junk' })]
  const junk = { mailbox: `${BUS}#INBOX.Junk`, uidvalidity: 7, laatste_uid: 200 }
  rijen('aankoop_factuur_scan').push({ mailbox: BUS, uidvalidity: 7, laatste_uid: 100 }, { ...junk })
  await metNet((url, methode) => (methode === 'GET' && url.includes('mailbox=like.') ? Promise.resolve(new Response(JSON.stringify(TIMEOUT), { status: 500 })) : null))
  assert.deepEqual([gelezen, facturen()], [[], []])
  assert.deepEqual(rijen('aankoop_factuur_scan')[1], junk)
})

test('een mailbox: niet te lezen of het aanmelden geweigerd werd = deze ronde niet aanmelden', async () => {
  BRONNEN['een mailbox']()
  process.env.VERCEL_DEPLOYMENT_ID = 'v1'
  mails = []
  let aangemeld = 0
  const connect = FakeImap.prototype.connect
  FakeImap.prototype.connect = async () => { aangemeld++ }
  try {
    rijen('aankoop_factuur_scan').push({ mailbox: BUS, fout: 'Aanmelden geweigerd', laatst_gelezen_op: new Date().toISOString(), geweigerd_versie: 'v1' })
    await ronde()
    db.leesfout = (t) => (t === 'aankoop_factuur_scan' ? TIMEOUT : null)
    await ronde()
    assert.equal(aangemeld, 0)
    db.leesfout = null
    process.env.VERCEL_DEPLOYMENT_ID = 'v2'
    await ronde()
    assert.equal(aangemeld, 1)
  } finally { FakeImap.prototype.connect = connect; delete process.env.VERCEL_DEPLOYMENT_ID }
})

test('Gmail: niet te lezen welke Gmails gekoppeld zijn = dat zegt de ronde, de andere mailbox leest gewoon door', async () => {
  BRONNEN['een mailbox']()
  rijen('aankoop_gmail').push({ account_email: GMAIL, access_token: 'x', refresh_token: 'x' })
  mails = [mail(100, 'F1')]
  db.leesfout = (t) => (t === 'aankoop_gmail' ? TIMEOUT : null)
  const uit = await ronde()
  assert.deepEqual(uit.map((r) => [r.mailbox, r.nieuw, r.fout]), [[BUS, 1, null], ['Gmail', 0, 'Kon nu niet gelezen worden.']])
})
