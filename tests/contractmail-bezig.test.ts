// De mail met een contract vertrok, maar de databank antwoordde daarna niet meer: niet voor de regel in het E-mail Center en
// niet voor het contract. De app vraagt dan om nog eens op Versturen te klikken. Dat zet beide recht, en er vertrekt geen
// tweede mail. Voor een klantcontract (echte route) en voor de contractbibliotheek (elke mail een eigen link).
// Uitvoeren: npx tsx --test tests/contractmail-bezig.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { NextRequest } from 'next/server'
import { nepDatabank } from './hulp-databank'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const adres = (n: string) => [n, 'voorbeeld.test'].join('@')
const ID = '33333333-3333-4333-8333-333333333333', SLEUTEL = 'venster-0001'
const WIE = { id: '44444444-4444-4444-8444-444444444444', email: adres('medewerker') }

let t: Record<string, any[]> = {}
let admin: any = null
/** De databank antwoordt niet op schrijfacties. */
let stil = false
/** Wat de opslag antwoordt als we de pdf vragen. */
let pdf: { data: Blob | null; error: { message: string; statusCode?: string } | null }

// De mailprovider: dezelfde sleutel met dezelfde mail vertrekt één keer, met een andere mail of terwijl ze nog loopt weigert
// hij ze. `vooraf` loopt voor hij antwoordt, `tijdens` als de mail net vertrokken is.
type Haak = null | (() => void | Promise<void>)
const post = { bezorgd: [] as any[], sleutels: new Map<string, { id: string; mail: string; loopt: boolean }>(), vooraf: null as Haak, tijdens: null as Haak, weiger: '' }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (_url: string, o: { headers: Record<string, string>; body: string }) => {
  await post.vooraf?.()
  if (post.weiger) { const message = post.weiger; post.weiger = ''; return json({ message }, 422) }
  const sleutel = o.headers['Idempotency-Key']
  const al = post.sleutels.get(sleutel)
  if (al && al.mail !== o.body) return json({ message: 'Same idempotency key used with a different request payload.' }, 409)
  if (al) return al.loopt ? json({ message: 'Same idempotency key used while original request is still in progress.' }, 409) : json({ id: al.id })
  const deze = { id: `re-${post.bezorgd.push(JSON.parse(o.body))}`, mail: o.body, loopt: true }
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
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => admin, isActiveStaff: async () => true, requireAdmin: async () => WIE,
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user: WIE } }) }, from: (x: string) => admin.from(x) }),
  },
  '@/lib/bedrijven/afscherming-server': { magRijZien: async () => true },
  '@/lib/instellingen/laden': { leesInstellingen: async () => ({}) },
  '@/lib/merk-mail-server': { laadMerkGegevens: async () => undefined },
}
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) { return req in nep ? nep[req] : laad.call(this, req, ouder, main) }
/* eslint-disable @typescript-eslint/no-require-imports */
const routes = {
  contract: require('../app/api/admin/contracts/[id]/send-mail/route') as typeof import('../app/api/admin/contracts/[id]/send-mail/route'),
  bibliotheek: require('../app/api/admin/algemene-contracten/[id]/mail/route') as typeof import('../app/api/admin/algemene-contracten/[id]/mail/route'),
}
/* eslint-enable @typescript-eslint/no-require-imports */
type Soort = keyof typeof routes

const stuur = async (soort: Soort, extra: object = {}) => {
  const b = { to_email: adres('klant'), subject: 'Contract', body: 'Beste,\n\nhierbij het contract.', cta_text: 'Bekijken', cta_link: 'https://app.test/sign/abc', verzend_sleutel: SLEUTEL, ...extra }
  const r = await routes[soort].POST(new NextRequest('https://app.test/api', { method: 'POST', body: JSON.stringify(b) }), { params: Promise.resolve({ id: ID }) })
  return { status: r.status, ...(await r.json() as { error?: string; id?: string; al_verstuurd?: boolean }) }
}
/** De eerste klik: de mail vertrekt, en meteen daarna lukt geen enkele schrijfactie nog. */
const vertrokkenMaarNietBewaard = async (soort: Soort) => {
  post.tijdens = () => { stil = true }
  const uit = await stuur(soort)
  stil = false
  assert.equal(uit.status, 503)
  assert.match(uit.error!, /vertrokken.*Klik nog eens op Versturen: er vertrekt geen tweede mail/)
  assert.deepEqual([t.email_messages.map((r) => r.status), post.bezorgd.length], [['bezig'], 1])
}
/** Zo lang geleden begon de poging die op bezig staat. */
const geleden = (seconden: number) => Object.assign(t.email_messages[0], { updated_at: new Date(Date.now() - seconden * 1000).toISOString() })

beforeEach(() => {
  t = {
    email_messages: [], contract_events: [], algemene_contract_events: [], algemene_contract_links: [],
    contracts: [{ id: ID, client_id: null, status: 'draft', signer_email: null, pdf_path: null }],
    algemene_contracten: [{ id: ID, titel: 'Huur', bestand_naam: 'huur.pdf', bestand_pad: 'a.pdf', huidig_pad: null, gearchiveerd_op: null, tegenpartij_email: null }],
  }
  stil = false; pdf = { data: new Blob(['pdf']), error: null }
  post.bezorgd = []; post.sleutels.clear(); post.vooraf = null; post.tijdens = null; post.weiger = ''
  admin = Object.assign(nepDatabank(t, { uniek: { email_messages: (r) => r.verzend_sleutel ?? null }, fout: (_tabel, soort) => (stil && soort !== 'select' ? 'databank bezet' : null) }), {
    storage: { from: () => ({ download: async () => pdf }) },
  })
})

