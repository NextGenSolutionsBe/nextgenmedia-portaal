// De offertemail vertrok, maar de databank antwoordde toen even niet. De app vraagt dan om nog eens op Versturen te
// klikken: de offerte komt op verstuurd en de klant krijgt geen tweede mail. Echte route, echte lib/offertes-server.
// Uitvoeren: npx tsx --test tests/offertemail-bezig.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'

const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const ID = '33333333-3333-4333-8333-333333333333', SLEUTEL = 'venster-0001', KAART = 'kaart-1'
const WIE = { id: '44444444-4444-4444-8444-444444444444', email: adres('medewerker') }

let t: Record<string, any[]> = {}
let admin: any = null
/** De databank antwoordt niet op schrijfacties. */
let stil = false

// De mailprovider: dezelfde sleutel met dezelfde mail vertrekt één keer, en terwijl ze nog loopt weigert hij ze.
// `vooraf` loopt voor hij antwoordt, `tijdens` als de mail net vertrokken is.
type Haak = null | (() => void | Promise<void>)
const post = { bezorgd: 0, sleutels: new Map<string, { id: string; mail: string; loopt: boolean }>(), vooraf: null as Haak, tijdens: null as Haak, weiger: '' }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (_url: string, o: { headers: Record<string, string>; body: string }) => {
  await post.vooraf?.()
  if (post.weiger) { const message = post.weiger; post.weiger = ''; return json({ message }, 422) }
  const sleutel = o.headers['Idempotency-Key']
  const al = post.sleutels.get(sleutel)
  if (al && al.mail !== o.body) return json({ message: 'Same idempotency key used with a different request payload.' }, 409)
  if (al) return al.loopt ? json({ message: 'Same idempotency key used while original request is still in progress.' }, 409) : json({ id: al.id })
  const deze = { id: `re-${++post.bezorgd}`, mail: o.body, loopt: true }
  post.sleutels.set(sleutel, deze)
  const tijdens = post.tijdens; post.tijdens = null
  await tijdens?.()
  deze.loopt = false
  return json({ id: deze.id })
}) as unknown as typeof fetch
process.env.RESEND_API_KEY = 'test'

const nep: Record<string, unknown> = {
  'server-only': {},
  'next/cache': { revalidatePath: () => undefined },
  '@/lib/supabase/server': { createAdminSupabaseClient: () => admin, requireStaff: async () => WIE, requireAdmin: async () => WIE, isActiveStaff: async () => true, createClient: async () => ({}) },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true, magKaartZien: async () => true, magKlantKoppelen: async () => true, magKlantZien: async () => true, vastVoor: async () => null, vanVast: () => true },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({}), magIk: async () => WIE },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
  '@/lib/admin-identiteit': { leesAdminIdentiteit: async () => ({ naam: 'An' }) },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) {
  if (req in nep) return nep[req]
  const m = laad.call(this, req, ouder, main) as Record<string, unknown>
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const route = require('../app/api/admin/offertes/[id]/send-mail/route') as typeof import('../app/api/admin/offertes/[id]/send-mail/route')

const stuur = async (extra: object = {}) => {
  const b = { to_email: adres('klant'), subject: 'Offerte', body: 'Beste,\n\nhierbij de offerte.', cta_text: 'Bekijken', verzend_sleutel: SLEUTEL, ...extra }
  const r = await route.POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify(b) }), { params: Promise.resolve({ id: ID }) })
  return { status: r.status, ...(await r.json() as { error?: string; id?: string; al_verstuurd?: boolean }) }
}
/** De eerste klik: de mail vertrekt, daarna is de databank even stil. */
const vertrokkenMaarNietBewaard = async () => {
  post.tijdens = () => { stil = true }
  const uit = await stuur()
  stil = false
  assert.equal(uit.status, 500)
  assert.match(uit.error!, /Klik nog eens op Versturen: er vertrekt geen tweede mail/)
  assert.deepEqual([t.email_messages.map((r) => r.status), post.bezorgd], [['bezig'], 1])
}

