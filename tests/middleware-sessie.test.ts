// De middleware met een nagebootste Auth-server en databank: een storing logt niemand uit, vernieuwde
// cookies gaan altijd mee, en vreemde herkomst, verdokte paden en het andere bedrijf komen er niet door
// (security review, 25 dec 2026). Uitvoeren: npx tsx --test tests/middleware-sessie.test.ts
import { test, before } from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proef.supabase.test'
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service'
process.env.NEXT_RUNTIME = 'edge'
console.error = () => {} // auth-js en de 503-regels: hier verwacht, enkel ruis

const COOKIE = 'sb-proef-auth-token', KID = 'sleutel-1'
const b64 = (x: string | Uint8Array) => Buffer.from(x as string).toString('base64url')
let sleutel: CryptoKeyPair, jwk: JsonWebKey
let updateSession: (r: unknown) => Promise<Response>, NextRequest: new (u: string, i?: unknown) => { cookies: unknown }

async function jwt(sub: string, over: number) {
  const nu = Math.floor(Date.now() / 1000)
  const deel = `${b64(JSON.stringify({ alg: 'ES256', kid: sleutelsWeg ? 'nog-onbekend' : KID, typ: 'JWT' }))}.${b64(JSON.stringify({ sub, exp: nu + over, session_id: `s-${sub}`, email: ['iemand', 'voorbeeld.test'].join('@') }))}`
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sleutel.privateKey, new TextEncoder().encode(deel))
  return `${deel}.${b64(new Uint8Array(sig))}`
}
async function sessie(sub: string, over: number, refresh = 'oud') {
  return { access_token: await jwt(sub, over), refresh_token: refresh, expires_at: Math.floor(Date.now() / 1000) + over, expires_in: over, token_type: 'bearer', user: { id: sub } }
}
const cookieWaarde = (s: object) => `base64-${b64(JSON.stringify(s))}`

type Rijen = Record<string, unknown[]>
let rijen: Rijen = {}, vernieuw: (() => Promise<Response>)[] = [], vernieuwd = 0, sleutelsWeg = false
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
const fout = (status: number, code: string) => async () => json({ code: status, error_code: code, msg: code }, status)

before(async () => {
  sleutel = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  jwk = { ...(await crypto.subtle.exportKey('jwk', sleutel.publicKey)), kid: KID, alg: 'ES256', use: 'sig' } as JsonWebKey
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (u.pathname.endsWith('/jwks.json')) return sleutelsWeg ? json({ msg: 'weg' }, 500) : json({ keys: [jwk] })
    if (u.pathname.endsWith('/user')) return json({ msg: 'weg' }, 500)
    if (u.pathname.endsWith('/token')) { vernieuwd++; const f = vernieuw.length > 1 ? vernieuw.shift()! : vernieuw[0]; return f() }
    if (u.pathname.startsWith('/rest/v1/')) return json(rijen[u.pathname.slice('/rest/v1/'.length)] ?? [])
    return json({ error: 'onbekend' }, 404)
  }) as typeof fetch
  ;({ updateSession } = await import('../lib/supabase/middleware') as unknown as { updateSession: typeof updateSession })
  ;({ NextRequest } = await import('next/server') as unknown as { NextRequest: typeof NextRequest })
})