test('klantcontract: nog eens klikken zet het contract op verzonden, met één mail, één regel en één gebeurtenis', async () => {
  await vertrokkenMaarNietBewaard('contract')
  assert.equal(t.contracts[0].status, 'draft')
  assert.equal((await stuur('contract')).status, 200)
  assert.equal(t.contracts[0].status, 'sent')
  assert.ok(t.contracts[0].sent_at)
  assert.deepEqual([post.bezorgd.length, t.email_messages.map((r) => [r.status, r.provider_id]), t.contract_events.length], [1, [['sent', 're-1']], 1])
})

test('klantcontract: loopt de eerste mail nog, dan hoort wie nog eens klikt dat ze al vertrekt', async () => {
  let tweede: Awaited<ReturnType<typeof stuur>> | null = null, regel = ''
  post.tijdens = async () => { tweede = await stuur('contract'); regel = t.email_messages[0].status }
  assert.equal((await stuur('contract')).status, 200)
  assert.deepEqual([tweede!.status, regel], [409, 'bezig'])
  assert.deepEqual([post.bezorgd.length, t.email_messages.map((r) => [r.status, r.error]), t.contracts[0].status], [1, [['sent', null]], 'sent'])
})

for (const soort of ['contract', 'bibliotheek'] as const) {
  test(`${soort}: een poging die mislukt, zet een mail die intussen vertrok niet op fout`, async () => {
    await vertrokkenMaarNietBewaard(soort)
    geleden(61)
    // Net voor de provider de tweede poging weigert, werkt de eerste haar regel alsnog bij.
    post.vooraf = () => { t.email_messages[0].status = 'sent' }
    post.weiger = 'Even niet'
    const uit = await stuur(soort)
    assert.deepEqual([uit.status, uit.error, t.email_messages[0].status], [400, 'Even niet', 'sent'])
  })

  test(`${soort}: brak de eerste poging af voor de mail vertrok, dan vertrekt ze nu`, async () => {
    post.weiger = 'Even niet'
    await stuur(soort)
    t.email_messages[0].status = 'bezig'; geleden(61)
    assert.equal((await stuur(soort)).status, 200)
    assert.deepEqual([post.bezorgd.length, t.email_messages.map((r) => r.status)], [1, ['sent']])
  })

  test(`${soort}: een andere mail op een regel die nog op bezig staat, vertrekt niet`, async () => {
    await vertrokkenMaarNietBewaard(soort)
    geleden(61)
    for (const extra of [{ to_email: adres('ander') }, { subject: 'Contract 2' }, { body: 'Beste,\n\n\nhierbij het contract.' }, { cta_text: 'Openen' }, { merk: 'nextgensolutions' }]) {
      const uit = await stuur(soort, extra)
      assert.equal(uit.status, 409, JSON.stringify(extra))
      assert.match(uit.error!, /wordt al verstuurd/)
    }
    assert.deepEqual([post.bezorgd.length, t.email_messages[0].status, t.algemene_contract_links.length], [1, 'bezig', soort === 'contract' ? 0 : 1])
  })

  test(`${soort}: verstuurd en daarna aangepast in hetzelfde venster: de app doet niet alsof die versie vertrok`, async () => {
    assert.equal((await stuur(soort)).status, 200)
    for (const extra of [{ to_email: adres('ander') }, { subject: 'Contract 2' }, { body: 'Andere tekst' }]) {
      const uit = await stuur(soort, extra)
      assert.equal(uit.status, 409, JSON.stringify(extra))
      assert.match(uit.error!, /vertrok al naar .*zonder je laatste aanpassing/)
    }
    assert.equal((await stuur(soort)).al_verstuurd, true)
    assert.equal(post.bezorgd.length, 1)
  })
}

test('contractbibliotheek: na een minuut nog eens klikken noteert de mail die al vertrok, ook al is de persoonlijke link nu een andere', async () => {
  await vertrokkenMaarNietBewaard('bibliotheek')
  // Meteen opnieuw klikken: de eerste poging kan nog lopen. Er komt geen nieuwe link en de regel blijft staan.
  const meteen = await stuur('bibliotheek')
  assert.equal(meteen.status, 409)
  assert.match(meteen.error!, /Wacht een minuut en klik dan nog eens op Versturen: er vertrekt geen tweede mail/)
  assert.deepEqual([t.email_messages[0].status, t.algemene_contract_links.length, t.algemene_contracten[0].laatst_verstuurd_op], ['bezig', 1, undefined])
  geleden(61)
  assert.equal((await stuur('bibliotheek')).status, 200)
  const c = t.algemene_contracten[0]
  assert.deepEqual([post.bezorgd.length, t.email_messages.map((r) => [r.status, r.error]), c.tegenpartij_email], [1, [['sent', null]], adres('klant')])
  assert.ok(c.laatst_verstuurd_op)
})

test('contractbibliotheek: hapert de opslag, dan vertrekt er geen mail over een pdf die er niet bij zit', async () => {
  const goed = pdf
  pdf = { data: null, error: { message: 'fetch failed' } }
  assert.equal((await stuur('bibliotheek')).status, 500)
  pdf = { data: null, error: { message: 'Object not found', statusCode: '404' } }
  const weg = await stuur('bibliotheek')
  assert.equal(weg.status, 500)
  assert.match(weg.error!, /niets verstuurd/)
  assert.deepEqual([post.bezorgd.length, t.email_messages.length], [0, 0])
  // Zonder de pdf versturen blijft een keuze in het venster, en even later gaat ze gewoon mee.
  assert.equal((await stuur('bibliotheek', { bijlage: false, verzend_sleutel: 'venster-0002' })).status, 200)
  pdf = goed
  assert.equal((await stuur('bibliotheek')).status, 200)
  assert.deepEqual(post.bezorgd.map((m) => m.attachments?.length ?? 0), [0, 1])
})
