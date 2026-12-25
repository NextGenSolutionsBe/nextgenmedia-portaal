// Snel laden in een nagebootste browser: voorladen, opvangen, wijziging, afbreken.
// Uitvoeren: npx tsx --test tests/snel-laden-browser.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'

// Een kleine browser: window, location, localStorage en een fetch die telt.
const vragen: string[] = []
let kop: Headers = new Headers()
const opslag = new Map<string, string>()
const g = globalThis as unknown as Record<string, unknown>
g.location = new URL('https://app.test/admin/opdrachten')
g.localStorage = { getItem: (k: string) => opslag.get(k) ?? null, setItem: (k: string, v: string) => { opslag.set(k, v) } }
let teller = 0
g.window = globalThis
g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  vragen.push(`${init?.method ?? 'GET'} ${url}`)
  kop = new Headers(init?.headers)
  return new Response(JSON.stringify({ n: ++teller, url }), { headers: { 'Content-Type': 'application/json' } })
}

test('voorladen, één keer opvangen, wijziging gooit weg, afbreken werkt', async () => {
  const snel = await import('../lib/snel-laden')
  snel.installeer()

  // Leren: twee bezoeken met dezelfde vraag.
  for (let i = 0; i < 2; i++) {
    snel.begin('/admin/opdrachten')
    await fetch('/api/admin/opdrachten', { cache: 'no-store' })
    snel.begin('/admin')
  }
  vragen.length = 0

  // Klik op de link: de vraag vertrekt meteen.
  snel.voorladenVoorLink('/admin/opdrachten')
  assert.deepEqual(vragen, ['GET /api/admin/opdrachten'])
  // De pagina stelt dezelfde vraag: geen tweede vraag, wel het antwoord.
  const r1 = await fetch('/api/admin/opdrachten', { cache: 'no-store', headers: { 'Content-Type': 'application/json' } })
  assert.equal(vragen.length, 1)
  assert.equal((await r1.json()).url, '/api/admin/opdrachten')
  // Een tweede keer: wél opnieuw gevraagd (elk voorgeladen antwoord één keer).
  await fetch('/api/admin/opdrachten')
  assert.equal(vragen.length, 2)

  // Een wijziging gooit wat klaarstaat weg.
  snel.voorladenUrl('/api/admin/offertes')
  await fetch('/api/admin/offertes/x', { method: 'PATCH', body: '{}' })
  vragen.length = 0
  await fetch('/api/admin/offertes')
  assert.deepEqual(vragen, ['GET /api/admin/offertes'])

  // Eigen headers (behalve Content-Type/Accept) of een body: nooit het voorgeladen antwoord.
  snel.voorladenUrl('/api/admin/vesting')
  vragen.length = 0
  await fetch('/api/admin/vesting', { headers: { 'x-iets': '1' } })
  assert.deepEqual(vragen, ['GET /api/admin/vesting'])

  // Afgebroken vraag: AbortError, ook als het antwoord al klaarstond.
  snel.voorladenUrl('/api/admin/materiaal')
  const ac = new AbortController(); ac.abort()
  await assert.rejects(fetch('/api/admin/materiaal', { signal: ac.signal }), (e: Error) => e.name === 'AbortError')

  // Exports en downloads worden nooit voorgeladen.
  vragen.length = 0
  snel.voorladenUrl('/api/admin/invoices/export?van=a')
  assert.deepEqual(vragen, [])
})

test('onthouden voor terugkeren: nooit iets van vóór een wijziging', async () => {
  const snel = await import('../lib/snel-laden')
  const a = await snel.haalJson<{ n: number }>('/api/admin/planner?x=1')
  assert.equal(snel.uitGeheugen<{ n: number }>('/api/admin/planner?x=1')?.n, a.data.n)
  await fetch('/api/admin/planner', { method: 'POST', body: '{}' })
  assert.equal(snel.uitGeheugen('/api/admin/planner?x=1'), null)
})

test('elke schrijfactie zegt voor wie het tabblad geopend werd, al de rest blijft zoals ze was', async () => {
  const snel = await import('../lib/snel-laden')
  snel.installeer()
  await fetch('/api/admin/vennoten', { method: 'POST', body: '{}' })
  assert.equal(kop.get('x-ngm-wie'), null, 'nog niemand gekend')
  snel.zetGeopendVoor('gebruiker-1')
  await fetch('/api/admin/vennoten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  assert.equal(kop.get('x-ngm-wie'), 'gebruiker-1'); assert.equal(kop.get('content-type'), 'application/json')
  await fetch('/api/portal/tasks', { method: 'patch', headers: [['Accept', 'text/plain']], body: '{}' })
  assert.equal(kop.get('x-ngm-wie'), 'gebruiker-1'); assert.equal(kop.get('accept'), 'text/plain')
  for (const [u, methode] of [['/api/admin/vennoten', 'GET'], ['/api/auth/uitloggen', 'POST'], ['https://opslag.test/api/admin/x', 'PUT']] as const) {
    await fetch(u, { method: methode })
    assert.equal(kop.get('x-ngm-wie'), null, `${methode} ${u}`)
  }
  snel.zetGeopendVoor(null)
})
