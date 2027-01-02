// De factuur per mail en de kopie naar Clearfacts als er iets misloopt: een nieuwe
// poging moet kunnen, maar nooit stil een tweede mail en nooit de verkeerde factuur
// (25 dec 2026). Databank, opslag en mail zijn nagebootst; er vertrekt niets.
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

type Rij = Record<string, unknown>
type Mail = { subject: string; text: string; idempotencyKey?: string; attachments?: { filename: string; path?: string; content?: string }[] }
const db: Record<string, Rij[]> = {}
const opslag = new Map<string, { soort: string; inhoud: string }>()
const mails: Mail[] = []
let antwoord: { ok: boolean; id?: string; error?: string; onzeker?: boolean } = { ok: true, id: 'm1' }
const UNIEK: Record<string, string> = { factuur_clearfacts: 'nummer', factuur_links: 'verzend_sleutel', email_messages: 'verzend_sleutel' }
const MIMES = ['application/pdf', 'text/plain', 'text/csv'] // zoals de bucket documenten

function vraag(t: string) {
  const rijen = (db[t] ??= [])
  const f: ((r: Rij) => boolean)[] = []
  let doe: () => { data: unknown; error: { code?: string; message: string } | null } = () => ({ data: rijen.filter((r) => f.every((x) => x(r))), error: null })
  const een = async () => { const u = doe(); return { data: (Array.isArray(u.data) ? u.data[0] : u.data) ?? null, error: u.error } }
  const q = {
    select() { return q }, order() { return q }, limit() { return q },
    eq(k: string, v: unknown) { f.push((r) => r[k] === v); return q },
    neq(k: string, v: unknown) { f.push((r) => r[k] !== v); return q },
    in(k: string, l: unknown[]) { f.push((r) => l.includes(r[k])); return q },
    insert(rij: Rij) {
      const uit = (() => {
        const k = UNIEK[t]
        if (k && rij[k] && rijen.some((r) => r[k] === rij[k])) return { data: null, error: { code: '23505', message: 'duplicate key' } }
        const nieuw = { id: `${t}-${rijen.length + 1}`, created_at: new Date().toISOString(), ...rij }
        rijen.push(nieuw); return { data: [nieuw], error: null }
      })()
      doe = () => uit; return q
    },
    update(p: Rij) { doe = () => { const raak = rijen.filter((r) => f.every((x) => x(r))); for (const r of raak) Object.assign(r, p); return { data: raak, error: null } }; return q },
    maybeSingle: een, single: een,
    then(ok: (x: unknown) => unknown) { return Promise.resolve(doe()).then(ok) },
  }
  return q
}
const admin = {
  from: vraag,
  storage: { from: () => ({
    async upload(pad: string, inhoud: Uint8Array, o: { contentType: string }) {
      if (!MIMES.includes(o.contentType)) return { error: { message: `mime type ${o.contentType} is not supported` } }
      if (opslag.has(pad)) return { error: { message: 'The resource already exists' } }
      opslag.set(pad, { soort: o.contentType, inhoud: Buffer.from(inhoud).toString('utf8') }); return { error: null }
    },
    async download(pad: string) { const b = opslag.get(pad); return b ? { data: new Blob([b.inhoud]), error: null } : { data: null, error: { message: 'weg' } } },
    async createSignedUrl(pad: string) { return { data: opslag.has(pad) ? { signedUrl: `https://opslag.test/${pad}?token=${Math.random()}` } : null } },
  }) },
} as never

