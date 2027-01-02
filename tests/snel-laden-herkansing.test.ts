// Een 503 van de middleware ("de databank reageert even niet") stil opnieuw
// proberen in de browser, en al de rest ongemoeid laten.
// Uitvoeren: npx tsx --test tests/snel-laden-herkansing.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'

const vragen: string[] = []
const g = globalThis as unknown as Record<string, unknown>
g.location = new URL('https://app.test/admin')
g.localStorage = { getItem: () => null, setItem: () => {} }
g.window = globalThis

/** Per adres: hoeveel keer eerst een 503 van de middleware, en of die herkansbaar is. */
const plan = new Map<string, { fouten: number; header: boolean; status?: number }>()
g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  vragen.push(`${init?.method ?? 'GET'} ${url}${init?.body ? ' ' + String(init.body) : ''}`)
  const p = plan.get(url)
  if (p && p.fouten > 0) {
    p.fouten--
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (p.header) headers['x-ngm-herkansbaar'] = '1'
    return new Response(JSON.stringify({ error: 'De databank reageert even niet. Probeer het zo opnieuw.' }), { status: p.status ?? 503, headers })
  }
  return new Response(JSON.stringify({ ok: true, url }), { headers: { 'Content-Type': 'application/json' } })
}

test('stil opnieuw proberen enkel bij een 503 van de middleware', async () => {
  const snel = await import('../lib/snel-laden')
  snel.installeer()

  // Eén keer 503 van de middleware: de pagina merkt niets.
  plan.set('/api/admin/opdrachten', { fouten: 1, header: true })
  vragen.length = 0
  const r1 = await fetch('/api/admin/opdrachten')
  assert.equal(r1.status, 200)
  assert.deepEqual(vragen, ['GET /api/admin/opdrachten', 'GET /api/admin/opdrachten'])

  // Een POST mag ook (de route zag de vraag nooit), met dezelfde inhoud.
  plan.set('/api/admin/agenda', { fouten: 2, header: true })
  vragen.length = 0
  const r2 = await fetch('/api/admin/agenda', { method: 'POST', body: '{"actie":"x"}' })
  assert.equal(r2.status, 200)
  assert.equal(vragen.length, 3)
  assert.ok(vragen.every((v) => v === 'POST /api/admin/agenda {"actie":"x"}'))

  // Blijft het 503: na twee herkansingen krijgt de pagina gewoon de 503 (en toont ze de melding).
  plan.set('/api/admin/taken', { fouten: 9, header: true })
  vragen.length = 0
  const r3 = await fetch('/api/admin/taken')
  assert.equal(r3.status, 503)
  assert.equal(vragen.length, 3, 'nooit meer dan drie keer in totaal')

  // Een 503 van een route zelf (zonder header): nooit opnieuw, die kan al iets gedaan hebben.
  plan.set('/api/admin/offertes', { fouten: 1, header: false })
  vragen.length = 0
  const r4 = await fetch('/api/admin/offertes', { method: 'POST', body: '{}' })
  assert.equal(r4.status, 503)
  assert.equal(vragen.length, 1)

  // Een andere fout (500 met header) ook niet.
  plan.set('/api/admin/klanten', { fouten: 1, header: true, status: 500 })
  vragen.length = 0
  const r5 = await fetch('/api/admin/klanten')
  assert.equal(r5.status, 500)
  assert.equal(vragen.length, 1)

  // Een andere website nooit.
  vragen.length = 0
  await fetch('https://elders.test/iets')
  assert.equal(vragen.length, 1)

  // Afbreken tijdens het wachten: AbortError, geen extra vraag.
  plan.set('/api/admin/materiaal', { fouten: 5, header: true })
  vragen.length = 0
  const ac = new AbortController()
  const bezig = fetch('/api/admin/materiaal', { signal: ac.signal })
  setTimeout(() => ac.abort(), 100)
  await assert.rejects(bezig, (e: Error) => e.name === 'AbortError')
  assert.equal(vragen.length, 1)
})
