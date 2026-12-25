// Een hapering van de databank is geen "deze link bestaat niet" (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/storing-geen-404.test.ts
import { nepDatabank } from './hulp-nepdatabank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { rijOfFout } from '../lib/leesfout'

const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, laad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  return req === 'react' ? { ...(laad.call(this, req, ...rest) as object), cache: (f: unknown) => f } : laad.call(this, req, ...rest)
}

const TOKEN = 'a'.repeat(43)

test('niet gevonden of geen id is null, een storing is een fout', () => {
  assert.equal(rijOfFout({ data: null, error: null }), null)
  assert.equal(rijOfFout({ data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid: "onzin"' } }), null)
  assert.equal(rijOfFout({ data: null, error: { code: '42P01', message: 'relation "x" does not exist' } }), null)
  assert.deepEqual(rijOfFout({ data: { id: 1 }, error: null }), { id: 1 })
  assert.throws(() => rijOfFout({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }), /timeout/)
})

test('elke persoonlijke link: onbekend geeft null, een storing geeft een fout', async () => {
  const lezers: Record<string, (db: never) => Promise<unknown>> = {
    offerte: async (db) => (await import('../lib/offertes-server')).offerteVanToken(db, TOKEN),
    factuur: async (db) => (await import('../lib/facturen/factuur-mail-server')).leesFactuurLink(db, TOKEN),
    rapport: async (db) => (await import('../lib/ngs/rapport-link-server')).rapportVanToken(db, TOKEN),
    shoot: async (db) => (await import('../lib/shoots/server')).vindLink(db, TOKEN),
    document: async (db) => (await import('../lib/algemene-contracten/server')).vindLink(db, TOKEN),
    afspraak: async (db) => (await import('../lib/bellijsten/afspraak-server')).linkVoorToken(db, TOKEN),
  }
  for (const [naam, lees] of Object.entries(lezers)) {
    const db = nepDatabank({})
    assert.equal(await lees(db as never), null, naam)
    db.fout = () => 'canceling statement due to statement timeout'
    await assert.rejects(lees(db as never), /timeout/, naam)
  }
})

test('de shoot of het contract achter een geldige link: weg is null, niet te lezen is een fout', async () => {
  const later = new Date(Date.now() + 86_400_000).toISOString(), { createHash } = await import('node:crypto')
  const hash = (soort: string) => createHash('sha256').update(`${soort}:${TOKEN}`).digest('hex')
  const db = nepDatabank({
    shoot_links: [{ id: 'l1', shoot_id: '10000000-0000-4000-8000-000000000001', token_hash: hash('shoot-link'), verloopt_op: later }],
    algemene_contract_links: [{ id: 'l2', contract_id: 'c1', token_hash: hash('ac-link'), verloopt_op: later }],
  })
  const { vindLink: shoot } = await import('../lib/shoots/server'), { vindLink: document } = await import('../lib/algemene-contracten/server')
  assert.equal(await shoot(db as never, TOKEN), null); assert.equal(await document(db as never, TOKEN), null)
  db.fout = (t) => (t === 'shoot_briefings' || t === 'algemene_contracten' ? 'statement timeout' : undefined)
  await assert.rejects(shoot(db as never, TOKEN), /timeout/); await assert.rejects(document(db as never, TOKEN), /timeout/)
})

test('schoof de shoot op, dan werkt de link uit de mail tot twee weken na de nieuwe datum', async () => {
  const { createHash } = await import('node:crypto'), { vindLink } = await import('../lib/shoots/server')
  const dag = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const link = { id: 'l1', shoot_id: '10000000-0000-4000-8000-000000000001', email: null, naam: null, token_hash: createHash('sha256').update(`shoot-link:${TOKEN}`).digest('hex'), verloopt_op: `${dag(-1)}T23:59:00.000Z` }
  const werkt = async (datum: string | null) => !!(await vindLink(nepDatabank({ shoot_links: [link], shoot_briefings: [{ id: link.shoot_id, client_id: 'k1', shoot_date: datum, title: 'Shoot', status: 'gepland' }], clients: [{ id: 'k1', company_name: 'Voorbeeld' }] }) as never, TOKEN))
  assert.deepEqual([await werkt(dag(30)), await werkt(dag(-10)), await werkt(dag(-20)), await werkt(null)], [true, true, false, false])
})
