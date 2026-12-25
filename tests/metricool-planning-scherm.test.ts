// Klantapp, Statistieken, tab Planning: antwoordt Metricool even niet, dan zegt het scherm dat, in plaats
// van een lege maand te tonen alsof er niets gepland staat (25 dec 2026).
// Uitvoeren: npx tsx --test tests/metricool-planning-scherm.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { scherm } from './hulp-scherm-vlak'

/* eslint-disable @typescript-eslint/no-require-imports */
const { PortalMetricool } = require('../app/portal/metricool/portal-metricool') as typeof import('../app/portal/metricool/portal-metricool')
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