let nr = 0
/** Een verzoek van een (nieuwe) gebruiker. over = seconden geldig; negatief = verlopen token die vernieuwd moet worden. */
async function vraag(pad: string, o: { rol?: string; staff?: object; over?: number; cookies?: boolean; methode?: string; headers?: Record<string, string> } = {}) {
  const sub = `00000000-0000-4000-8000-${String(++nr).padStart(12, '0')}`
  rijen = {
    user_roles: o.rol ? [{ role: o.rol }] : [],
    staff_members: o.staff ? [{ active: true, name: 'Test', rol: 'medewerker', bedrijven: null, permissions: [], ...o.staff }] : [],
    twofa_sessies: [{ user_id: sub, verloopt_op: new Date(Date.now() + 3_600_000).toISOString() }],
  }
  vernieuwd = 0
  const headers: Record<string, string> = { ...(o.headers ?? {}) }
  if (o.cookies !== false) headers.cookie = `${COOKIE}=${cookieWaarde(await sessie(sub, o.over ?? 3600))}; ngm-bedrijf=alles`
  const r = await updateSession(new NextRequest(`https://app.voorbeeld.test${pad}`, { method: o.methode ?? 'GET', headers }))
  const gezet = r.headers.getSetCookie().filter((c) => c.startsWith('sb-'))
  return {
    status: r.status, sub, naar: r.headers.get('location'), herkansbaar: r.headers.get('x-ngm-herkansbaar'),
    tekst: r.headers.get('content-type')?.includes('json') ? ((await r.json()) as { error?: string }).error ?? null : null,
    door: (n: string) => r.headers.get(`x-middleware-request-${n}`), gezet,
    gewist: gezet.some((c) => /^[^=]+=;/.test(c)), nieuw: gezet.some((c) => /^[^=]+=base64-/.test(c)),
  }
}
const lukt = (sub: () => string) => async () => json(await sessie(sub(), 3600, 'nieuw'))
/** De gebruiker van het volgende verzoek (voor de token die Auth teruggeeft). */
const volgende = (over = 0) => `00000000-0000-4000-8000-${String(nr + over).padStart(12, '0')}`

test('geldige sessie: rol mee, meegestuurde x-ngm-headers weg', async () => {
  const r = await vraag('/api/admin/clients', { rol: 'admin', headers: { 'x-ngm-user': 'iemand-anders', 'x-ngm-modules': '["alles"]' } })
  assert.equal(r.status, 200); assert.equal(r.door('x-ngm-role'), 'admin'); assert.equal(r.door('x-ngm-user'), r.sub); assert.equal(r.door('x-ngm-modules'), null)
  const klant = await vraag('/api/portal/tasks', { rol: 'client', headers: { 'x-ngm-role': 'admin', 'x-ngm-2fa': 'x' } })
  assert.equal(klant.status, 200); assert.equal(klant.door('x-ngm-role'), null); assert.equal(klant.door('x-ngm-2fa'), null)
  assert.equal((await vraag('/api/admin/clients', { rol: 'client' })).status, 403)
})

for (const [status, code] of [[409, 'conflict'], [429, 'over_request_rate_limit'], [500, 'unexpected_failure']] as const) {
  test(`vernieuwen geeft ${status}: niet uitgelogd, wel een 503 die opnieuw mag`, async () => {
    for (const pad of ['/admin/agenda', '/api/admin/taken', '/api/portal/tasks', '/portal', '/', '/timer', '/remote/abc']) {
      vernieuw = [fout(status, code)]
      const r = await vraag(pad, { rol: 'admin', over: -60 })
      assert.equal(r.status, 503, pad); assert.equal(r.herkansbaar, '1'); assert.equal(r.gewist, false, `${pad} wist de sessie`)
    }
  })
}

test('twee vragen vernieuwen tegelijk: na één 409 lukt het gewoon, met de nieuwe cookies', async () => {
  vernieuw = [fout(409, 'conflict'), lukt(volgende)]
  const r = await vraag('/api/admin/clients', { rol: 'admin', over: -60 })
  assert.equal(r.status, 200); assert.equal(r.door('x-ngm-role'), 'admin'); assert.equal(vernieuwd, 2); assert.equal(r.nieuw, true); assert.equal(r.gewist, false)
})

test('een sessie die echt niet meer bestaat, blijft uitgelogd', async () => {
  vernieuw = [fout(400, 'refresh_token_not_found')]
  const p = await vraag('/admin/agenda', { rol: 'admin', over: -60 })
  assert.equal(p.status, 307); assert.match(String(p.naar), /\/login\?redirect=%2Fadmin%2Fagenda$/); assert.equal(vernieuwd, 1)
  assert.equal((await vraag('/api/admin/taken', { rol: 'admin', over: -60 })).status, 401)
})