beforeEach(() => {
  t = {
    email_messages: [], offerte_events: [], opdracht_notities: [],
    offertes: [{ id: ID, titel: 'Reel', status: 'concept', client_id: null, klant_naam: 'Bakkerij', merk: 'nextgenmedia', token: 'x'.repeat(32), opdracht_id: KAART }],
    opdrachten: [{ id: KAART, status: 'voorstel_voorgelegd', client_id: null, klant_vrij: 'Bakkerij', diensten: [] }],
  }
  stil = false; post.bezorgd = 0; post.sleutels.clear(); post.vooraf = null; post.tijdens = null; post.weiger = ''
  admin = nepDatabank(t, { uniek: { email_messages: (r) => r.verzend_sleutel ?? null }, fout: (_tabel, soort) => (stil && soort !== 'select' ? 'databank bezet' : null) })
})

for (const status of ['concept', 'verstuurd']) {
  test(`${status === 'concept' ? 'een nieuwe offerte' : 'een offerte opnieuw versturen'}: nog eens klikken bewaart ze als verstuurd, met één mail en één regel`, async () => {
    Object.assign(t.offertes[0], { status, verstuurd_op: null })
    await vertrokkenMaarNietBewaard()
    const uit = await stuur()
    assert.equal(uit.status, 200)
    const [o, regel] = [t.offertes[0], t.email_messages[0]]
    assert.deepEqual([o.status, o.email_message_id, o.ontvanger_email], ['verstuurd', regel.id, adres('klant')])
    assert.ok(o.verstuurd_op)
    assert.deepEqual([t.email_messages.length, regel.status, regel.provider_id], [1, 'sent', 're-1'])
    assert.equal(uit.id, regel.id)
    assert.equal(post.bezorgd, 1, 'de klant kreeg één mail')
  })
}

test('brak de eerste poging af voor de mail vertrok, dan vertrekt ze nu', async () => {
  post.weiger = 'Even niet'
  await stuur()
  t.email_messages[0].status = 'bezig'
  assert.equal((await stuur()).status, 200)
  assert.deepEqual([post.bezorgd, t.email_messages[0].status, t.offertes[0].status], [1, 'sent', 'verstuurd'])
})

test('een andere mail op een regel die nog bezig staat, vertrekt niet', async () => {
  await vertrokkenMaarNietBewaard()
  // De laatste ziet er in de mail hetzelfde uit (een lege regel meer), maar is voor de provider een andere mail.
  for (const extra of [{ to_email: adres('ander') }, { subject: 'Offerte 2' }, { body: 'Beste, een andere tekst.' }, { cta_text: 'Openen' }, { merk: 'nextgensolutions' }, { body: 'Beste,\n\n\nhierbij de offerte.' }]) {
    const uit = await stuur(extra)
    assert.equal(uit.status, 409, JSON.stringify(extra))
    assert.match(uit.error!, /wordt al verstuurd/)
  }
  assert.deepEqual([post.bezorgd, t.email_messages[0].status, t.offertes[0].status], [1, 'bezig', 'concept'])
})

test('klikt iemand nog eens terwijl de eerste mail nog loopt, dan hoort die dat ze al vertrekt', async () => {
  let tweede: Awaited<ReturnType<typeof stuur>> | null = null, regel = ''
  post.tijdens = async () => { tweede = await stuur(); regel = t.email_messages[0].status }
  assert.equal((await stuur()).status, 200)
  assert.deepEqual([tweede!.status, regel], [409, 'bezig'])
  assert.match(tweede!.error!, /wordt al verstuurd/)
  assert.deepEqual([post.bezorgd, t.email_messages.map((r) => [r.status, r.error]), t.offertes[0].status], [1, [['sent', null]], 'verstuurd'])
  assert.equal((await stuur()).al_verstuurd, true)
  assert.equal(post.bezorgd, 1)
})

test('een poging die mislukt, zet een mail die intussen vertrok niet op fout', async () => {
  await vertrokkenMaarNietBewaard()
  // Net voor de provider de tweede poging weigert, werkt de eerste haar regel alsnog bij.
  post.vooraf = () => { t.email_messages[0].status = 'sent' }
  post.weiger = 'Even niet'
  const uit = await stuur()
  assert.deepEqual([uit.status, uit.error, t.email_messages[0].status], [400, 'Even niet', 'sent'])
})
