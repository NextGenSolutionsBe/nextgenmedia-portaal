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

test('zonder BLOG_ENC_KEY (of leeg, zoals in productie) versleutelt de sleutel uit TOTP_ENC_KEY', () => {
  const totp = randomBytes(32).toString('base64')
  for (const blog of [undefined, '']) {
    omgeving(blog, totp); const a = encryptSecret('token-2')
    assert.ok(isEncrypted(a)); assert.ok(!a.includes('token-2')); assert.equal(decryptSecret(a), 'token-2')
    omgeving(blog, randomBytes(32).toString('base64')); assert.equal(stil(() => isOnleesbaar(a)), true)
  }
  omgeving(undefined, undefined); assert.equal(encryptSecret('x'), 'plain:x', 'zonder sleutel (lokaal, preview) blijft alles werken')
})

test('wat nog leesbaar bewaard staat, wordt één keer omgezet', async () => {
  const { versleutelRest } = require('../lib/versleutel-rest-server') as typeof import('../lib/versleutel-rest-server')
  const db: Record<string, Record<string, string | null>[]> = {
    sales_calendar_connections: [{ id: 'a', refresh_token: 'plain:geheim-1' }, { id: 'b', refresh_token: null }, { id: 'c', refresh_token: 'plain:geheim-2' }],
    clients: [{ id: 'k', framer_api_key: 'plain:sleutel' }, { id: 'oud', framer_api_key: 'sleutel-zonder-voorvoegsel' }, { id: 'leeg', framer_api_key: '' }],
    personeel_gevoelig: [{ personeel_id: 'p', rijksregisternummer_enc: 'plain:1', iban_enc: 'plain:2' }],
  }
  let tussendoor: (() => void) | null = null
  const admin = { from: (naam: string) => {
    if (naam === 'lead_bronnen') { const stuk = { select: () => stuk, not: () => stuk, neq: () => stuk, limit: async () => ({ data: null, error: { message: 'even niet' } }) }; return stuk }
    const rijen = db[naam] ?? [], filters: ((r: Record<string, string | null>) => boolean)[] = []
    let patch: Record<string, string> | null = null
    const klaar = () => {
      if (patch) tussendoor?.()
      const r = rijen.filter((x) => filters.every((f) => f(x)))
      if (patch) r.forEach((x) => Object.assign(x, patch))
      return { data: r.map((x) => ({ ...x })), error: null }
    }
    const q = {
      select: () => q, update: (p: Record<string, string>) => { patch = p; return q }, limit: async () => klaar(),
      eq: (k: string, v: string) => { filters.push((r) => r[k] === v); return q },
      // Zoals Postgres: een lege kolom (null) valt bij beide filters weg.
      not: (k: string, _op: string, v: string) => { filters.push((r) => r[k] !== null && !String(r[k]).startsWith(v.slice(0, -1))); return q },
      neq: (k: string, v: string) => { filters.push((r) => r[k] !== null && r[k] !== v); return q },
      then: (ok: (x: unknown) => unknown) => Promise.resolve(klaar()).then(ok),
    }
    return q
  } }
  const voor = JSON.stringify(db)
  omgeving(undefined, undefined)
  await versleutelRest(admin); assert.equal(JSON.stringify(db), voor, 'zonder sleutel verandert er niets')

  omgeving('', randomBytes(32).toString('base64'))
  // Tussen lezen en schrijven legt iemand de koppeling van c opnieuw: die nieuwe waarde blijft staan.
  const nieuw = encryptSecret('net-gekoppeld')
  tussendoor = () => { db.sales_calendar_connections[2].refresh_token = nieuw }
  const r = await versleutelRest(admin)
  assert.equal(r.mislukt, 1)
  assert.equal(decryptSecret(db.sales_calendar_connections[0].refresh_token), 'geheim-1'); assert.ok(isEncrypted(db.sales_calendar_connections[0].refresh_token))
  assert.equal(db.sales_calendar_connections[1].refresh_token, null); assert.equal(db.sales_calendar_connections[2].refresh_token, nieuw)
  assert.equal(decryptSecret(db.clients[0].framer_api_key), 'sleutel')
  assert.ok(isEncrypted(db.clients[1].framer_api_key), 'ook wat zonder voorvoegsel bewaard stond')
  assert.equal(decryptSecret(db.clients[1].framer_api_key), 'sleutel-zonder-voorvoegsel'); assert.equal(db.clients[2].framer_api_key, '')
  assert.equal(decryptSecret(db.personeel_gevoelig[0].rijksregisternummer_enc), '1'); assert.equal(decryptSecret(db.personeel_gevoelig[0].iban_enc), '2')
  const na = JSON.stringify(db); tussendoor = null
  assert.equal((await versleutelRest(admin)).omgezet, 0); assert.equal(JSON.stringify(db), na)
})
