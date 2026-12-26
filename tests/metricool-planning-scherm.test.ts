// Klantapp, Statistieken, tab Planning, en dezelfde planning in de admin: antwoordt Metricool even niet, dan zegt
// het scherm dat, in plaats van een lege maand te tonen alsof er niets gepland staat (25 dec 2026).
// Uitvoeren: npx tsx --test tests/metricool-planning-scherm.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { scherm } from './hulp-scherm-vlak'

/* eslint-disable @typescript-eslint/no-require-imports */
const { PortalMetricool } = require('../app/portal/metricool/portal-metricool') as typeof import('../app/portal/metricool/portal-metricool')
const { MetricoolClient } = require('../app/admin/metricool/metricool-client') as typeof import('../app/admin/metricool/metricool-client')
const { MetricoolCalendarView } = require('../components/metricool/calendar-view') as typeof import('../components/metricool/calendar-view')

type Antwoord = () => Promise<Response> | Response
let vragen: string[] = []
let antwoord: Antwoord = () => new Response('{}')
globalThis.fetch = (async (url: string) => { vragen.push(url); return antwoord() }) as unknown as typeof fetch
const json = (b: unknown, status = 200): Antwoord => () => new Response(JSON.stringify(b), { status })
const STORING = 'De planning is even niet beschikbaar.'
const post = (id: string) => ({ id, blogId: '1', datetime: '2026-12-20T10:00:00', networks: ['instagram'], text: id, status: 'scheduled', media: [], clientId: 'k', clientName: 'Klant' })

function open() {
  const s = scherm(PortalMetricool)
  const kalender = () => s.teken().find((e) => e.type === MetricoolCalendarView)!.props as Parameters<typeof MetricoolCalendarView>[0]
  const maand = async (m: string) => { kalender().onRangeChange(`2026-${m}-01`, `2026-${m}-28`); await s.rust() }
  return { ...s, kalender, maand, ids: () => kalender().posts.map((p) => p.id) }
}
beforeEach(() => { vragen = [] })

test('een storing staat op het scherm, met een knop om het opnieuw te proberen', async () => {
  const s = open()
  antwoord = json({ error: STORING }, 502)
  await s.maand('12')
  assert.match(s.tekst(), new RegExp(STORING))
  assert.equal(s.kalender().loading, false)
  // Opnieuw = dezelfde maand nog eens vragen; lukt het, dan is de melding weg.
  antwoord = json({ configured: true, posts: [post('p1')] })
  await s.klik('Opnieuw proberen')
  assert.equal(vragen.length, 2)
  assert.equal(vragen[1], vragen[0])
  assert.doesNotMatch(s.tekst(), /niet beschikbaar/)
  assert.equal(s.knop('Opnieuw proberen'), undefined)
  assert.deepEqual(s.ids(), ['p1'])
})

test('wat al geladen was, verdwijnt niet door een storing', async () => {
  const s = open()
  antwoord = json({ configured: true, posts: [post('p1')] })
  await s.maand('12')
  antwoord = json({ error: STORING }, 502)
  await s.maand('12')
  assert.deepEqual(s.ids(), ['p1'])
  assert.match(s.tekst(), new RegExp(STORING))
})

test('geen verbinding of een antwoord dat we niet kunnen lezen: dezelfde duidelijke zin', async () => {
  for (const a of [() => { throw new TypeError('Failed to fetch') }, () => new Response('<html>', { status: 200 }), () => new Response('Bad gateway', { status: 502 })] as Antwoord[]) {
    const s = open()
    antwoord = a
    await s.maand('12')
    assert.match(s.tekst(), new RegExp(STORING))
    assert.equal(s.kalender().loading, false)
  }
})

test('een laat antwoord van de vorige maand komt niet boven de maand die je nu ziet', async () => {
  const s = open()
  let laat: (r: Response) => void = () => {}
  antwoord = () => new Promise<Response>((ok) => { laat = ok })
  await s.maand('11')
  antwoord = json({ configured: true, posts: [post('dec')] })
  await s.maand('12')
  laat(new Response(JSON.stringify({ error: STORING }), { status: 502 }))
  await s.rust()
  assert.deepEqual(s.ids(), ['dec'])
  assert.doesNotMatch(s.tekst(), /niet beschikbaar/)
})

