// Aankoopfacturen: een hele ronde van de planner met een nagebootste mailbox,
// databank en AI (21 dec 2026). Bewijst dat een ronde op tijd stopt, dat de
// bladwijzer en de voortgang binnen een mail na elke stap bewaard staan, dat een
// zware pdf de mailbox nooit eeuwig tegenhoudt, dat bezig_tot vrijkomt, dat
// legal@ gevoelig blijft en dat er nooit iets naar de mailbox geschreven wordt.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import Module from 'module'

// ── Versnelde tijd ───────────────────────────────────────────────────────────
// Een ronde van 50 s duurt hier 2,5 s: klok, timers en AbortSignal.timeout lopen
// twintig keer sneller, zodat de echte regels (AI pas met 15 s over, een poging
// telt vanaf 45 s) getest worden zonder minuten te wachten.
const SNEL = 20
const echtNu = Date.now()
const echtStart = performance.now()
const virtueelNu = () => echtNu + (performance.now() - echtStart) * SNEL
const EchteDate = Date
class SnelleDate extends EchteDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(virtueelNu())
    else super(...(a as [string]))
  }
  static now() { return virtueelNu() }
}
globalThis.Date = SnelleDate as unknown as DateConstructor
const echteTimeout = globalThis.setTimeout
globalThis.setTimeout = ((fn: (...x: unknown[]) => void, ms = 0, ...rest: unknown[]) => echteTimeout(fn, Math.max(0, Number(ms) || 0) / SNEL, ...rest)) as typeof setTimeout
AbortSignal.timeout = (ms: number) => {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
  ;(t as unknown as { unref?: () => void }).unref?.()
  return c.signal
}

// ── Nagebootste databank ─────────────────────────────────────────────────────
type Rij = Record<string, unknown>
type Fout = { message: string } | null

const db: { tabellen: Record<string, Rij[]>; zonderKolom: Set<string>; volgId: number } = { tabellen: {}, zonderKolom: new Set(), volgId: 1 }
const tabel = (t: string) => (db.tabellen[t] ??= [])
const UNIEK: Record<string, string[][]> = {
  aankoop_facturen: [['sha256'], ['message_id', 'bijlage_index']],
  aankoop_factuur_scan: [['mailbox']],
  aankoop_overgeslagen: [['mailbox', 'message_id', 'bestandsnaam']],
  aankoop_gmail: [['account_email']],
  app_settings: [['key']],
}

const vergelijk = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)))
const zonderAanhalingen = (v: string) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v)

/** Een `.or()` van PostgREST: `a.is.null,b.lt."x",and(c.eq.y,d.lt."z")`. */
function leesOf(expr: string): (r: Rij) => boolean {
  const delen: string[] = []
  let diepte = 0, huidig = '', inAanh = false
  for (const ch of expr) {
    if (ch === '"') inAanh = !inAanh
    if (!inAanh && ch === '(') diepte++
    if (!inAanh && ch === ')') diepte--
    if (!inAanh && diepte === 0 && ch === ',') { delen.push(huidig); huidig = '' } else huidig += ch
  }
  if (huidig) delen.push(huidig)
  const conds = delen.map((d): ((r: Rij) => boolean) => {
    if (d.startsWith('and(')) {
      const binnen = d.slice(4, -1)
      // and(...) = alle delen
      const stukken: ((r: Rij) => boolean)[] = []
      let dd = 0, h = '', ia = false
      for (const ch of binnen + ',') {
        if (ch === '"') ia = !ia
        if (!ia && ch === '(') dd++
        if (!ia && ch === ')') dd--
        if (!ia && dd === 0 && ch === ',') { if (h) stukken.push(leesOf(h)); h = '' } else h += ch
      }
      return (r) => stukken.every((s) => s(r))
    }
    const [kol, op, ...rest] = d.split('.')
    const waarde = zonderAanhalingen(rest.join('.'))
    if (op === 'is' && waarde === 'null') return (r) => r[kol] === null || r[kol] === undefined
    if (op === 'eq') return (r) => String(r[kol]) === waarde
    if (op === 'lt') return (r) => r[kol] !== null && r[kol] !== undefined && vergelijk(r[kol], waarde) < 0
    if (op === 'gt') return (r) => r[kol] !== null && r[kol] !== undefined && vergelijk(r[kol], waarde) > 0
    if (op === 'ilike') return (r) => new RegExp(`^${waarde.replace(/%/g, '.*')}$`, 'i').test(String(r[kol] ?? ''))
    throw new Error(`or-voorwaarde niet gekend: ${d}`)
  })
  return (r) => conds.some((c) => c(r))
}

