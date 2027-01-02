// De MCP-connector: wie mag koppelen, verversen, en wat hij mag schrijven.
// Uitvoeren: npx tsx --test tests/mcp-connector.test.ts
import Module from 'node:module'
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
let db: ReturnType<typeof nepDb>
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) {
  if (naam === 'server-only') return {}
  if (naam === '@/lib/supabase/server' || String(naam).endsWith('/supabase/server')) return { createAdminSupabaseClient: () => db }
  return laad.call(this, naam, ...rest)
}
import { test } from 'node:test'
import assert from 'node:assert/strict'

const oauth = require('../lib/mcp/oauth') as typeof import('../lib/mcp/oauth')
const token = require('../app/api/mcp/oauth/token/route') as typeof import('../app/api/mcp/oauth/token/route')
const registreer = require('../app/api/mcp/oauth/register/route') as typeof import('../app/api/mcp/oauth/register/route')
const metSleutel = require('../app/api/mcp/[sleutel]/route') as typeof import('../app/api/mcp/[sleutel]/route')
const intrekken = require('../app/api/mcp/oauth/revoke/route') as typeof import('../app/api/mcp/oauth/revoke/route')
const toestemming = require('../app/api/mcp/oauth/authorize/route') as typeof import('../app/api/mcp/oauth/authorize/route')