const voorbereid = {
  item: { id: 'inv:i1', invoice_id: 'i1', recurring_id: null, maand: null, detail: { klant: { id: 'k1' } } }, gefactureerd: false, nummer: '2027-0099', datum: '2026-12-25',
  standaard: 'nextgenmedia', merk: 'nextgenmedia', fouten: [], waarschuwingen: [],
  doc: {
    merk: 'nextgenmedia', nummer: '2027-0099', datum: '2026-12-25', vervaldatum: '2027-01-24', klant: { naam: 'Klant BV', contact: null, email: ['jan', 'voorbeeld.test'].join('@') },
    totalen: { excl: 100, btw: 21, incl: 121, perBtw: [] }, mededeling: null, qr: null, regels: [], titel: 'Test',
  },
}
let peppol: Rij | null = null
const M = Module as unknown as { _load: (r: string, ...a: unknown[]) => unknown }
const echt = M._load
M._load = function (r: string, ...a: unknown[]) {
  if (r === 'server-only') return {}
  if (r === '@/lib/supabase/server') return { createAdminSupabaseClient: () => admin }
  if (r === '@/lib/email') { const stuur = async (m: Mail) => { mails.push(m); return antwoord }; return { sendEmail: stuur, sendEmailMetAfzenderTerugval: stuur, baseUrl: () => 'https://app.test', EMAIL_FROM: 'Test', resendKeyFor: () => null } }
  if (r === './factuur-server') return { bereidFactuur: async () => voorbereid, isVoorbereid: () => true }
  if (r === './factuur-pdf') return { maakFactuurPdf: async () => new TextEncoder().encode('%PDF test') }
  if (r === './peppol-server') return { laatsteVerzending: async () => peppol, recommandXml: async () => '<Invoice/>' }
  if (r === '@/lib/facturen/peppol-server') return { isGekoppeld: () => false, recommandMeldadressen: async () => null }
  if (r === '@/lib/merk-mail-server') return { laadMerkGegevens: async () => {} }
  if (r === '@vercel/functions') return { waitUntil: (p: Promise<unknown>) => { achtergrond.push(p) } }
  return echt.call(this, r, ...a)
}
const achtergrond: Promise<unknown>[] = []
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { verstuurFactuurMail, leesFactuurLink, tokenHash } = require('../lib/facturen/factuur-mail-server') as typeof import('../lib/facturen/factuur-mail-server')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { naarClearfacts } = require('../lib/facturen/clearfacts-verkoop-server') as typeof import('../lib/facturen/clearfacts-verkoop-server')

const schoon = () => { for (const k of Object.keys(db)) delete db[k]; opslag.clear(); mails.length = 0; achtergrond.length = 0; peppol = null; antwoord = { ok: true, id: 'm1' } }
const stuur = () => verstuurFactuurMail(admin, { id: 'inv:i1', aan: ['jan', 'voorbeeld.test'].join('@'), onderwerp: 'Factuur', tekst: 'Beste', knop: '', sleutel: 'venster-1', magUitreiken: true, door: { id: 'u', email: null } })

test('een mail die zeker niet vertrok, kan je vanuit hetzelfde venster opnieuw versturen', async () => {
  schoon()
  antwoord = { ok: false, error: 'Ongeldig adres' }
  assert.equal((await stuur()).status, 400)
  antwoord = { ok: true, id: 'm2' }
  const u = await stuur()
  await Promise.all(achtergrond)
  assert.equal(u.status, 200)
  assert.deepEqual(db.factuur_links.map((r) => r.status), ['mislukt', 'verstuurd'])
  const sleutels = mails.filter((m) => m.idempotencyKey?.startsWith('factuurmail-')).map((m) => m.idempotencyKey)
  assert.equal(new Set(sleutels).size, 2) // een andere link in de mail met dezelfde sleutel weigert Resend
  assert.equal((await stuur()).body.al_verstuurd, true) // en daarna nooit een derde keer
  assert.equal(db.factuur_links.length, 2)
})
test('zonder duidelijk antwoord van de mailserver vertrekt er niet stil een tweede mail', async () => {
  schoon()
  antwoord = { ok: false, error: 'time-out', onzeker: true }
  const een = await stuur()
  assert.equal(een.status, 409)
  assert.match(String(een.body.error), /niet zeker/)
  antwoord = { ok: true }
  assert.equal((await stuur()).status, 409)
  assert.equal(mails.length, 1)
  assert.equal(db.factuur_links[0].status, 'onzeker')
  // In het E-mail Center staat ze niet als Fout: dan zou je ze gewoon opnieuw versturen.
  assert.deepEqual([db.email_messages[0].status, db.email_messages[0].error], ['onzeker', een.body.error])
  // Kreeg de klant de mail toch, dan werkt zijn link.
  const token = 'a'.repeat(43)
  Object.assign(db.factuur_links[0], { token_hash: tokenHash(token) })
  assert.ok(await leesFactuurLink(admin, token))
  db.factuur_links[0].status = 'mislukt'
  assert.equal(await leesFactuurLink(admin, token), null)
})
test('de xml van Peppol gaat mee met de mail', async () => {
  schoon()
  peppol = { status: 'verstuurd', nummer: '2027-0099', recommand_id: 'r1' }
  const u = await stuur()
  assert.equal(u.body.xml, true)
  assert.deepEqual(mails[0].attachments!.map((b) => b.filename).filter((n) => n.endsWith('.xml')), ['Factuur 2027-0099.xml'])
})