class Vraag implements PromiseLike<{ data: unknown; error: Fout; count?: number }> {
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select'
  private filters: ((r: Rij) => boolean)[] = []
  private payload: Rij | Rij[] | null = null
  private opties: { onConflict?: string; ignoreDuplicates?: boolean } = {}
  private terug = false
  private enkel = false
  private max: number | null = null
  private volgorde: { kol: string; op: boolean } | null = null
  constructor(private t: string) {}
  select(_kol?: string, _o?: unknown) { if (this.op === 'select') this.op = 'select'; else this.terug = true; return this }
  insert(p: Rij | Rij[]) { this.op = 'insert'; this.payload = p; return this }
  upsert(p: Rij | Rij[], o: { onConflict?: string; ignoreDuplicates?: boolean } = {}) { this.op = 'upsert'; this.payload = p; this.opties = o; return this }
  update(p: Rij) { this.op = 'update'; this.payload = p; return this }
  delete() { this.op = 'delete'; return this }
  eq(k: string, v: unknown) { this.filters.push((r) => r[k] === v || (r[k] !== undefined && r[k] !== null && String(r[k]) === String(v))); return this }
  neq(k: string, v: unknown) { this.filters.push((r) => r[k] !== v); return this }
  like(k: string, patroon: string) { const re = new RegExp(`^${patroon.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`); this.filters.push((r) => re.test(String(r[k] ?? ''))); return this }
  is(k: string, v: null) { this.filters.push((r) => (v === null ? r[k] === null || r[k] === undefined : r[k] === v)); return this }
  not(k: string, op: string, v: unknown) { if (op !== 'is' || v !== null) throw new Error('not() niet gekend'); this.filters.push((r) => r[k] !== null && r[k] !== undefined); return this }
  in(k: string, lijst: unknown[]) { this.filters.push((r) => lijst.includes(r[k])); return this }
  gte(k: string, v: unknown) { this.filters.push((r) => r[k] !== null && r[k] !== undefined && vergelijk(r[k], v) >= 0); return this }
  lt(k: string, v: unknown) { this.filters.push((r) => r[k] !== null && r[k] !== undefined && vergelijk(r[k], v) < 0); return this }
  or(expr: string) { this.filters.push(leesOf(expr)); return this }
  order(kol: string, o: { ascending?: boolean } = {}) { this.volgorde = { kol, op: o.ascending !== false }; return this }
  limit(n: number) { this.max = n; return this }
  maybeSingle() { this.enkel = true; return this }
  single() { this.enkel = true; return this }

  private past = (r: Rij) => this.filters.every((f) => f(r))
  private kolomFout(p: Rij): Fout {
    for (const k of Object.keys(p)) if (db.zonderKolom.has(k)) return { message: `Could not find the '${k}' column of '${this.t}' in the schema cache` }
    return null
  }
  private botst(r: Rij, sleutels: string[][], behalve?: Rij): boolean {
    return tabel(this.t).some((x) => x !== behalve && sleutels.some((s) => s.every((k) => x[k] !== null && x[k] !== undefined && x[k] === r[k])))
  }
  private uitvoeren(): { data: unknown; error: Fout } {
    const rijen = tabel(this.t)
    let geraakt: Rij[] = []
    if (this.op === 'select' || this.op === 'delete') {
      geraakt = rijen.filter(this.past)
      if (this.op === 'delete') { db.tabellen[this.t] = rijen.filter((r) => !geraakt.includes(r)); return { data: null, error: null } }
    } else if (this.op === 'update') {
      const p = this.payload as Rij
      const f = this.kolomFout(p); if (f) return { data: null, error: f }
      geraakt = rijen.filter(this.past)
      for (const r of geraakt) Object.assign(r, structuredClone(p))
    } else {
      const lijst = Array.isArray(this.payload) ? this.payload : [this.payload as Rij]
      for (const p of lijst) {
        const f = this.kolomFout(p); if (f) return { data: null, error: f }
        if (this.op === 'upsert' && this.opties.onConflict) {
          const sleutel = this.opties.onConflict.split(',')
          const bestaand = rijen.find((x) => sleutel.every((k) => x[k] === p[k]))
          if (bestaand) { if (!this.opties.ignoreDuplicates) { Object.assign(bestaand, structuredClone(p)); geraakt.push(bestaand) } continue }
        }
        const nieuw: Rij = { id: `id-${db.volgId++}`, created_at: new Date().toISOString(), ...structuredClone(p) }
        if (this.botst(nieuw, UNIEK[this.t] ?? [])) return { data: null, error: { message: 'duplicate key value violates unique constraint' } }
        rijen.push(nieuw)
        geraakt.push(nieuw)
      }
    }
    let uit = geraakt.map((r) => structuredClone(r))
    if (this.volgorde) { const { kol, op } = this.volgorde; uit.sort((a, b) => (op ? 1 : -1) * vergelijk(a[kol], b[kol])) }
    if (this.max !== null) uit = uit.slice(0, this.max)
    if (this.op !== 'select' && !this.terug) return { data: null, error: null }
    if (this.enkel) return { data: uit[0] ?? null, error: null }
    return { data: uit, error: null }
  }
  then<A = { data: unknown; error: Fout }, B = never>(ok?: ((v: { data: unknown; error: Fout }) => A | PromiseLike<A>) | null, nok?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.uitvoeren()).then(ok, nok)
  }
}

