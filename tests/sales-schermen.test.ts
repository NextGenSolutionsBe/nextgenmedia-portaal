// De schermen van de verkoop (belklok, leads importeren, resultaten, Calendar): lukt het laden of bewaren niet, dan toont
// het scherm nooit iets dat niet klopt. De echte schermen, met een nagebootste server.
// Uitvoeren: npx tsx --test tests/sales-schermen.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { scherm, type El } from './hulp-scherm-vlak'

const meldingen: string[] = []
const [Calendar, MeetingInplanner] = [() => null, () => null]
const merken = [{ id: 'm1', key: 'nextgenmedia', name: 'NextGenMedia' }, { id: 'm2', key: 'nextgensolutions', name: 'NextGenSolutions' }]
let stuk = ''
const lees = <T,>(wat: string, waarde: T) => async () => { if (stuk === wat) throw new Error('canceling statement due to statement timeout'); return waarde }
const alles = { bekijken: true, toevoegen: true, aanpassen: true }
const nep: Record<string, unknown> = {
  'server-only': {},
  sonner: { toast: Object.fromEntries(['success', 'error', 'message'].map((s) => [s, (t: string) => meldingen.push(`${s}: ${t}`)])) },
  './calendar': { Calendar }, './inplanner': { MeetingInplanner },
  '@/lib/meetings/rechten': { plannerRechten: async () => ({ persoon: null, meetings: alles, verkoop: alles }) },
  '@/lib/sales/service': { getOrCreateSalesOrg: lees('organisatie', { id: 'o1', name: 'Wij', timezone: 'Europe/Brussels' }) },
  '@/lib/sales/pipelines': { listPipelines: lees('merken', merken) },
  '@/lib/supabase/server': { requireAdmin: async () => ({ id: 'u1' }), createAdminSupabaseClient: () => ({}) },
}
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam in nep) return nep[naam]
  const m = laad.call(this, naam, ...rest)
  // De belklok leest een stand die alle knoppen delen: aanmelden bij het openen, en telkens de laatste stand lezen.
  return naam === 'react' ? { ...m, useSyncExternalStore: (meldAan: (f: () => void) => void, stand: () => unknown) => { m.useEffect(() => { meldAan(() => {}) }, []); return stand() } } : m
}
const { BelKlok } = require('../app/admin/bellijsten/belklok') as typeof import('../app/admin/bellijsten/belklok')
const { ImportVenster } = require('../app/admin/bellijsten/import-venster') as typeof import('../app/admin/bellijsten/import-venster')
const { Modal } = require('../app/admin/materiaal/dialogen') as typeof import('../app/admin/materiaal/dialogen')
const { ResultsClient } = require('../app/admin/sales/resultaten/results-client') as typeof import('../app/admin/sales/resultaten/results-client')
const { LaadFout } = require('../components/ui/laad-fout') as typeof import('../components/ui/laad-fout')
const { StatistiekenClient } = require('../app/admin/verkoopstatistieken/statistieken-client') as typeof import('../app/admin/verkoopstatistieken/statistieken-client')
const { default: MeetingsPage } = require('../app/admin/meetings/page') as typeof import('../app/admin/meetings/page')

/** Het antwoord van de server; null = een storing. */
let antwoord: (url: string, body: any) => unknown = () => null
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const a = await antwoord(url, init.body ? JSON.parse(String(init.body)) : null)
  return Response.json(a ?? { error: 'Er ging iets mis.' }, { status: a ? 200 : 500 })
}) as unknown as typeof fetch
const open = async (Component: (p: any) => any, props: Record<string, unknown> = {}) => {
  const s = scherm(Component, props)
  s.teken(); await s.rust()
  return s
}
beforeEach(() => { meldingen.length = 0; stuk = ''; console.error = () => {} })

