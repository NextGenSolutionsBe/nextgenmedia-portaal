// Doorsturen via ?redirect=, ?next= of ?terug= blijft altijd binnen de app (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/doorsturen.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { binnenDeApp } from '../lib/doorsturen'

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
