// Doorsturen via ?redirect=, ?next= of ?terug= blijft altijd binnen de app (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/doorsturen.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { binnenDeApp, netDoorgestuurd, onthoudTweedeStap, tweedeStapBleefNietHangen } from '../lib/doorsturen'

test('een pad in de app blijft wat het is', () => {
  for (const p of ['/', '/admin', '/admin/contracts/123?van=Bram#facturen', '/portal/opleveringen', '/api/mcp/oauth/authorize?client_id=a&redirect_uri=https%3A%2F%2Fx.be%2F', '/remote/00000000-0000-4000-8000-000000000001']) assert.equal(binnenDeApp(p), p)
})

test('elk ander domein valt terug, in elke schrijfwijze', () => {
  for (const p of ['https://boos.example', '//boos.example', '/\\boos.example', '/\t/boos.example', '/\n/boos.example', '\\\\boos.example', '/x/..//boos.example', '@boos.example', '.boos.example', 'javascript:alert(1)', '/\\/boos.example', ' //boos.example', '', null, undefined, 3]) {
    const uit = binnenDeApp(p, '/admin')
    assert.equal(uit, '/admin', JSON.stringify(p))
    assert.equal(new URL(uit, 'https://app.nextgenmedia.be').origin, 'https://app.nextgenmedia.be')
  }
})

test('wat eruit komt is altijd hetzelfde domein, ook aan de oorsprong geplakt (auth/callback)', () => {
  for (const p of ['/a//b', '/a/../b', '/%2f%2fboos.example', '/;@boos.example', '/?x=//boos.example', '/a\\b']) {
    const uit = binnenDeApp(p)
    assert.equal(new URL(uit, 'https://app.nextgenmedia.be').host, 'app.nextgenmedia.be', p)
    assert.equal(new URL(`https://app.nextgenmedia.be${uit}`).host, 'app.nextgenmedia.be', p)
  }
})

test('de inlogpagina stuurt een ingelogde gebruiker niet eindeloos door', () => {
  const doos = new Map<string, string>()
  const opslag = { getItem: (k: string) => doos.get(k) ?? null, setItem: (k: string, v: string) => void doos.set(k, v) }
  assert.equal(netDoorgestuurd(opslag, 1_000_000), false, 'de eerste keer mag')
  assert.equal(netDoorgestuurd(opslag, 1_000_800), true, 'meteen terug: stoppen')
  assert.equal(netDoorgestuurd(opslag, 1_001_600), true, 'en ook daarna niet opnieuw')
  assert.equal(netDoorgestuurd(opslag, 1_060_000), false, 'een minuut later mag het weer')
  assert.equal(netDoorgestuurd({ getItem: () => { throw new Error('dicht') }, setItem: () => undefined }, 1), false, 'zonder opslag gewoon doorsturen')
})

test('een tabblad dat open bleef, krijgt na 12 uur gewoon het codeveld en geen foutmelding', () => {
  const doos = new Map<string, string>()
  const opslag = () => ({ getItem: (k: string) => doos.get(k) ?? null, setItem: (k: string, v: string) => void doos.set(k, v), removeItem: (k: string) => void doos.delete(k) })
  assert.equal(tweedeStapBleefNietHangen(opslag, 5_000_000), false, 'nog geen code ingevuld')
  onthoudTweedeStap(opslag, 5_000_000)
  assert.equal(tweedeStapBleefNietHangen(opslag, 5_002_000), true, 'meteen terug: de sessie bleef niet hangen')
  assert.equal(tweedeStapBleefNietHangen(opslag, 5_003_000), false, 'die melding komt één keer')
  onthoudTweedeStap(opslag, 5_000_000)
  assert.equal(tweedeStapBleefNietHangen(opslag, 5_000_000 + 12 * 3600_000), false, 'de volgende ochtend: het codeveld')
  doos.set('ngm_2fa_done', '1')
  assert.equal(tweedeStapBleefNietHangen(opslag, 5_000_000), false, 'een tabblad van vóór deze wijziging')
  assert.equal(tweedeStapBleefNietHangen(() => { throw new Error('dicht') }, 1), false)
  assert.doesNotThrow(() => onthoudTweedeStap(() => { throw new Error('dicht') }))
})

test('wie ingelogd is maar er niet in mag, gaat naar de melding en niet kaal naar /login', () => {
  // Kaal /login stuurt een ingelogde gebruiker terug naar /, en die weer naar hier.
  for (const p of ['app/portal/layout.tsx', 'app/portal/page.tsx', 'app/portal/beveiliging/page.tsx', 'lib/portal-auth.ts', 'app/kantoor/page.tsx', 'app/team/layout.tsx']) {
    const code = readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /redirect\('\/login'\)/, p)
    // Met de reden als dat zeker is (naarLogin in lib/portal-auth.ts; de uitkomst per geval staat in geen-toegang-melding.test.ts).
    assert.match(code, /reden=geen_toegang|redirect\(await naarLogin\(session\)\)/, p)
  }
})