test('belklok: kon de klok nog niet gelezen worden, dan nooit "Start bellen", en even later staat ze er zoals ze is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  antwoord = () => null
  const s = await open(BelKlok)
  for (let i = 0; i < 2; i++) {
    assert.equal(s.knop('Start bellen'), undefined)
    assert.match(s.tekst(), /Belklok/)
    if (i) antwoord = () => ({ klok: { id: 'k1', start_op: new Date(Date.now() - 600_000).toISOString(), lijst_id: null } })
    t.mock.timers.tick(10_000); await s.rust()
  }
  assert.ok(s.knop('Stop'), 'de klok loopt')
  // Lukt stoppen niet, en kijken hoe het zit ook niet, dan blijft staan wat er stond.
  antwoord = () => null
  await s.klik('Stop')
  assert.ok(s.knop('Stop'))
})

for (const terug of [false, true]) test(`leads importeren: gaat een pakket mis, dan blijft het venster open en stuurt nog eens klikken dezelfde rijen${terug ? ', ook na Terug en opnieuw controleren' : ''}`, async () => {
  const pakketten: string[][] = []
  antwoord = (_url, b) => {
    if (b.actie === 'controle') return { dubbels: [], tellers: {} }
    pakketten.push(b.leads.map((l: any) => l.sleutel))
    return pakketten.length === 2 ? null : { toegevoegd: b.leads.length }
  }
  let klaar = 0, gesloten = 0
  const s = await open(ImportVenster, { lijst: { id: 'l1', naam: 'Proeflijst' }, onSluit: () => { gesloten++ }, onKlaar: () => { klaar++ } })
  const venster = () => s.teken().find((e) => e.type === Modal)!.props
  const klik = async (naam: string) => {
    const knop = [venster().voet.props.children].flat().find((e: El) => [e.props.children].flat().join('').endsWith(naam))
    knop.props.onClick(); await s.rust()
  }
  venster().onSluit()
  assert.deepEqual([gesloten, klaar], [1, 0], 'niets geprobeerd: gewoon sluiten')
  const csv = ['Bedrijfsnaam', ...Array.from({ length: 1500 }, (_, i) => `Bedrijf ${i}`)].join('\n')
  const kies = s.teken().find((e) => e.type === 'input' && e.props.type === 'file')!
  kies.props.onChange({ target: { files: [{ name: 'leads.csv', arrayBuffer: async () => new TextEncoder().encode(csv).buffer }] } })
  await s.rust()
  await klik('Controleren op duplicaten')
  await klik('bedrijven importeren')
  assert.deepEqual([klaar, pakketten.map((p) => p.length)], [0, [1000, 500]])
  assert.match(meldingen.at(-1)!, /^error: 1000 toegevoegd, daarna ging het mis/)
  // Sluit je nu, dan ververst de lijst: de eerste duizend staan er al.
  venster().onSluit()
  assert.deepEqual([gesloten, klaar], [1, 1])
  if (terug) { await klik('Terug'); await klik('Controleren op duplicaten') }
  await klik('bedrijven importeren')
  assert.deepEqual(pakketten.slice(2), pakketten.slice(0, 2), 'dezelfde sleutel per rij, dus de server slaat over wat er al staat')
  assert.deepEqual([klaar, meldingen.at(-1)], [2, 'success: 1500 bedrijven toegevoegd aan "Proeflijst".'])
})

const setter = { id: 's1', name: 'An', hourly_rate_cents: 1500, commission_pct: 7 }
const stat = { setter, seconds: 3600, earnedCents: 1500, closedSeconds: 3600, closedEarnedCents: 1500, runningSince: null, appointments: 1, won: 0, lost: 0, open: 1, dealValueCents: 0, commissionCents: 0, totalCents: 1500, gewogenOmzetCents: 0, resultaatCents: -1500, roi: null, deals: [] }
const goed = (url: string) => (url.includes('/payouts')
  ? { payouts: [{ setterId: 's1', setterName: 'An', month: new URL(url, 'https://app.test').searchParams.get('month'), kind: 'hours', amountCents: 1500, status: 'open', paidAt: null }] }
  : { stats: [stat], isAdmin: true })