test('vernieuwen lukt, maar Auth valt daarna weg: de nieuwe cookies gaan mee met de 503', async () => {
  vernieuw = [lukt(volgende)]; sleutelsWeg = true
  try {
    const r = await vraag('/api/admin/clients', { rol: 'admin', over: -60 })
    assert.equal(r.status, 503); assert.equal(r.nieuw, true); assert.equal(r.gewist, false)
  } finally { sleutelsWeg = false }
})

test('een afgedankte client vraagt niets meer', async () => {
  const { volgVernieuwing, fetchMetSessieBehoud } = await import('../lib/supabase/auth-fout')
  const refresh = 'https://proef.supabase.test/auth/v1/token?grant_type=refresh_token', login = 'https://proef.supabase.test/auth/v1/token?grant_type=password'
  vernieuw = [fout(503, 'druk')]; vernieuwd = 0
  const volg = volgVernieuwing()
  assert.equal(volg.status(), null); await volg.fetch(login); assert.equal(volg.status(), null, 'inloggen telt niet mee')
  await volg.fetch(refresh); assert.equal(volg.status(), 503); assert.equal(vernieuwd, 2)
  volg.stop(); assert.equal((await volg.fetch(refresh)).status, 400); assert.equal(vernieuwd, 2)
  // In de browser: een storing bij het vernieuwen wordt een 503 (auth-js houdt dan de sessie), de rest blijft zoals het is.
  for (const status of [409, 429, 500, 503]) { vernieuw = [fout(status, 'x')]; assert.equal((await fetchMetSessieBehoud(refresh)).status, 503); assert.equal((await fetchMetSessieBehoud(login)).status, status) }
  vernieuw = [fout(400, 'refresh_token_not_found')]; assert.equal((await fetchMetSessieBehoud(refresh)).status, 400)
})

test('zonder cookies: gewoon niet ingelogd, nooit een storing', async () => {
  assert.equal((await vraag('/api/admin/taken', { cookies: false })).status, 401)
  assert.equal((await vraag('/admin', { cookies: false })).status, 307)
  for (const pad of ['/', '/login', '/sign/abc', '/api/portal/tasks', '/api/cron/care']) assert.equal((await vraag(pad, { cookies: false })).status, 200, pad)
})

test('een link van een andere omgeving: naar de startpagina, die kiest de juiste (niet naar /login, daar blijft de knop draaien)', async () => {
  for (const [pad, wie] of [['/portal/social-media', { rol: 'admin' }], ['/portal', { staff: {} }], ['/admin/contracts/1', { rol: 'client' }], ['/admin', { rol: 'freelancer' }], ['/admin/agenda', {}], ['/admin', { staff: { active: false } }]] as const) {
    const r = await vraag(pad, wie)
    assert.equal(r.status, 307, pad); assert.equal(new URL(r.naar!).pathname, '/', pad)
  }
})

test('ook een weigering neemt de vernieuwde cookies mee', async () => {
  vernieuw = [lukt(volgende)]
  const r = await vraag('/api/admin/invoices', { staff: { permissions: ['agenda'] }, over: -60 })
  assert.equal(r.status, 403); assert.equal(r.nieuw, true); assert.equal(r.gewist, false)
})