const opslag = new Map<string, Buffer>()
const admin = {
  from: (t: string) => new Vraag(t),
  storage: {
    from: (_b: string) => ({
      upload: async (pad: string, buf: Buffer) => { opslag.set(pad, Buffer.from(buf)); return { data: { path: pad }, error: null } },
      remove: async (paden: string[]) => { for (const p of paden) opslag.delete(p); return { data: null, error: null } },
      list: async () => ({ data: [], error: null }),
      download: async (pad: string) => { const b = opslag.get(pad); return b ? { data: new Blob([new Uint8Array(b)]), error: null } : { data: null, error: { message: 'niet gevonden' } } },
      createSignedUrl: async (pad: string) => ({ data: { signedUrl: `https://opslag.test/${pad}` }, error: null }),
    }),
  },
}

// ── Nagebootste IMAP-server ──────────────────────────────────────────────────
type Bericht = { uid: number; raw: Buffer; onderwerp: string; van: string; aan: string; pdfNamen: string[]; datum: Date; hangt?: boolean }
type Map_ = { pad: string; specialUse?: string; uidValidity: number; berichten: Bericht[] }
const server: { mailboxen: Record<string, Map_[]>; schrijf: string[]; geopend: { mailbox: string; pad: string; uid: number }[]; locks: { pad: string; readOnly: boolean }[]; open: Set<FakeImap> } = {
  mailboxen: {}, schrijf: [], geopend: [], locks: [], open: new Set(),
}