test('zonder Peppol gaat de pdf ook naar Clearfacts; kon die kopie niet klaargezet worden, dan zegt het antwoord dat', async () => {
  schoon()
  const goed = await stuur()
  await Promise.all(achtergrond)
  assert.deepEqual([goed.status, goed.body.clearfacts_mislukt, db.factuur_clearfacts.map((r) => r.status), mails.length], [200, false, ['verstuurd'], 2])
  // De databank weigert de rij: er staat niets klaar, dus ook de planner probeert het niet meer. De mail zelf is wel weg.
  schoon()
  const bank = admin as unknown as { from: (t: string) => unknown }
  bank.from = (t) => (t === 'factuur_clearfacts' ? { ...vraag(t), insert: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) } : vraag(t))
  try {
    const u = await stuur()
    await Promise.all(achtergrond)
    assert.deepEqual([u.status, u.body.ok, u.body.clearfacts_mislukt, db.factuur_links.map((r) => r.status), db.factuur_clearfacts ?? [], mails.length], [200, true, true, ['verstuurd'], [], 1])
  } finally { bank.from = vraag }
  // Is de instelling even niet te lezen, dan gaat er niets naar het standaardadres: doorsturen kan uit staan.
  schoon()
  bank.from = (t) => {
    const q = vraag(t) as unknown as { select: (k: string) => { eq: (k: string, v: string) => unknown } }
    if (t !== 'app_settings') return q
    return { ...q, select: (k: string) => { const s = q.select(k); return { ...s, eq: (kol: string, v: string) => (v === 'facturatie' ? { maybeSingle: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) } : s.eq(kol, v)) } } }
  }
  try {
    const u = await stuur()
    await Promise.all(achtergrond)
    assert.deepEqual([u.status, u.body.clearfacts_mislukt, db.factuur_clearfacts ?? [], mails.length], [200, true, [], 1])
  } finally { bank.from = vraag }
  // Staat ze wel klaar maar vertrok ze niet, dan probeert de planner het opnieuw en toont het venster dat zelf.
  schoon()
  antwoord = { get ok() { return mails.length < 2 }, error: 'druk' }
  const later = await stuur()
  await Promise.all(achtergrond)
  assert.deepEqual([later.status, later.body.clearfacts_mislukt, db.factuur_clearfacts.map((r) => r.status)], [200, false, ['mislukt']])
})

const cf = (d: Partial<Parameters<typeof naarClearfacts>[1]> = {}) => naarClearfacts(admin, { nummer: '2027-0100', itemId: 'inv:a', invoiceId: 'a', kanaal: 'pdf', pdf: new TextEncoder().encode('%PDF a'), door: 'test', ...d })
test('Clearfacts: een nieuwe poging stuurt exact dezelfde mail', async () => {
  schoon()
  antwoord = { ok: false, error: 'druk' }
  assert.equal((await cf()).ok, false)
  antwoord = { ok: true, id: 'x' }
  assert.equal((await cf({ pdf: null, door: 'de app' })).ok, true)
  assert.equal(mails.length, 2)
  assert.deepEqual(mails[1], mails[0])
  assert.equal(Buffer.from(mails[0].attachments![0].content!, 'base64').toString(), '%PDF a')
  assert.equal((await cf()).ok, true) // staat er al: niets meer
  assert.equal(mails.length, 2)
})
test('Clearfacts: hetzelfde nummer op een andere factuur is een fout, geen stille overslag', async () => {
  schoon()
  await cf()
  const u = await cf({ itemId: 'inv:b', invoiceId: 'b' })
  assert.equal(u.ok, false)
  assert.match(u.ok ? '' : u.fout, /al bij een andere factuur/)
  // Een maand die intussen een eigen factuur werd, is wel dezelfde.
  Object.assign(db.factuur_clearfacts[0], { item_id: 'rec:r:2027-01', invoice_id: null })
  assert.equal((await cf({ recurringId: 'r', maand: '2027-01' })).ok, true)
  assert.equal(mails.length, 1)
})
test('Clearfacts: een vastgelopen poging telt mee voor het maximum', async () => {
  schoon()
  await cf()
  Object.assign(db.factuur_clearfacts[0], { status: 'bezig', pogingen: 2, updated_at: new Date(Date.now() - 5 * 60_000).toISOString() })
  await cf()
  assert.equal(db.factuur_clearfacts[0].pogingen, 3)
})
