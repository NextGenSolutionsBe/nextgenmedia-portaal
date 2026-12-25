// Opnieuw op Versturen klikken na een fout, voor elke mail met een document: contract, offerte,
// welkomstmail, contractbibliotheek en auditrapport. Eén mail bij de klant en één juiste regel in het E-mail Center.
// Uitvoeren: npx tsx --test tests/mail-herkansing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'

const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const ID = '33333333-3333-4333-8333-333333333333', SLEUTEL = 'venster-0001'
const WIE = { id: '44444444-4444-4444-8444-444444444444', email: adres('medewerker') }

let t: Record<string, any[]> = {}
let admin: any = null
let gemarkeerd: any[] = []
/** Een vraag aan de databank die mislukt: "tabel soort". */
let storing = ''

// De mailprovider: dezelfde sleutel met dezelfde mail vertrekt één keer, met een andere mail wordt ze geweigerd.
const post = { bezorgd: [] as any[], sleutels: new Map<string, { id: string; mail: string }>(), weiger: '', verliesAntwoord: false }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (_url: string, o: { headers: Record<string, string>; body: string }) => {
  const sleutel = o.headers['Idempotency-Key'] ?? null
  const al = sleutel ? post.sleutels.get(sleutel) : undefined
  if (al) return al.mail === o.body ? json({ id: al.id }) : json({ message: 'Deze sleutel hoort bij een andere mail' }, 409)
  if (post.weiger) { const message = post.weiger; post.weiger = ''; return json({ message }, 422) }
  post.bezorgd.push(JSON.parse(o.body))
  const id = `re-${post.bezorgd.length}`
  if (sleutel) post.sleutels.set(sleutel, { id, mail: o.body })
  if (post.verliesAntwoord) { post.verliesAntwoord = false; throw new TypeError('fetch failed') }
  return json({ id })
}) as unknown as typeof fetch
process.env.RESEND_API_KEY = 'test'

const nep: Record<string, unknown> = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined },
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => admin, requireStaff: async () => WIE, requireAdmin: async () => WIE, isActiveStaff: async () => true,
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: WIE } }) }, from: (x: string) => admin.from(x) }),
  },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKaartZien: async () => true, magKlantKoppelen: async () => true, vastVoor: async () => null, vanVast: () => true },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({}) },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ naam: 'An' }) },
  '@/lib/offertes-server': {
    OfferteFout: class extends Error {}, publiekeLink: () => 'https://app.test/offerte/abc',
    leesOfferte: async () => t.offertes[0], markeerVerstuurd: async (_a: unknown, _o: unknown, m: unknown) => { gemarkeerd.push(m) },
  },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) { return req in nep ? nep[req] : laad.call(this, req, ouder, main) }

/* eslint-disable @typescript-eslint/no-require-imports */
const contract = require('../app/api/admin/contracts/[id]/send-mail/route') as typeof import('../app/api/admin/contracts/[id]/send-mail/route')
const offerte = require('../app/api/admin/offertes/[id]/send-mail/route') as typeof import('../app/api/admin/offertes/[id]/send-mail/route')
const welkom = require('../app/api/admin/clients/[id]/welkomstmail/route') as typeof import('../app/api/admin/clients/[id]/welkomstmail/route')
const bibliotheek = require('../lib/algemene-contracten/server') as typeof import('../lib/algemene-contracten/server')
const rapport = require('../lib/ngs/rapport-link-server') as typeof import('../lib/ngs/rapport-link-server')
/* eslint-enable @typescript-eslint/no-require-imports */