test('schrijven mag enkel vanaf de app zelf', async () => {
  const post = (h: Record<string, string>, pad = '/api/admin/clients') => vraag(pad, { rol: 'admin', methode: 'POST', headers: { host: 'app.voorbeeld.test', ...h } })
  assert.equal((await post({ 'sec-fetch-site': 'same-origin' })).status, 200)
  assert.equal((await post({})).status, 200, 'zonder headers is het geen browser')
  assert.equal((await post({ origin: 'https://app.voorbeeld.test' })).status, 200)
  const vreemd: Record<string, string>[] = [{ 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' }, { origin: 'https://www.voorbeeld.test' }, { origin: 'null' }]
  for (const h of vreemd) {
    const r = await post(h)
    assert.equal(r.status, 403, JSON.stringify(h)); assert.equal(r.tekst, 'Ongeldige herkomst.')
  }
  assert.equal((await post({ 'sec-fetch-site': 'cross-site' }, '/api/leads/website')).status, 200, 'webhooks en formulieren van buiten blijven werken')
  assert.equal((await vraag('/api/admin/clients', { rol: 'admin', headers: { 'sec-fetch-site': 'same-site' } })).status, 200, 'lezen mag')
})

test('een tabblad dat iemand anders opende, schrijft niet onder de naam van wie er nu ingelogd is', async () => {
  const ander = { 'x-ngm-wie': '00000000-0000-4000-8000-999999999999' }
  for (const [pad, methode] of [['/api/admin/contracts/x/tegentekenen', 'POST'], ['/api/admin/vennoten', 'POST'], ['/api/admin/invoices/x', 'PATCH'], ['/api/admin/invoices/x', 'DELETE']] as const) {
    const r = await vraag(pad, { rol: 'admin', methode, headers: ander })
    assert.equal(r.status, 403, pad); assert.equal(r.tekst, 'Je bent intussen ingelogd als iemand anders. Herlaad de pagina.')
  }
  assert.equal((await vraag('/api/portal/tasks', { rol: 'client', methode: 'POST', headers: ander })).status, 403)
  // Wie de pagina zelf opende, een ouder tabblad zonder de header, en gewoon lezen: zoals altijd.
  assert.equal((await vraag('/api/admin/vennoten', { rol: 'admin', methode: 'POST', headers: { 'x-ngm-wie': volgende(1) } })).status, 200)
  assert.equal((await vraag('/api/admin/vennoten', { rol: 'admin', methode: 'POST' })).status, 200)
  assert.equal((await vraag('/api/admin/vennoten', { rol: 'admin', headers: ander })).status, 200)
})

test('een pad met gewone letters in procenttekens bestaat niet', async () => {
  for (const pad of ['/%61pi/admin/clients', '/api/%61dmin/clients', '/%61dmin/invoices', '/admin/services/%61ds', '/api%2Fadmin/clients', '/api%2fadmin%2fclients', '/api%5Cadmin/clients', '/api/admin%2Fclients', '/admin%2Finvoices', '/admin/clients%2Fnew', '/%2Fadmin/invoices']) assert.equal((await vraag(pad, { rol: 'admin' })).status, 404, pad)
  assert.equal((await vraag('/api/admin/uploads/map%20met%20spatie', { rol: 'admin' })).status, 200)
  assert.equal((await vraag('/sign/%61bc', { cookies: false })).status, 200, 'publieke links niet: een mailprogramma kan die zo schrijven')
})

test('vast aan Solutions: de routes van Media zijn dicht, de rest niet', async () => {
  const staff = { bedrijven: ['nextgensolutions'], permissions: ['info', 'shoots', 'clients', 'ngs_levering'] }
  for (const pad of ['/api/admin/contentplanning', '/api/admin/month-planning-clients?month=2026-12', '/api/admin/shoots/abc/pdf']) {
    const r = await vraag(pad, { staff })
    assert.equal(r.status, 403, pad); assert.equal(r.tekst, 'Dit hoort bij het andere bedrijf.')
  }
  for (const pad of ['/api/admin/werkinstructies', '/api/admin/clients/abc', '/api/admin/nextgensolutions/levering']) assert.equal((await vraag(pad, { staff })).status, 200, pad)
  assert.equal((await vraag('/api/admin/nextgensolutions/levering', { staff: { ...staff, bedrijven: ['nextgenmedia'] } })).status, 403)
  for (const bedrijven of [null, [], ['nextgenmedia', 'nextgensolutions']]) assert.equal((await vraag('/api/admin/contentplanning', { staff: { ...staff, bedrijven } })).status, 200)
})
