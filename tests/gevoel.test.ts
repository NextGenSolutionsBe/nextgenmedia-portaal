import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { leesVraag, vraagTekst, zekerWeten } from '../lib/bevestig'
import { zoekPaginas, leesRecent, bewaarRecent, wisRecent } from '../lib/paginas-register'

test('de vraag als titel, de uitleg eronder en het juiste woord op de knop', () => {
  const a = leesVraag('Deze link intrekken? Een agenda die hem gebruikt, krijgt niets meer.')
  assert.deepEqual([a.titel, a.uitleg, a.knop, a.rood, a.houden], ['Deze link intrekken?', 'Een agenda die hem gebruikt, krijgt niets meer.', 'Intrekken', true, false])
  assert.equal(leesVraag('Je wijzigingen zijn nog niet bewaard. Toch sluiten?').knop, 'Toch sluiten')
  assert.equal(leesVraag('Nu al klaarzetten bij Te factureren?').knop, 'Ja, doorgaan')
  assert.equal(leesVraag('"Taak" naar de prullenbak? Je kan het daar terugzetten.').houden, false)
})

test('enkel wat je niet terughaalt moet je ingedrukt houden', () => {
  for (const t of ['Factuur 2027-0030 via Peppol versturen naar de klant? Een verstuurde factuur haal je niet terug.', 'Dit bestand definitief verwijderen? Ook uit de opslag.', 'Dit project heeft 3 blogs. Die worden mee VERWIJDERD (definitief). Doorgaan?']) assert.ok(leesVraag(t).houden, t)
  for (const t of ['Deze notitie verwijderen?', 'Doel archiveren?', 'Deze afspraak annuleren?']) assert.ok(!leesVraag(t).houden, t)
})

test('zonder browser het gewone vraagvenster, en zonder dat nooit vanzelf ja', async () => {
  const g = globalThis as { confirm?: unknown; prompt?: unknown }, oud = [g.confirm, g.prompt]
  g.confirm = undefined; g.prompt = undefined
  assert.equal(await zekerWeten('Verwijderen?'), false); assert.equal(await vraagTekst('Waarom?'), null)
  g.confirm = () => true; g.prompt = (_: string, s: string) => s + '!'
  assert.equal(await zekerWeten('Verwijderen?'), true); assert.equal(await vraagTekst('Waarom?', 'zo'), 'zo!')
  ;[g.confirm, g.prompt] = oud
})

test('nergens nog het vraagvenster van de browser, en een antwoord wordt altijd afgewacht', () => {
  const lijst = execSync(`grep -rlE "zekerWeten|vraagTekst|meldVenster|confirm\\(|prompt\\(|alert\\(" app components --include=*.tsx`).toString().trim().split('\n')
  assert.ok(lijst.length > 90)
  for (const f of lijst) {
    if (f.startsWith('app/sign/') || f.startsWith('app/timer/')) continue // tekenpagina voor klanten en het losse timervenster
    const t = readFileSync(f, 'utf8')
    assert.doesNotMatch(t, /(^|[^\w.])(window\.)?(confirm|prompt|alert)\(/m, f)
    // Zonder await is een belofte altijd "waar": dan zou Terug toch verwijderen.
    for (const m of t.matchAll(/(.{0,12})\b(zekerWeten|vraagTekst|meldVenster)\(/g)) assert.match(m[1], /await $/, `${f}: ${m[0]}`)
  }
})

test('Cmd+K vindt een pagina, ook met een typfout, en enkel wat de zijbalk kent', () => {
  const l = [{ href: '/admin/invoices', label: 'Facturen' }, { href: '/admin/contracts', label: 'Klantovereenkomsten', sectie: 'Klanten & legal' }, { href: '/admin/vesting', label: 'Vesting' }]
  assert.equal(zoekPaginas(l, 'fact')[0].href, '/admin/invoices')
  assert.equal(zoekPaginas(l, 'factruen')[0].href, '/admin/invoices')
  assert.equal(zoekPaginas(l, 'legal').length, 0); assert.equal(zoekPaginas(l, 'klanten')[0]?.href, '/admin/contracts')
  assert.deepEqual(zoekPaginas(l, '  '), []); assert.deepEqual(zoekPaginas([], 'facturen'), [])
})

test('recent: zonder dubbels, hoogstens zes, nooit een adres buiten de app, en weg na uitloggen', () => {
  const m = new Map<string, string>()
  ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) }
  for (let i = 0; i < 9; i++) bewaarRecent({ href: `/admin/${i}`, titel: `t${i}`, label: 'x' })
  bewaarRecent({ href: '/admin/5', titel: 't5', label: 'x' })
  assert.deepEqual(leesRecent().map((r) => r.href), ['/admin/5', '/admin/8', '/admin/7', '/admin/6', '/admin/4', '/admin/3'])
  m.set('ngm-recent', JSON.stringify([{ href: '//elders.test', titel: 'x' }, { href: 'https://elders.test', titel: 'x' }, null, 3]))
  assert.deepEqual(leesRecent(), []); m.set('ngm-recent', '{kapot'); assert.deepEqual(leesRecent(), [])
  bewaarRecent({ href: '/admin/1', titel: 'a', label: 'x' }); wisRecent(); assert.deepEqual(leesRecent(), [])
  assert.match(readFileSync('lib/uitloggen.ts', 'utf8'), /wisRecent\(\)/)
})
