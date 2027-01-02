// Opslagpaden uit een verzoek mogen nooit naar een andere map, bucket of een ander
// deel van Supabase springen (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/veilig-pad.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { isGewoonPad, padOnder, redenOnveiligAdres } from '../lib/veilig-pad'
import { veiligeFetch } from '../lib/supabase/admin-client'
import { valideerAntwoorden, padHoortBij as formulierPad, type Veld } from '../lib/formulieren/model'
import { padHoortBij as klantPad } from '../lib/client-uploads'
import { linksOf } from '../lib/personeel/invoer'
import { controleerBewijsInvoer } from '../lib/vesting-akkoord'

const U = '00000000-0000-4000-8000-000000000001'
// Elke schrijfwijze die fetch() als "een map terug" leest, en tekens die het pad afknippen.
const SPRONGEN = ['../x', 'a/../x', 'a/%2e%2e/x', 'a/%2E%2e/x', 'a/.%2e/x', 'a/%2e./x', 'a/./x', 'a/%2e/x', 'a\\..\\x', 'a/..', 'a/.\t./x', 'a/.\n./x', 'a/b#.pdf', 'a/b?c.pdf', 'a//b', '/a', 'a/', '', 'a/%252e%252e/x']

test('gewone paden mogen, sprongen in elke schrijfwijze niet', () => {
  for (const p of ['a', `${U}/${U}.pdf`, `bijlagen/${U}/${U}-Mail_van..klant.pdf`, 'verkoopfacturen/2027-0017.pdf', 'a/b c/(1).png', 'a/...x/y']) assert.equal(isGewoonPad(p), true, p)
  for (const p of SPRONGEN) assert.equal(isGewoonPad(p), false, JSON.stringify(p))
  for (const p of [null, undefined, 1, {}, ['a']]) assert.equal(isGewoonPad(p), false)
})

test('padOnder: enkel onder de eigen map', () => {
  assert.equal(padOnder(`${U}/sessies/x.pdf`, `${U}/sessies/`), true)
  assert.equal(padOnder(`${U}/identiteit/x.pdf`, `${U}/sessies/`), false)
  assert.equal(padOnder(`${U}/sessies/%2e%2e/identiteit/x.pdf`, `${U}/sessies/`), false)
  assert.equal(padOnder(`${U}/sessies/`, `${U}/sessies/`), false)
  assert.equal(padOnder(`${U}/sessiesX`, `${U}/sessies`), false) // een map zonder / is geen map
})

test('het adres: onze eigen verzoeken mogen, een vervormd pad nooit', () => {
  const S = 'https://voorbeeld.supabase.co'
  for (const a of [
    `${S}/rest/v1/clients?select=id%2Cnaam&or=%28a.eq.b%29&naam=eq...%2Fx%23%3F`, `${S}/auth/v1/admin/users/${U}`, `${S}/rest/v1/rpc/opslag_verbruik`,
    `${S}/storage/v1/object/sign/contracts/${U}/x.pdf`, `${S}/storage/v1/object/list/contracts`, `${S}/storage/v1/object/upload/sign/contracts/x.pdf?token=abc`,
    `${S}/storage/v1/render/image/authenticated/personeel/x.jpg?width=100`, `${S}/storage/v1/object/marketing/een naam.png`,
  ]) assert.equal(redenOnveiligAdres(a), null, a)
  for (const p of ['a/../../x', 'a/%2e%2e/x', 'a/.%2E/x', 'a\\..\\x', 'a#.pdf', 'a/.\t./x', 'a?b.pdf']) assert.notEqual(redenOnveiligAdres(`${S}/storage/v1/object/sign/contracts/${p}`), null, p)
})

/** De echte supabase-js met onze fetch ervoor; vertrekt er iets, dan staat het in `vertrokken`. */
function nepSupabase() {
  const vertrokken: string[] = []
  const echt = globalThis.fetch
  globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)
    vertrokken.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    return new Response(JSON.stringify({ signedURL: '/x?token=1', url: '/x?token=1', Key: 'x', Id: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const client = createClient('https://voorbeeld.supabase.co', 'geen-echte-sleutel', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: veiligeFetch } })
  return { client, vertrokken, herstel: () => { globalThis.fetch = echt } }
}

test('supabase-js zelf: een sprong vertrekt niet en geeft een gewone fout, een gewoon pad werkt', async () => {
  const { client, vertrokken, herstel } = nepSupabase()
  const log = console.error; console.error = () => {}
  try {
    const b = client.storage.from('formulier-bestanden')
    const boos = [`${U}/${U}/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/bucket/contracts/empty#.pdf`, '../../../../../rest/v1/user_roles#', '../contracts/x.pdf', 'a\\..\\..\\x.pdf']
    for (const p of boos) {
      assert.ok((await b.createSignedUrl(p, 60)).error, p)
      assert.ok((await b.upload(p, Buffer.from('{}'), { contentType: 'application/json' })).error, p)
      assert.ok((await b.download(p)).error, p)
      assert.ok((await b.createSignedUploadUrl(p)).error, p)
    }
    assert.deepEqual(vertrokken, [])
    const goed = await b.createSignedUrl(`${U}/${U}/${U}.pdf`, 60)
    assert.equal(goed.error, null)
    assert.deepEqual(vertrokken, [`POST /storage/v1/object/sign/formulier-bestanden/${U}/${U}/${U}.pdf`])
  } finally { console.error = log; herstel() }
})

test('publiek formulier: een geplant pad komt er niet door, een gewone upload wel', () => {
  const velden = [{ id: 'upload', type: 'bestand', label: 'Logo', verplicht: true }] as unknown as Veld[]
  const probeer = (pad: string) => valideerAntwoorden(velden, { upload: [{ pad, naam: 'logo.pdf', grootte: 10 }] }, { padPrefix: `${U}/${U}/` })
  assert.equal(probeer(`${U}/${U}/${U}.pdf`).ok, true)
  for (const p of [`${U}/${U}/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/bucket/contracts/empty#.pdf`, `${U}/${U}/%2e%2e/x.pdf`, `${U}/${U}/a?.pdf`, `${U}/${U}/..\\x.pdf`]) assert.equal(probeer(p).ok, false, p)
  assert.equal(formulierPad(`${U}/${U}/%2e%2e/x.pdf`, U, U), false)
})

test('klantupload, werkverslag en bewijsstuk: dezelfde regel', () => {
  assert.equal(klantPad(`${U}/x.pdf`, U), true)
  assert.equal(klantPad(`${U}/%2e%2e/ander/x.pdf`, U), false)
  assert.equal(linksOf([{ naam: 'x', pad: `${U}/sessies/x.pdf` }], `${U}/`).length, 1)
  assert.equal(linksOf([{ naam: 'x', pad: `${U}/%2e%2e/ander/x.pdf` }], `${U}/`).length, 0)
  assert.ok(controleerBewijsInvoer({ pad: `bewijs/${U}/x.pdf`, naam: 'x' }))
  assert.equal(controleerBewijsInvoer({ pad: `bewijs/${U}/..%5cx`, naam: 'x' }), null)
  assert.equal(controleerBewijsInvoer({ pad: `bewijs/${U}/%2e%2e\\x`, naam: 'x' }), null)
})