class FakeImap {
  usable = false
  mailbox: false | { path: string; uidValidity: bigint } = false
  private gebruiker: string
  private dicht: (() => void)[] = []
  constructor(o: { auth: { user: string } }) { this.gebruiker = o.auth.user }
  on() { return this }
  async connect() { this.usable = true; server.open.add(this) }
  async list() { return (server.mailboxen[this.gebruiker] ?? []).map((m) => ({ path: m.pad, specialUse: m.specialUse, flags: new Set<string>() })) }
  private map() { const m = (server.mailboxen[this.gebruiker] ?? []).find((x) => this.mailbox && x.pad === this.mailbox.path); if (!m) throw new Error('geen map open'); return m }
  async getMailboxLock(pad: string, o: { readOnly?: boolean } = {}) {
    server.locks.push({ pad, readOnly: !!o.readOnly })
    const m = (server.mailboxen[this.gebruiker] ?? []).find((x) => x.pad === pad)
    if (!m) throw new Error(`Map ${pad} bestaat niet`)
    this.mailbox = { path: pad, uidValidity: BigInt(m.uidValidity) }
    return { release: () => { this.mailbox = false } }
  }
  async search(q: { uid?: string; since?: Date }) {
    const m = this.map()
    if (q.uid) { const van = Number(q.uid.split(':')[0]); const alle = m.berichten.map((b) => b.uid).filter((u) => u >= van); return alle.length ? alle : [Math.max(0, ...m.berichten.map((b) => b.uid))].filter(Boolean) }
    return m.berichten.filter((b) => !q.since || b.datum >= q.since).map((b) => b.uid)
  }
  async *fetch(uids: number[], q: { source?: boolean; markSeen?: boolean }) {
    if (q.source || q.markSeen) server.schrijf.push('fetch met source of markSeen in de lijst')
    for (const b of this.map().berichten.filter((x) => uids.includes(x.uid))) {
      yield {
        uid: b.uid, size: b.raw.length, headers: Buffer.from(`Delivered-To: ${b.aan}\r\n`),
        envelope: { messageId: `<m${b.uid}@test>`, subject: b.onderwerp, date: b.datum, from: [{ address: b.van, name: 'Leverancier' }], to: [{ address: b.aan }], cc: [] },
        bodyStructure: { type: 'multipart/mixed', childNodes: [{ type: 'text/plain' }, ...b.pdfNamen.map((n) => ({ type: 'application/pdf', disposition: 'attachment', dispositionParameters: { filename: n } }))] },
      }
    }
  }
  async fetchOne(uid: string, q: { source?: boolean; markSeen?: boolean }) {
    if (q.markSeen) server.schrijf.push('fetchOne met markSeen')
    const b = this.map().berichten.find((x) => x.uid === Number(uid))
    if (!b) return false
    server.geopend.push({ mailbox: this.gebruiker, pad: this.map().pad, uid: b.uid })
    if (b.hangt) await new Promise<void>((_, nok) => { this.dicht.push(() => nok(new Error('Connection not available'))) })
    return { uid: b.uid, source: b.raw }
  }
  // Zoals een echte server: LOGOUT wacht achter een opdracht die nog loopt.
  async logout() {
    if (this.dicht.length) await new Promise<void>((ok) => { this.dicht.push(ok) })
    this.close()
  }
  close() { this.usable = false; server.open.delete(this); for (const d of this.dicht.splice(0)) d() }
}
// Elke schrijfopdracht naar de mailbox wordt opgemerkt (de app mag er nooit één doen).
for (const naam of ['messageFlagsAdd', 'messageFlagsSet', 'messageFlagsRemove', 'messageMove', 'messageCopy', 'messageDelete', 'append', 'mailboxCreate', 'mailboxDelete', 'mailboxRename', 'mailboxSubscribe', 'mailboxOpen', 'setFlagColor']) {
  ;(FakeImap.prototype as unknown as Record<string, unknown>)[naam] = function () { server.schrijf.push(naam); return Promise.resolve(true) }
}

// ── Nagebootste AI ───────────────────────────────────────────────────────────
// De pdf zegt zelf hoe de AI reageert: "AI:factuur:<ms>", "AI:geen:<ms>", "AI:twijfel:<ms>" of "AI:hangt".
const aiVragen: string[] = []
const echteFetch = globalThis.fetch
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (!String(url).includes('api.anthropic.com')) return echteFetch(url, init)
  const body = JSON.parse(String(init?.body)) as { messages: { content: { source?: { data: string } }[] }[] }
  const pdf = Buffer.from(body.messages[0].content[0].source?.data ?? '', 'base64').toString('latin1')
  const gedrag = /AI:(\w+)(?::(\d+))?/.exec(pdf)
  const soort = gedrag?.[1] ?? 'factuur'
  const ms = soort === 'hangt' ? 10 * 60_000 : Number(gedrag?.[2] ?? 5)
  aiVragen.push(soort)
  await new Promise<void>((ok, nok) => {
    const w = setTimeout(ok, ms)
    init?.signal?.addEventListener('abort', () => { clearTimeout(w); nok(init.signal?.reason ?? new Error('aborted')) }, { once: true })
  })
  const nr = /NR:(\S+)/.exec(pdf)?.[1] ?? 'x'
  const json = soort === 'geen' ? { is_factuur: false, zekerheid: 0.95 }
    : soort === 'twijfel' ? { is_factuur: true, zekerheid: 0.45 }
      : { is_factuur: true, zekerheid: 0.95, leverancier: `Leverancier ${nr}`, factuurnummer: nr, factuurdatum: '2026-12-20', bedrag_incl: 121, bedrag_excl: 100, munt: 'EUR', klant_btw: 'BE1044.961.303', klant_naam: 'NextGen Agency BV' }
  return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(json) }] }) } as unknown as Response
}) as typeof fetch

