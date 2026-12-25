// Versleuteling van koppelingen en gevoelige gegevens (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/crypto-geheimen.test.ts
import Module from 'node:module'
const laad = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load
;(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (naam: unknown, ...rest: unknown[]) { return naam === 'server-only' ? {} : laad.call(this, naam, ...rest) }
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const { encryptSecret, decryptSecret, isEncrypted, isOnleesbaar } = require('../lib/crypto') as typeof import('../lib/crypto')
const stil = <T>(fn: () => T): T => { const e = console.error; console.error = () => {}; try { return fn() } finally { console.error = e } }
const omgeving = (blog: string | undefined, totp: string | undefined) => { for (const [k, v] of [['BLOG_ENC_KEY', blog], ['TOTP_ENC_KEY', totp]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }

test('wat al bewaard is, blijft altijd leesbaar (plain:, zonder voorvoegsel, leeg)', () => {
  omgeving(undefined, undefined)
  assert.equal(decryptSecret('plain:abc:def'), 'abc:def'); assert.equal(decryptSecret('oude-waarde'), 'oude-waarde'); assert.equal(decryptSecret(null), ''); assert.equal(encryptSecret(''), '')
  assert.equal(isOnleesbaar('plain:abc'), false); assert.equal(isOnleesbaar(null), false); assert.equal(isOnleesbaar(''), false)
})

test('met BLOG_ENC_KEY: versleuteld, elke keer anders, en terug te lezen', () => {
  omgeving('een sleutel', undefined)
  const a = encryptSecret('token-1'), b = encryptSecret('token-1')
  assert.ok(isEncrypted(a)); assert.notEqual(a, b); assert.ok(!a.includes('token-1')); assert.equal(decryptSecret(a), 'token-1'); assert.equal(decryptSecret(b), 'token-1')
})

test('een sleutel erbij of een tweede sleutel breekt niets wat al versleuteld is', () => {
  const totp = randomBytes(32).toString('base64')
  omgeving('eerste', undefined); const a = encryptSecret('waarde')
  omgeving('eerste', totp); assert.equal(decryptSecret(a), 'waarde')
})

test('niet te lezen is niet hetzelfde als leeg', () => {
  omgeving('eerste', undefined); const a = encryptSecret('waarde')
  omgeving(undefined, undefined); assert.equal(stil(() => decryptSecret(a)), ''); assert.equal(stil(() => isOnleesbaar(a)), true)
  omgeving('andere', undefined); assert.equal(stil(() => isOnleesbaar(a)), true)
  omgeving('eerste', undefined); assert.equal(isOnleesbaar(a), false)
})

test('een gewijzigde waarde wordt niet aanvaard', () => {
  omgeving('eerste', undefined); const d = encryptSecret('waarde').split(':'); d[3] = Buffer.from('iets anders').toString('base64')
  assert.equal(stil(() => decryptSecret(d.join(':'))), '')
})