type Uit = { status: number; regel: string | null; fout: string | null }
const viaRoute = (r: { POST: (q: NextRequest, c: { params: Promise<{ id: string }> }) => Promise<Response> }) => async (b: object): Promise<Uit> => {
  const a = await r.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify(b) }), { params: Promise.resolve({ id: ID }) })
  const j = await a.json() as { id?: string; log_id?: string; error?: string }
  return { status: a.status, regel: j.log_id ?? j.id ?? null, fout: j.error ?? null }
}
const viaFunctie = (f: (a: any, id: string, b: any, door: any) => Promise<{ id: string | null }>) => async (b: object): Promise<Uit> => {
  try { return { status: 200, regel: (await f(admin, ID, b, { userId: WIE.id, email: WIE.email, naam: 'An' })).id, fout: null } }
  catch (e) { return { status: (e as { status?: number }).status ?? 500, regel: null, fout: (e as Error).message } }
}
/** `links`: de tabel met de persoonlijke links. De welkomstmail gaat enkel naar het adres van het account. */
const VERZENDERS: { naam: string; stuur: (b: object) => Promise<Uit>; links?: string; vastAdres?: boolean }[] = [
  { naam: 'contract', stuur: viaRoute(contract) },
  { naam: 'offerte', stuur: viaRoute(offerte) },
  { naam: 'welkomstmail', stuur: viaRoute(welkom), links: 'klant_activaties', vastAdres: true },
  { naam: 'contractbibliotheek', stuur: viaFunctie(bibliotheek.verstuurMail), links: 'algemene_contract_links' },
  { naam: 'auditrapport', stuur: viaFunctie(rapport.verstuurRapportMail), links: 'ngs_rapport_links' },
]
const mail = (extra: object = {}) => ({ to_email: adres('klant'), subject: 'Dag', body: 'Beste, hierbij het document.', cta_text: 'Bekijken', cta_link: 'https://app.test/sign/abc', verzend_sleutel: SLEUTEL, ...extra })

beforeEach(() => {
  t = {
    email_messages: [],
    contracts: [{ id: ID, client_id: null, status: 'draft', signer_email: null, pdf_path: null }],
    offertes: [{ id: ID, titel: 'Reel', status: 'concept', client_id: null, merk: 'nextgenmedia' }],
    clients: [{ id: ID, company_name: 'Bakkerij', contact_name: null, email: null, owner_user_id: 'u1' }],
    algemene_contracten: [{ id: ID, titel: 'Huur', bestand_pad: 'a.pdf', huidig_pad: null, gearchiveerd_op: null, tegenpartij_email: null }],
    ngs_deals: [{ id: ID, bedrijf: 'Garage', contactpersoon: null, email: null, client_id: null, rapport_afgerond_op: '2026-11-01T10:00:00Z', rapport_getekend_op: null, verwijderd_op: null }],
  }
  storing = ''; gemarkeerd = []
  post.bezorgd = []; post.sleutels.clear(); post.weiger = ''; post.verliesAntwoord = false
  admin = Object.assign(nepDatabank(t, {
    uniek: { email_messages: (r) => r.verzend_sleutel ?? null },
    fout: (tabel, soort) => (storing === `${tabel} ${soort}` ? 'databank bezet' : null),
  }), {
    auth: { admin: { getUserById: async () => ({ data: { user: { email: adres('klant') } } }) } },
    storage: { from: () => ({ download: async () => ({ data: new Blob(['pdf']), error: null }) }) },
  })
})

for (const v of VERZENDERS) {
  const juist = v.vastAdres ? adres('klant') : adres('juist')

  test(`${v.naam}: geweigerd, verbeterd en opnieuw verstuurd = één regel met het juiste adres en Verstuurd`, async () => {
    post.weiger = 'Ongeldig adres'
    assert.equal((await v.stuur(mail())).status, 400)
    assert.equal(t.email_messages[0].status, 'error')
    const uit = await v.stuur(mail({ to_email: juist, subject: 'Dag opnieuw' }))
    assert.equal(uit.status, 200)
    assert.equal(t.email_messages.length, 1)
    const regel = t.email_messages[0]
    assert.deepEqual([regel.status, regel.to_email, regel.subject, regel.error, regel.provider_id], ['sent', juist, 'Dag opnieuw', null, 're-1'])
    assert.equal(uit.regel, regel.id)
    assert.deepEqual(post.bezorgd.map((m) => m.to[0]), [juist])
    if (v.naam === 'offerte') assert.deepEqual(gemarkeerd.map((m) => [m.aan, m.logId]), [[juist, regel.id]])
  })

  test(`${v.naam}: ging het antwoord van de provider verloren, dan geeft nog eens klikken geen tweede mail`, async () => {
    post.verliesAntwoord = true
    assert.equal((await v.stuur(mail())).status, 400)
    await v.stuur(mail())
    assert.equal(post.bezorgd.length, 1)
    assert.equal(t.email_messages.length, 1)
  })

  test(`${v.naam}: twee herkansingen tegelijk = één mail, de andere krijgt te horen dat ze al vertrekt`, async () => {
    post.weiger = 'Even niet'
    await v.stuur(mail())
    const uit = await Promise.all([v.stuur(mail()), v.stuur(mail())])
    assert.deepEqual(uit.map((x) => x.status).sort(), [200, 409])
    assert.match(uit.find((x) => x.status === 409)!.fout!, /wordt al verstuurd/)
    assert.equal(post.bezorgd.length, 1)
    assert.deepEqual(t.email_messages.map((r) => r.status), ['sent'])
  })

  test(`${v.naam}: loopt dezelfde mail nog, dan vertrekt er niets en komt er geen nieuwe persoonlijke link`, async () => {
    t.email_messages.push({ id: 'm1', verzend_sleutel: SLEUTEL, status: 'bezig' })
    const uit = await v.stuur(mail())
    assert.equal(uit.status, 409)
    assert.match(uit.fout!, /wordt al verstuurd/)
    assert.equal(post.bezorgd.length, 0)
    if (v.links) assert.equal((t[v.links] ?? []).length, 0)
  })

  test(`${v.naam}: is de mislukte regel niet vast te nemen, dan vertrekt er niets en kan je opnieuw proberen`, async () => {
    post.weiger = 'Even niet'
    await v.stuur(mail())
    storing = 'email_messages update'
    const uit = await v.stuur(mail())
    assert.equal(uit.status, 503)
    assert.match(uit.fout!, /niets verstuurd/)
    assert.equal(post.bezorgd.length, 0)
    storing = ''
    assert.equal((await v.stuur(mail())).status, 200)
    assert.deepEqual([post.bezorgd.length, t.email_messages[0].status], [1, 'sent'])
  })

  if (v.naam !== 'contract') test(`${v.naam}: lukt het loggen de eerste keer niet, dan vertrekt de mail zoals vroeger toch`, async () => {
    storing = 'email_messages insert'
    assert.equal((await v.stuur(mail())).status, 200)
    assert.equal(post.bezorgd.length, 1)
  })
}