// ── Modules: server-only, imapflow, mail en Gmail nagebootst ──
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oudLaden = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'imapflow') return { ImapFlow: FakeImap }
  if (req === '@/lib/email') return { sendEmail: async () => { throw new Error('nooit mailen in deze test') } }
  if (req === './gmail') return { gmailKop: async () => { throw new Error('geen Gmail') }, gmailRuw: async () => { throw new Error('geen Gmail') }, gmailToken: async () => { throw new Error('geen Gmail') }, gmailZoek: async () => [] }
  return oudLaden.call(this, req, parent, isMain)
}
process.env.ANTHROPIC_API_KEY = 'test-sleutel'
process.env.IMAP_HOST = 'imap.test'
process.env.IMAP_USER = 'info@nextgenmedia.be'
process.env.IMAP_PASSWORD = 'geheim-1'
process.env.IMAP_LEGAL_USER = 'legal@nextgenmedia.be'
process.env.IMAP_LEGAL_PASSWORD = 'geheim-2'
for (const k of ['IMAP_USER_2', 'IMAP_USER_3', 'IMAP_USER_4', 'IMAP_USER_5', 'IMAP_FACTUREN_USER']) delete process.env[k]

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { haalFacturenOp } = require('../lib/aankoopfacturen/server') as typeof import('../lib/aankoopfacturen/server')

// ── Mails maken ──
let volgUid = 100
function pdfMet(tekst: string): Buffer {
  return Buffer.from(`%PDF-1.4\n% ${tekst}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`, 'latin1')
}
function mail(o: { van?: string; aan?: string; onderwerp: string; pdfs: { naam: string; tekst: string }[]; hangt?: boolean; datum?: Date }): Bericht {
  const grens = 'GRENS123'
  const datum = o.datum ?? new Date(Date.now() - 2 * 86_400_000)
  const delen = [
    `--${grens}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nIn bijlage de factuur.\r\n`,
    ...o.pdfs.map((p) => `--${grens}\r\nContent-Type: application/pdf; name="${p.naam}"\r\nContent-Disposition: attachment; filename="${p.naam}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdfMet(p.tekst).toString('base64')}\r\n`),
  ]
  const raw = Buffer.from([
    `From: Leverancier <${o.van ?? 'facturen@leverancier.test'}>`, `To: ${o.aan ?? 'info@nextgenmedia.be'}`, `Subject: ${o.onderwerp}`, `Date: ${datum.toUTCString()}`,
    `Message-ID: <m${volgUid}@test>`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${grens}"`, '', ...delen, `--${grens}--`, '',
  ].join('\r\n'))
  return { uid: volgUid++, raw, onderwerp: o.onderwerp, van: o.van ?? 'facturen@leverancier.test', aan: o.aan ?? 'info@nextgenmedia.be', pdfNamen: o.pdfs.map((p) => p.naam), datum, hangt: o.hangt }
}
function opnieuw() {
  db.tabellen = {}
  db.zonderKolom = new Set()
  opslag.clear()
  server.mailboxen = {}
  server.schrijf = []
  server.geopend = []
  server.locks = []
  aiVragen.length = 0
}
const scan = (mailbox: string) => tabel('aankoop_factuur_scan').find((r) => r.mailbox === mailbox) ?? null
const facturen = () => tabel('aankoop_facturen')
const stilLog = async <T>(f: () => Promise<T>): Promise<T> => {
  const [log, warn] = [console.log, console.warn]
  console.log = () => null
  console.warn = () => null
  try { return await f() } finally { console.log = log; console.warn = warn }
}
const ronde = (budget: number) => stilLog(() => haalFacturenOp(admin, budget))
const altijdVeilig = () => {
  assert.deepEqual(server.schrijf, [], 'nooit iets naar de mailbox geschreven')
  assert.ok(server.locks.every((l) => l.readOnly), 'elke map enkel om te lezen geopend (EXAMINE)')
  assert.equal(server.open.size, 0, 'elke verbinding is dicht na de ronde')
  for (const r of tabel('aankoop_factuur_scan')) if (!String(r.mailbox).includes('#')) assert.equal(r.bezig_tot ?? null, null, `bezig_tot vrijgegeven (${r.mailbox})`)
}