test('resultaten: is een maand niet te laden, dan staan de uitbetalingen van een andere maand er niet onder', async () => {
  for (const route of ['/sales/stats', '/sales/payouts']) {
    antwoord = goed; meldingen.length = 0
    const s = await open(ResultsClient)
    assert.ok(s.knop('Op betaald zetten'))
    antwoord = (url) => (url.includes(route) ? null : goed(url))
    s.teken().find((e) => e.props['aria-label'] === 'Vorige maand')!.props.onClick()
    s.teken(); await s.rust()
    assert.equal(s.knop('Op betaald zetten'), undefined)
    assert.deepEqual(meldingen, ['error: Er ging iets mis.'])
    // Wat wel geladen is, blijft staan. Anders zegt het scherm dat het laden niet lukte, nooit dat er niets verdiend is.
    assert.equal(/Per appointment setter/.test(s.tekst()), route === '/sales/payouts')
    assert.doesNotMatch(s.tekst(), /Nog geen cijfers/)
    const fout = s.teken().find((e) => e.type === LaadFout)
    assert.equal(!!fout, route === '/sales/stats')
    if (fout) { antwoord = goed; fout.props.opnieuw(); await s.rust(); assert.match(s.tekst(), /Per appointment setter/) }
  }
})

test('resultaten: wie snel van maand wisselt, krijgt nooit het tragere antwoord van een andere maand te zien', async () => {
  for (const route of ['/sales/stats', '/sales/payouts']) {
    let laatLos = () => {}, eerste = '', betaald = ''
    antwoord = async (url, b) => {
      if (b) { betaald = b.month; return { ok: true } }
      if (url.includes(route) && !eerste) { eerste = new URL(url, 'https://app.test').searchParams.get('month')!; await new Promise<void>((r) => { laatLos = r }) }
      return goed(url)
    }
    const s = await open(ResultsClient)
    s.teken().find((e) => e.props['aria-label'] === 'Vorige maand')!.props.onClick()
    s.teken(); await s.rust()
    laatLos(); await s.rust()
    await s.klik('Op betaald zetten')
    assert.ok(eerste && betaald < eerste, `${route}: ${betaald} is de maand die er staat, niet ${eerste}`)
  }
})

test('verkoopstatistieken: wie snel van maand wisselt, ziet nooit de cijfers van de vorige keuze', async () => {
  let laatLos = () => {}
  antwoord = async (url) => {
    const m = new URL(url, 'https://app.test').searchParams.get('maand')
    if (m === '1') await new Promise<void>((r) => { laatLos = r })
    return { jaar: 2027, jaren: [2027], periode: `periode ${m}`, maanden: [], personen: [], perPersoon: [], geclosed: [], ranglijst: [], omzet: null, waardePerPersoon: null, totaal: { seconden: 0 } }
  }
  const s = await open(StatistiekenClient)
  const kies = async (m: string) => { s.teken().find((e) => e.type === 'select' && e.props['aria-label'] === 'Maand')!.props.onChange({ target: { value: m } }); s.teken(); await s.rust() }
  await kies('1'); await kies('2')
  laatLos(); await s.rust()
  assert.match(s.tekst(), /periode 2/)
  assert.doesNotMatch(s.tekst(), /periode 1/)
})

test('Meeting Inplanner: zonder de merken geen Calendar (een afspraak kwam dan op het verkeerde merk), de rest blijft werken', async () => {
  const pagina = async () => ((await MeetingsPage({ searchParams: {} })) as unknown as El).props.children.props as { tabs: string[]; agenda: El }
  for (const wat of ['merken', 'organisatie']) {
    stuk = wat
    const p = await pagina()
    assert.deepEqual([p.tabs, p.agenda.type], [['overzicht', 'agenda', 'klantboekingen'], 'p'])
    assert.match(p.agenda.props.children, /kon even niet laden/)
  }
  stuk = ''
  const { agenda } = await pagina()
  assert.deepEqual([agenda.type, agenda.props.pipelines.map((x: any) => x.id)], [Calendar, ['m1', 'm2']])
})