test('contract: vertrokken, maar de regel bleef op bezig staan. Nog eens klikken noteert ze, met één mail en één regel in de tijdlijn', async () => {
  const { stuur } = VERZENDERS[0]
  storing = 'email_messages update'
  await stuur(mail())
  storing = ''
  assert.deepEqual([post.bezorgd.length, t.email_messages[0].status, t.contract_events.length], [1, 'bezig', 1])
  // Een andere tekst, een ander adres of een kopie erbij is niet dezelfde mail.
  for (const anders of [{ body: 'Andere tekst' }, { to_email: adres('ander') }, { cc: adres('collega') }, { kopie_naar_mij: true }]) assert.equal((await stuur(mail(anders))).status, 409, JSON.stringify(anders))
  assert.equal((await stuur(mail())).status, 200)
  assert.deepEqual([post.bezorgd.length, t.email_messages.length, t.email_messages[0].status, t.contract_events.length], [1, 1, 'sent', 1])
  // Na een dag kent de provider de sleutel niet meer: dan liever niet dan twee keer.
  Object.assign(t.email_messages[0], { status: 'bezig', created_at: new Date(Date.now() - 25 * 3_600_000).toISOString() })
  assert.equal((await stuur(mail())).status, 409)
})

test('contractbibliotheek: dezelfde tekst zonder bijlage is een andere mail', async () => {
  const stuur = VERZENDERS[3].stuur
  post.weiger = 'Bijlage te groot'
  await stuur(mail())
  assert.equal((await stuur(mail({ bijlage: false }))).status, 200)
  assert.equal(post.bezorgd[0].attachments, undefined)
  assert.equal(t.email_messages[0].status, 'sent')
})

for (const [nr, tabel, verstuurd] of [[0, 'contracts', (c: any) => c.status === 'sent' && !!c.sent_at], [3, 'algemene_contracten', (c: any) => !!c.laatst_verstuurd_op && c.tegenpartij_email === adres('klant')]] as const) {
  test(`${VERZENDERS[nr].naam}: vertrokken, maar het contract zegt nog van niet = een melding, en nog eens klikken zet het recht zonder tweede mail`, async () => {
    const { stuur } = VERZENDERS[nr]
    storing = `${tabel} update`
    const uit = await stuur(mail())
    assert.equal(uit.status, 503)
    assert.match(uit.fout!, /vertrokken.*geen tweede mail/)
    assert.deepEqual([post.bezorgd.length, t.email_messages[0].status, verstuurd(t[tabel][0])], [1, 'sent', false])
    t.email_messages[0].created_at = '2026-12-01T10:00:00Z'
    storing = ''
    assert.equal((await stuur(mail())).status, 200)
    assert.deepEqual([post.bezorgd.length, t.email_messages.length, verstuurd(t[tabel][0])], [1, 1, true])
  })
}