test('een maand zonder posts blijft gewoon een lege maand', async () => {
  const s = open()
  antwoord = json({ configured: true, linked: true, posts: [] })
  await s.maand('12')
  assert.deepEqual(s.ids(), [])
  assert.equal(s.knop('Opnieuw proberen'), undefined)
})

// ── Admin ────────────────────────────────────────────────────────────────────

const klant = (id: string, naam: string) => ({ id, company_name: naam, metricool_blog_id: id, metricool_brand_name: naam })
const MERKEN = json({ configured: true, brands: [], clients: [klant('a', 'Klant A'), klant('b', 'Klant B')] })

/** De planning in de admin. `merken` en `posts` zijn de antwoorden van de server. */
async function admin(merken: Antwoord, posts: Antwoord) {
  const a = { merken, posts }
  antwoord = () => (vragen.at(-1)!.endsWith('/brands') ? a.merken() : a.posts())
  const s = scherm(MetricoolClient, { magKoppelen: false })
  s.teken(); await s.rust()
  const kalender = () => s.teken().find((e) => e.type === MetricoolCalendarView)?.props as Parameters<typeof MetricoolCalendarView>[0] | undefined
  const melding = () => s.teken().find((e) => e.props.opnieuw)?.props as { tekst: string; opnieuw: () => void } | undefined
  return {
    ...s, a, kalender, melding, ids: () => kalender()!.posts.map((p) => p.id),
    december: async () => { kalender()!.onRangeChange('2026-12-01', '2026-12-31'); await s.rust() },
    opnieuw: async () => { melding()!.opnieuw(); await s.rust() },
  }
}

test('admin: een laat antwoord voor alle klanten komt niet onder de klant die je intussen koos', async () => {
  let laat: (r: Response) => void = () => {}
  const s = await admin(MERKEN, () => new Promise<Response>((ok) => { laat = ok }))
  await s.december()
  s.a.posts = json({ configured: true, posts: [{ ...post('a1'), clientId: 'a' }] })
  await s.klik('Klant A')
  s.teken(); await s.rust() // de andere filter vraagt de planning opnieuw
  assert.deepEqual(s.ids(), ['a1'])
  laat(new Response(JSON.stringify({ configured: true, posts: [{ ...post('oud'), clientId: 'a' }, { ...post('b1'), clientId: 'b' }] })))
  await s.rust()
  assert.deepEqual([s.ids(), s.kalender()!.loading], [['a1'], false])
})

test('admin: een storing staat op het scherm en wat er al stond blijft staan', async () => {
  const s = await admin(MERKEN, json({ configured: true, posts: [post('p1')] }))
  await s.december()
  s.a.posts = json({ error: STORING }, 502)
  await s.klik('Verversen')
  assert.deepEqual([s.ids(), s.melding()?.tekst, s.kalender()!.loading], [['p1'], STORING, false])
  s.a.posts = json({ configured: true, posts: [post('p1'), post('p2')] })
  await s.opnieuw()
  assert.deepEqual([s.ids(), s.melding()], [['p1', 'p2'], undefined])
})

test('admin: "niet geconfigureerd" enkel als de server dat zegt', async () => {
  const s = await admin(json({ error: 'De databank reageert even niet.' }, 400), json({}))
  assert.doesNotMatch(s.tekst(), /geconfigureerd/)
  assert.equal(s.melding()?.tekst, 'De databank reageert even niet.')
  s.a.merken = MERKEN
  await s.opnieuw()
  assert.ok(s.kalender())
  s.a.merken = json({ configured: false, brands: [], clients: [] })
  assert.match((await admin(s.a.merken, json({}))).tekst(), /Metricool is nog niet geconfigureerd/)
})