async function main() {
  // ── 1. Een gewone ronde: alles gelezen, bladwijzers bewaard, niets blijft bezig ──
  {
    opnieuw()
    const a = mail({ onderwerp: 'Factuur december', pdfs: [{ naam: 'factuur-1.pdf', tekst: 'AI:factuur:5 NR:F-1' }] })
    const b = mail({ onderwerp: 'Nieuwsbrief', pdfs: [{ naam: 'brochure.pdf', tekst: 'AI:geen:5 NR:B-1' }] })
    const c = mail({ onderwerp: 'Uw factuur', pdfs: [{ naam: 'inv-a.pdf', tekst: 'AI:factuur:5 NR:F-2' }, { naam: 'inv-b.pdf', tekst: 'AI:factuur:5 NR:F-3' }] })
    server.mailboxen['info@nextgenmedia.be'] = [
      { pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [a, b] },
      { pad: 'INBOX.Junk', specialUse: '\\Junk', uidValidity: 9, berichten: [c] },
      { pad: 'INBOX.Sent', specialUse: '\\Sent', uidValidity: 3, berichten: [mail({ onderwerp: 'Factuur aan klant', pdfs: [{ naam: 'f.pdf', tekst: 'AI:factuur:5 NR:X' }] })] },
    ]
    server.mailboxen['legal@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 4, berichten: [] }]
    const t0 = Date.now()
    const uit = await ronde(20_000)
    assert.ok(Date.now() - t0 < 5_000, 'een rustige ronde is snel klaar')
    const info = uit.find((r) => r.mailbox === 'info@nextgenmedia.be')!
    assert.equal(info.klaar, true)
    assert.equal(info.fout, null)
    assert.equal(info.gelezen, 3, 'Inbox (2) en Spam (1), nooit Verzonden')
    assert.equal(info.nieuw, 3)
    assert.deepEqual(facturen().map((f) => f.factuurnummer).sort(), ['F-1', 'F-2', 'F-3'])
    assert.equal(scan('info@nextgenmedia.be')?.laatste_uid, b.uid, 'bladwijzer van de Inbox')
    assert.equal(scan('info@nextgenmedia.be#INBOX.Junk')?.laatste_uid, c.uid, 'bladwijzer van Spam')
    assert.equal(tabel('aankoop_overgeslagen').length, 1, 'de brochure staat bij Overgeslagen')
    altijdVeilig()

    // Een tweede ronde leest niets opnieuw.
    const vragen = aiVragen.length
    const tweede = await ronde(20_000)
    assert.equal(aiVragen.length, vragen, 'geen enkele pdf opnieuw naar de AI')
    assert.equal(tweede.find((r) => r.mailbox === 'info@nextgenmedia.be')!.nieuw, 0)
    altijdVeilig()
  }

  // ── 2. Trage AI: de ronde stopt op tijd, de rest volgt de volgende ronde, niets gemist ──
  {
    opnieuw()
    const mails = Array.from({ length: 6 }, (_, i) => mail({ onderwerp: `Factuur ${i}`, pdfs: [{ naam: `f${i}.pdf`, tekst: `AI:factuur:4000 NR:T-${i}` }] }))
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: mails }]
    // Nieuwe mails tot 15 s, een AI-lezing begint tot 23 s, alles af op 40 s.
    const budget = 40_000
    const duren: number[] = []
    let rondes = 0
    while (facturen().length < 6 && rondes < 6) {
      const t0 = Date.now()
      const uit = await ronde(budget)
      duren.push(Date.now() - t0)
      rondes++
      const info = uit.find((r) => r.mailbox === 'info@nextgenmedia.be')!
      assert.equal(info.fout, null, 'tijd op is geen fout')
      altijdVeilig()
      // De bladwijzer volgt exact wat al bewaard is: nooit een mail overgeslagen.
      const laatste = Number(scan('info@nextgenmedia.be')?.laatste_uid ?? 0)
      const bewaard = new Set(facturen().map((f) => f.factuurnummer))
      for (const m of mails) if (m.uid <= laatste) assert.ok(bewaard.has(`T-${m.uid - mails[0].uid}`), `mail ${m.uid} achter de bladwijzer is bewaard`)
    }
    assert.equal(facturen().length, 6, 'alle zes facturen bewaard')
    assert.ok(rondes >= 2, 'over meerdere rondes verdeeld')
    for (const d of duren) assert.ok(d < budget + 3_000, `elke ronde binnen het budget (${d} ms)`)
    assert.equal(aiVragen.length, 6, 'elke pdf precies één keer gelezen')
  }

  // ── 3. Een mail met drie pdf's: binnen de mail wordt verder gegaan, niet opnieuw begonnen ──
  {
    opnieuw()
    const groot = mail({ onderwerp: 'Facturen november', pdfs: [0, 1, 2].map((i) => ({ naam: `deel-${i}.pdf`, tekst: `AI:factuur:3000 NR:D-${i}` })) })
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [groot] }]
    // Ronde 1: 10 s; de AI begint enkel met 15 s over, dus de eerste pdf al niet: niets verloren, niets geteld.
    await ronde(10_000)
    assert.equal(facturen().length, 0)
    assert.equal(scan('info@nextgenmedia.be')?.laatste_uid ?? null, null, 'bladwijzer niet voorbij de mail')
    const h0 = scan('info@nextgenmedia.be')?.halverwege as { pogingen: number } | null
    assert.equal(h0?.pogingen ?? 0, 0, 'een late start telt niet als poging')
    altijdVeilig()
    // Ronde met tijd: alle drie.
    await ronde(30_000)
    assert.deepEqual(facturen().map((f) => f.factuurnummer).sort(), ['D-0', 'D-1', 'D-2'])
    assert.equal(scan('info@nextgenmedia.be')?.laatste_uid, groot.uid)
    assert.equal(scan('info@nextgenmedia.be')?.halverwege ?? null, null, 'voortgang gewist na de mail')
    assert.equal(aiVragen.length, 3)
    altijdVeilig()
  }

  // ── 4. Voortgang binnen een mail na een afgebroken ronde ──
  {
    opnieuw()
    const groot = mail({ onderwerp: 'Facturen', pdfs: [0, 1, 2].map((i) => ({ naam: `p-${i}.pdf`, tekst: `AI:factuur:${i === 0 ? 4000 : 9000} NR:P-${i}` })) })
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [groot] }]
    // 24 s: pdf 0 (4 s) lukt, pdf 1 begint met ±19 s over en is klaar op ±13 s, pdf 2 heeft dan te weinig tijd.
    await ronde(24_000)
    const na1 = facturen().map((f) => f.factuurnummer).sort()
    assert.ok(na1.length >= 1 && na1.length < 3, `deels gelezen (${na1.join(', ')})`)
    const h = scan('info@nextgenmedia.be')?.halverwege as { klaar: number } | null
    assert.equal(h?.klaar, na1.length, 'de voortgang staat op de eerste pdf die nog niet af is')
    const vragenNa1 = aiVragen.length
    await ronde(30_000)
    assert.deepEqual(facturen().map((f) => f.factuurnummer).sort(), ['P-0', 'P-1', 'P-2'])
    assert.equal(aiVragen.length - vragenNa1, 3 - na1.length, 'enkel de rest gelezen, de eerste pdf niet opnieuw')
    altijdVeilig()
  }

  // ── 5. Een mail die blijft hangen (IMAP): de ronde stopt toch op tijd en de verbinding gaat dicht ──
  {
    opnieuw()
    const hangt = mail({ onderwerp: 'Factuur', pdfs: [{ naam: 'h.pdf', tekst: 'AI:factuur:5 NR:H-1' }], hangt: true })
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [hangt] }]
    const t0 = Date.now()
    const uit = await ronde(10_000)
    const d = Date.now() - t0
    assert.ok(d < 13_000, `afgebroken op het einde van de ronde (${d} ms)`)
    const info = uit.find((r) => r.mailbox === 'info@nextgenmedia.be')!
    assert.equal(info.klaar, false)
    assert.equal(info.tijdOp, true)
    altijdVeilig()
  }

  // ── 6. Een pdf waarop de AI telkens vastloopt: na drie rondes zonder AI, de mailbox gaat verder ──
  {
    opnieuw()
    const zwaar = mail({ onderwerp: 'Factuur 2026-77', pdfs: [{ naam: 'factuur-77.pdf', tekst: 'AI:hangt NR:Z-1' }] })
    const daarna = mail({ onderwerp: 'Factuur', pdfs: [{ naam: 'gewoon.pdf', tekst: 'AI:factuur:5 NR:G-1' }] })
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [zwaar, daarna] }]
    // Elke ronde (50 s) begint de pdf met genoeg tijd over en loopt hij vast: telt als poging.
    let rondes = 0
    while (!facturen().some((f) => f.factuurnummer === 'G-1') && rondes < 6) {
      await ronde(50_000)
      rondes++
      altijdVeilig()
    }
    assert.equal(rondes, 4, 'drie getelde pogingen, de vierde zonder AI')
    const z = facturen().find((f) => f.bestandsnaam === 'factuur-77.pdf')
    assert.ok(z, 'de zware pdf is toch bewaard (lijkt een factuur)')
    assert.equal(z!.twijfel, true, 'om na te kijken')
    assert.equal(z!.status, 'te_verwerken')
    assert.ok(facturen().some((f) => f.factuurnummer === 'G-1'), 'de mail erna is gelezen')
    assert.equal(scan('info@nextgenmedia.be')?.laatste_uid, daarna.uid)
  }

  // ── 7. legal@ blijft gevoelig: een twijfelgeval of een mail die niet op een factuur lijkt, wordt nooit bewaard ──
  {
    opnieuw()
    const contract = mail({ aan: 'legal@nextgenmedia.be', onderwerp: 'Ontwerp overeenkomst', pdfs: [{ naam: 'overeenkomst.pdf', tekst: 'AI:geen:5 NR:L-0' }] })
    const twijfel = mail({ aan: 'legal@nextgenmedia.be', onderwerp: 'Ereloonstaat', pdfs: [{ naam: 'ereloon.pdf', tekst: 'AI:twijfel:5 NR:L-1' }] })
    const zeker = mail({ aan: 'legal@nextgenmedia.be', onderwerp: 'Factuur advocaat', pdfs: [{ naam: 'factuur.pdf', tekst: 'AI:factuur:5 NR:L-2' }] })
    server.mailboxen['legal@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 4, berichten: [contract, twijfel, zeker] }]
    await ronde(20_000)
    assert.ok(!server.geopend.some((g) => g.uid === contract.uid), 'een mail die niet op een factuur lijkt, wordt nooit geopend')
    assert.deepEqual(facturen().map((f) => f.factuurnummer), ['L-2'], 'enkel de zekere factuur')
    assert.equal(tabel('aankoop_overgeslagen').length, 0, 'van legal@ nooit iets bij Overgeslagen')
    altijdVeilig()
  }

  // ── 8. Vóór de migratie (geen kolom halverwege): de bladwijzer wordt toch bewaard ──
  {
    opnieuw()
    db.zonderKolom.add('halverwege')
    const a = mail({ onderwerp: 'Factuur', pdfs: [{ naam: 'a.pdf', tekst: 'AI:factuur:5 NR:M-1' }] })
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: [a] }]
    const uit = await ronde(20_000)
    assert.equal(uit.find((r) => r.mailbox === 'info@nextgenmedia.be')!.fout, null)
    assert.equal(scan('info@nextgenmedia.be')?.laatste_uid, a.uid)
    assert.equal(facturen().length, 1)
    altijdVeilig()
  }

  // ── 9. Twee rondes tegelijk: één leest, de andere slaat over; daarna is niemand bezig ──
  {
    opnieuw()
    const mails = Array.from({ length: 3 }, (_, i) => mail({ onderwerp: `Factuur ${i}`, pdfs: [{ naam: `c${i}.pdf`, tekst: `AI:factuur:300 NR:C-${i}` }] }))
    server.mailboxen['info@nextgenmedia.be'] = [{ pad: 'INBOX', specialUse: '\\Inbox', uidValidity: 7, berichten: mails }]
    const [een, twee] = await Promise.all([ronde(20_000), ronde(20_000)])
    const r1 = een.find((r) => r.mailbox === 'info@nextgenmedia.be')!
    const r2 = twee.find((r) => r.mailbox === 'info@nextgenmedia.be')!
    assert.equal([r1, r2].filter((r) => r.overgeslagen).length, 1, 'één ronde per mailbox tegelijk')
    assert.equal(facturen().length, 3)
    assert.equal(aiVragen.length, 3, 'nooit dubbel gelezen')
    altijdVeilig()
  }

  console.log('aankoopfacturen-ronde-scan: alle tests geslaagd')
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