type Rij = Record<string, unknown>
/** Net genoeg PostgREST: filters, volgorde, stukken, hoogstens 1000 rijen, en fouten per tabel en soort. */
function nepDb(tabellen: Record<string, Rij[]>, opties: { fouten?: Record<string, boolean>; gebruikers?: Record<string, { banned_until?: string }>; loginStuk?: boolean } = {}) {
  const fouten = opties.fouten ?? {}
  // Wie content heeft, staat ook bij de klanten.
  tabellen.clients ??= [...new Map((tabellen.social_content_items ?? []).map((i) => [i.client_id, { id: i.client_id, company_name: (i.clients as { company_name?: string } | undefined)?.company_name, archived_at: null }])).values()]
  let nr = 0
  const from = (tabel: string) => {
    const filters: ((r: Rij) => boolean)[] = []
    let soort = 'select', nieuw: Rij = {}, stuk: [number, number] | null = null, een = false, terug = true
    const q: Record<string, unknown> = {}
    const zet = (naam: string, fn: (...a: never[]) => void) => { q[naam] = (...a: never[]) => { fn(...a); return q } }
    zet('select', (() => { terug = true }) as never)
    zet('insert', ((r: Rij) => { soort = 'insert'; nieuw = r; terug = false }) as never)
    zet('update', ((r: Rij) => { soort = 'update'; nieuw = r; terug = false }) as never)
    zet('eq', ((k: string, v: unknown) => filters.push((r) => r[k] === v)) as never)
    zet('is', ((k: string, v: unknown) => filters.push((r) => (r[k] ?? null) === v)) as never)
    zet('gte', ((k: string, v: string) => filters.push((r) => String(r[k]) >= v)) as never); zet('lte', ((k: string, v: string) => filters.push((r) => String(r[k]) <= v)) as never); zet('order', (() => {}) as never); zet('limit', (() => {}) as never); zet('delete', (() => { soort = 'niets' }) as never); zet('lt', (() => {}) as never)
    zet('gt', ((k: string, v: string) => filters.push((r) => String(r[k]) > v)) as never)
    zet('ilike', ((k: string, v: string) => { soort = 'ilike'; filters.push((r) => String(r[k]).toLowerCase() === v.toLowerCase()) }) as never)
    zet('range', ((a: number, b: number) => { stuk = [a, b] }) as never)
    zet('maybeSingle', (() => { een = true }) as never); zet('single', (() => { een = true }) as never)
    q.then = (ok: (v: unknown) => unknown, nee: (e: unknown) => unknown) => Promise.resolve().then(() => {
      if (fouten[`${tabel}.${soort}`]) return { data: null, error: { message: 'stuk' } }
      const alles = (tabellen[tabel] ??= [])
      if (soort === 'insert') { const r = { id: `n${++nr}`, revoked_at: null, ...nieuw }; alles.push(r); return { data: een ? r : [r], error: null } }
      let raak = alles.filter((r) => filters.every((f) => f(r)))
      if (soort === 'update') raak.forEach((r) => Object.assign(r, nieuw))
      const totaal = raak.length
      raak = stuk ? raak.slice(stuk[0], Math.min(stuk[1] + 1, stuk[0] + 1000)) : raak.slice(0, 1000)
      return { data: een ? raak[0] ?? null : terug ? raak.map((r) => ({ ...r })) : null, error: null, count: totaal }
    }).then(ok, nee)
    return q
  }
  return {
    tabellen, from,
    auth: { admin: { getUserById: async (id: string) => {
      if (opties.loginStuk) return { data: { user: null }, error: { status: 503, message: 'stuk' } }
      const u = opties.gebruikers?.[id]
      return u ? { data: { user: { id, ...u } }, error: null } : { data: { user: null }, error: { status: 404, message: 'weg' } }
    } } },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any
}

const straks = () => new Date(Date.now() + 3600_000).toISOString()
const vers = (extra: Rij = {}) => ({ id: 't1', client_id: 'c1', user_id: 'u1', scope: 'content', expires_at: straks(), created_at: new Date().toISOString(), revoked_at: null, access_token_hash: oauth.hash('toegang'), refresh_token_hash: oauth.hash('ververs'), ...extra })
const wereld = (extra: Parameters<typeof nepDb>[1] = {}, rol = 'admin') => nepDb({
  mcp_oauth_clients: [{ id: 'x', client_id: 'c1', client_secret_hash: null, redirect_uris: [] }], mcp_oauth_tokens: [vers()], user_roles: [{ user_id: 'u1', role: rol }],
}, { gebruikers: { u1: {} }, ...extra })
const ververs = () => token.POST(new Request('https://app.test/api/mcp/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'ververs', client_id: 'c1' }) }))
const open = () => (db.tabellen.mcp_oauth_tokens as Rij[]).filter((t) => !t.revoked_at)

test('redirect-adressen: enkel Claude over https en de eigen machine', () => {
  for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'http://127.0.0.1:51234/callback', 'http://localhost/callback', 'http://[::1]:9/x']) assert.equal(oauth.redirectVeilig(ok), true, ok)
  for (const nee of ['https://kwaad.test/cb', 'https://claude.ai.kwaad.test/cb', 'https://x@claude.ai/cb', 'https://claude.ai:8443/cb', 'http://claude.ai/cb', 'https://claude.ai/cb#x', 'http://kwaad.test/', 'javascript:alert(1)', 'geen adres']) assert.equal(oauth.redirectVeilig(nee), false, nee)
})

test('een andere host kan enkel via de omgeving, en leeg blijft Claude', () => {
  process.env.MCP_OAUTH_REDIRECT_HOSTS = 'claude.ai, Ander.test'
  assert.equal(oauth.redirectVeilig('https://ander.test/cb'), true); assert.equal(oauth.redirectVeilig('https://claude.com/cb'), false)
  process.env.MCP_OAUTH_REDIRECT_HOSTS = ' , '
  assert.equal(oauth.redirectVeilig('https://claude.com/cb'), true)
  delete process.env.MCP_OAUTH_REDIRECT_HOSTS
})

test('een token werkt enkel zolang de gebruiker beheerder is, en een storing is geen weigering', async () => {
  assert.deepEqual(await oauth.tokenNaarToegang(wereld(), 'toegang'), { userId: 'u1', clientId: 'c1', scope: 'content' })
  assert.equal(await oauth.tokenNaarToegang(wereld({}, 'staff'), 'toegang'), null)
  await assert.rejects(oauth.tokenNaarToegang(wereld({ fouten: { 'user_roles.select': true } }), 'toegang'))
  await assert.rejects(oauth.tokenNaarToegang(wereld({ fouten: { 'mcp_oauth_tokens.select': true } }), 'toegang'))
})

test('een geblokkeerde of verwijderde login mag niet verversen', async () => {
  assert.equal(await oauth.magKoppelen(wereld({ gebruikers: { u1: { banned_until: straks() } } }), 'u1', true), false)
  assert.equal(await oauth.magKoppelen(wereld({ gebruikers: { u1: { banned_until: '2020-01-01T00:00:00Z' } } }), 'u1', true), true)
  assert.equal(await oauth.magKoppelen(wereld({ gebruikers: {} }), 'u1', true), false)
  await assert.rejects(oauth.magKoppelen(wereld({ loginStuk: true }), 'u1', true))
})

test('verversen: een nieuw paar, het oude ingetrokken', async () => {
  db = wereld()
  const res = await ververs()
  assert.equal(res.status, 200); const j = await res.json()
  assert.ok(j.access_token && j.refresh_token)
  assert.equal(open().length, 1); assert.equal(open()[0].access_token_hash, oauth.hash(j.access_token))
})

test('twee keer tegelijk verversen: één geldig paar, en dat blijft werken', async () => {
  db = wereld()
  const uit = await Promise.all([ververs(), ververs()])
  assert.deepEqual(uit.map((r) => r.status).sort(), [200, 400])
  const { access_token } = await uit.find((r) => r.status === 200)!.json()
  assert.deepEqual(open().map((t) => t.access_token_hash), [oauth.hash(access_token)])
})

test('een al ingetrokken token achteraf nog eens gebruiken, trekt de hele verbinding in', async () => {
  db = wereld()
  assert.equal((await ververs()).status, 200)
  assert.equal((await ververs()).status, 400)
  assert.equal(open().length, 0)
})

test('mislukt het uitgeven of het nakijken, dan blijft het oude token bruikbaar', async () => {
  const storingen: Parameters<typeof nepDb>[1][] = [{ fouten: { 'mcp_oauth_tokens.insert': true } }, { fouten: { 'user_roles.select': true } }, { loginStuk: true }]
  for (const extra of storingen) {
    db = wereld(extra)
    const res = await ververs()
    assert.equal(res.status, 503); assert.equal((await res.json()).error, 'server_error')
    assert.deepEqual(open().map((t) => t.id), ['t1'])
  }
  db = wereld({ fouten: { 'mcp_oauth_tokens.select': true } })
  assert.equal((await ververs()).status, 503)
})

test('wie geen beheerder meer is, krijgt bij het verversen invalid_grant', async () => {
  db = wereld({}, 'staff')
  const res = await ververs()
  assert.equal(res.status, 400); assert.equal((await res.json()).error, 'invalid_grant')
})

test('kapotte aanvragen geven een nette fout', async () => {
  db = wereld()
  const json = (pad: string, body: string) => new Request(`https://app.test${pad}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  assert.equal((await token.POST(json('/token', 'null'))).status, 400)
  for (const b of ['null', '[', '"x"']) assert.equal((await registreer.POST(json('/register', b))).status, 400, b)
  assert.equal((await registreer.POST(json('/register', JSON.stringify({ client_name: 'x'.repeat(30_000), redirect_uris: ['http://127.0.0.1/cb'] })))).status, 413)
  assert.equal((await registreer.POST(json('/register', JSON.stringify({ redirect_uris: ['https://kwaad.test/cb'] })))).status, 400)
  assert.equal((await registreer.POST(json('/register', JSON.stringify({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] })))).status, 201)
})

test('het adres met een foute sleutel antwoordt elke keer opnieuw 404', async () => {
  const params = Promise.resolve({ sleutel: 'fout' })
  for (let i = 0; i < 2; i++) assert.equal(await (await metSleutel.POST(new Request('https://app.test', { method: 'POST', body: '{}' }) as never, { params } as never)).text(), 'Not found')
})

// ── Lezen en schrijven ──────────────────────────────────────────────────────

const roep = async (d: unknown, naam: string, args: Rij, opties?: Rij) => {
  const { roepTool } = await import('../lib/mcp/content.mjs')
  return roepTool(d as never, naam, args as never, true, opties as never)
}
const post = (extra: Rij = {}) => ({ id: 'p1', client_id: 'k1', title: 'Titel', content_type: 'post', script: null, caption: null, media_notes: null, status: 'draft', planned_date: '2027-01-05', clients: { company_name: 'Voorbeeld' }, ...extra })
const online = { zonderGoedkeuren: true, actor: { userId: 'u1', clientId: 'c1' } }

test('een klant wiens posts na rij 1000 staan, wordt ook gevonden', async () => {
  const veel = Array.from({ length: 1500 }, (_, i) => post({ id: `a${i}`, client_id: 'k0', clients: { company_name: 'Drukke klant' } }))
  const uit = JSON.stringify(await roep(nepDb({ social_content_items: [...veel, post()] }), 'klanten', {}))
  assert.match(uit, /Voorbeeld/); assert.match(uit, /Drukke klant/)
})

test('online niet goedkeuren, en de status van een ingeplande post blijft', async () => {
  const d = nepDb({ social_content_items: [post()], audit_log: [] })
  await assert.rejects(roep(d, 'content_invullen', { klant: 'Voorbeeld', datum: '2027-01-05', caption: 'x', status: 'approved' }, online), /in de app/)
  await assert.rejects(roep(d, 'content_plannen', { klant: 'Voorbeeld', titel: 'Nieuw', datum: '2027-01-06', type: 'post', platforms: ['instagram'], status: 'approved' }, online), /in de app/)
  assert.deepEqual(d.tabellen.social_content_items, [post()]); assert.equal(d.tabellen.audit_log.length, 0)
  const g = nepDb({ social_content_items: [post({ status: 'scheduled' })], audit_log: [] })
  await assert.rejects(roep(g, 'content_invullen', { klant: 'Voorbeeld', datum: '2027-01-05', status: 'draft' }, online), /ingepland/)
  assert.equal(g.tabellen.social_content_items[0].status, 'scheduled')
})

test('tekst invullen werkt zoals altijd, met de beheerder in het logboek', async () => {
  const d = nepDb({ social_content_items: [post({ status: 'scheduled' })], audit_log: [] })
  await roep(d, 'content_invullen', { klant: 'Voorbeeld', datum: '2027-01-05', caption: 'Nieuwe tekst' }, online)
  assert.equal(d.tabellen.social_content_items[0].caption, 'Nieuwe tekst')
  const log = d.tabellen.audit_log[0]
  assert.equal(log.actor_user_id, 'u1'); assert.equal(log.metadata.mcp_client_id, 'c1')
})

test('inplannen kan ook voor een klant die nog geen content heeft, en nooit bij de verkeerde', async () => {
  const klanten = [['k1', 'Voorbeeld BV'], ['k2', 'Bakkerij Beta'], ['k3', 'Voorbeeld BV Hasselt'], ['k4', 'Gamma Noord'], ['k5', 'Gamma Zuid'], ['k6', 'Oud BV', '2026-01-01']]
    .map(([id, company_name, weg]) => ({ id, company_name, archived_at: weg ?? null }))
  const d = nepDb({ social_content_items: [post({ clients: { company_name: 'Voorbeeld BV' } })], clients: klanten, audit_log: [] })
  const plan = async (klant: string) => { await roep(d, 'content_plannen', { klant, titel: klant, datum: '2027-01-12', type: 'post', platforms: ['instagram'] }, online); return d.tabellen.social_content_items.at(-1)!.client_id }
  assert.equal(await plan('Bakkerij Beta'), 'k2')
  assert.equal(await plan('beta'), 'k2')
  assert.equal(await plan('Voorbeeld BV'), 'k1')
  // De volledige naam van een nieuwe klant gaat voor op een klant die er enkel op lijkt.
  assert.equal(await plan('Voorbeeld BV Hasselt'), 'k3')
  const aantal = d.tabellen.social_content_items.length + 1
  await assert.rejects(plan('Gamma'), /meerdere klanten: Gamma Noord, Gamma Zuid/)
  // Ook als er al een van de twee content heeft: vragen, niet die kiezen.
  await plan('Gamma Noord'); d.tabellen.social_content_items.at(-1)!.clients = { company_name: 'Gamma Noord' }
  await assert.rejects(plan('Gamma'), /meerdere klanten: Gamma Noord, Gamma Zuid/)
  await assert.rejects(plan('Oud BV'), /Geen klant gevonden/)
  await assert.rejects(plan('Onbekend'), /Geen klant gevonden/)
  assert.equal(d.tabellen.social_content_items.length, aantal)
  // Niet te lezen welke klanten er zijn: niets aanmaken.
  await assert.rejects(roep(nepDb({ social_content_items: [], clients: klanten }, { fouten: { 'clients.select': true } }), 'content_plannen', { klant: 'Bakkerij Beta', datum: '2027-01-12', type: 'post', platforms: ['instagram'] }, online), /stuk/)
})

test('op de eigen machine blijft goedkeuren mogelijk', async () => {
  const d = nepDb({ social_content_items: [post()], audit_log: [] })
  await roep(d, 'content_invullen', { klant: 'Voorbeeld', datum: '2027-01-05', status: 'approved' })
  assert.equal(d.tabellen.social_content_items[0].status, 'approved')
})

// ── Als de databank iets weigert ────────────────────────────────────────────

test('intrekken na dubbel gebruik lukt niet: geen "niet meer geldig", maar later opnieuw', async () => {
  const code = { code_hash: oauth.hash('code'), client_id: 'c1', user_id: 'u1', used_at: '2026-12-01T00:00:00Z', expires_at: straks() }
  const metCode = () => token.POST(new Request('https://app.test/api/mcp/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: 'code', code_verifier: 'x', client_id: 'c1' }) }))
  for (const [doe, oud] of [[ververs, vers({ id: 't0', refresh_token_hash: oauth.hash('ververs'), revoked_at: '2026-12-01T00:00:00Z' })], [metCode, null]] as [() => Promise<Response>, Rij | null][]) {
    const fouten: Record<string, boolean> = { 'mcp_oauth_tokens.update': true }
    db = wereld({ fouten })
    db.tabellen.mcp_oauth_codes = [code]
    db.tabellen.mcp_oauth_tokens = [...(oud ? [oud] : []), vers({ refresh_token_hash: oauth.hash('nieuw') })]
    const stuk = await doe()
    assert.equal(stuk.status, 503); assert.equal((await stuk.json()).error, 'server_error')
    assert.equal(open().length, 1)
    // Zodra de databank weer antwoordt, gaat alles van die verbinding eruit.
    delete fouten['mcp_oauth_tokens.update']
    assert.equal((await doe()).status, 400); assert.equal(open().length, 0)
  }
})

test('een token intrekken: een storing is geen "ingetrokken", een onbekend token wel gewoon 200', async () => {
  const trek = (t: string) => intrekken.POST(new Request('https://app.test/api/mcp/oauth/revoke', { method: 'POST', body: new URLSearchParams({ token: t }) }))
  for (const t of ['toegang', 'onbekend']) {
    db = wereld({ fouten: { 'mcp_oauth_tokens.update': true } })
    assert.equal((await trek(t)).status, 503, t); assert.equal(open().length, 1)
  }
  db = wereld()
  assert.equal((await trek('onbekend')).status, 200); assert.equal(open().length, 1)
  assert.equal((await trek('ververs')).status, 200); assert.equal(open().length, 0)
})

test('koppelen terwijl de databank hapert: niet "verwijder de connector"', async () => {
  const vraag = () => toestemming.GET(new Request('https://app.test/api/mcp/oauth/authorize?client_id=c1&redirect_uri=https://claude.ai/api/mcp/auth_callback'))
  db = wereld({ fouten: { 'mcp_oauth_clients.select': true } })
  const res = await vraag()
  assert.equal(res.status, 503); assert.doesNotMatch(await res.text(), /Verwijder de connector/)
  db = wereld(); db.tabellen.mcp_oauth_clients = []
  assert.match(await (await vraag()).text(), /Verwijder de connector/)
})

test('inplannen: niet te zien of het item er al staat = niets aanmaken', async () => {
  const nieuw = { klant: 'Voorbeeld', titel: 'titel', datum: '2027-01-05', type: 'post', platforms: ['instagram'] }
  const d = nepDb({ social_content_items: [post()], audit_log: [] }, { fouten: { 'social_content_items.ilike': true } })
  await assert.rejects(roep(d, 'content_plannen', nieuw, online), /niets aangemaakt/)
  assert.equal(d.tabellen.social_content_items.length, 1)
  // Zoals altijd: hetzelfde item komt er geen tweede keer bij, een ander wel.
  const g = nepDb({ social_content_items: [post()], audit_log: [] })
  assert.match(String(await roep(g, 'content_plannen', nieuw, online)), /Niets aangemaakt/)
  assert.equal(g.tabellen.social_content_items.length, 1)
  await roep(g, 'content_plannen', { ...nieuw, titel: 'Iets anders' }, online)
  assert.equal(g.tabellen.social_content_items.length, 2)
})

test('content ophalen zegt het als de aandachtspunten niet te lezen zijn', async () => {
  const punt = { client_id: 'k1', soort: 'kalender', verwijderd_op: null, maand: null, tot_maand: null, tekst: 'Geen humor' }
  const haal = async (fouten: Record<string, boolean> = {}) => String(await roep(nepDb({ social_content_items: [post()], cp_notities: [punt] }, { fouten }), 'content_ophalen', { klant: 'Voorbeeld' }))
  assert.match(await haal({ 'cp_notities.select': true }), /aandachtspunten van deze klant konden even niet gelezen worden/)
  const goed = await haal()
  assert.match(goed, /Geen humor/); assert.doesNotMatch(goed, /niet gelezen/)
})

test('content ophalen voor maanden die nog leeg zijn, geeft de aandachtspunten mee', async () => {
  const punten = [
    { client_id: 'k1', soort: 'kalender', verwijderd_op: null, maand: '2027-01', tot_maand: null, tekst: 'Nieuwjaarsactie' },
    { client_id: 'k2', soort: 'kalender', verwijderd_op: null, maand: null, tot_maand: null, tekst: 'Altijd met foto van het team' },
  ]
  const d = nepDb({ social_content_items: [post({ planned_date: '2026-11-05' })], cp_notities: punten, clients: [['k1', 'Voorbeeld BV'], ['k2', 'Bakkerij Beta']].map(([id, company_name]) => ({ id, company_name, archived_at: null })) })
  const haal = async (klant: string) => String(await roep(d, 'content_ophalen', { klant, van: '2027-01-01', tot: '2027-03-31' }))
  const leeg = await haal('Voorbeeld')
  assert.match(leeg, /Geen content gevonden/); assert.match(leeg, /januari 2027:\*\* Nieuwjaarsactie/)
  // Een klant zonder één post: ook dan zijn punten, en geen verzonnen periode.
  const nieuw = await haal('Bakkerij Beta')
  assert.match(nieuw, /Altijd met foto van het team/); assert.doesNotMatch(nieuw, /materiaal van/)
  await assert.rejects(haal('Onbekend'), /Geen klant gevonden/)
})
