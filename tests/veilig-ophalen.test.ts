// Adressen van buiten ophalen en exact zoeken met ilike (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/veilig-ophalen.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { isPubliekIp, controleerAdres, veiligOphalen, leesTekst } from '../lib/veilig-ophalen'
import { ilikeExact, zelfdeTekst, ilikeBevat } from '../lib/ilike'

test('enkel publieke IP-adressen', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPubliekIp(ip), true, ip)
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1%eth0', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '[::1]', '64:ff9b::7f00:1', 'geen ip', '']) assert.equal(isPubliekIp(ip), false, ip)
})

const publiek = async () => [{ address: '93.184.216.34' }]
test('controleerAdres: protocol, login, elk adres erachter', async () => {
  assert.equal((await controleerAdres('https://site.example/pad?q=1', { zoek: publiek })).href, 'https://site.example/pad?q=1')
  for (const a of ['ftp://site.example', 'file:///etc/passwd', 'https://jan:geheim@site.example/', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/', 'https://169.254.169.254/latest']) await assert.rejects(controleerAdres(a, { zoek: publiek }), undefined, a)
  await assert.rejects(controleerAdres('http://site.example', { enkelHttps: true, zoek: publiek }))
  await assert.rejects(controleerAdres('https://intern.example', { zoek: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }] }), undefined, 'een van de adressen is intern')
  await assert.rejects(controleerAdres('https://leeg.example', { zoek: async () => [] }))
  await assert.rejects(controleerAdres('https://localhost./'), undefined, 'localhost met een punt erachter')
})

test('veiligOphalen: een doorverwijzing naar de eigen machine wordt niet gevolgd', async () => {
  let geraakt = 0
  const s = http.createServer((q, a) => { geraakt++; a.end('intern') }).listen(0, '127.0.0.1')
  await new Promise((r) => s.once('listening', r))
  const poort = (s.address() as AddressInfo).port
  const echt = globalThis.fetch
  globalThis.fetch = (async (u: URL | string) => String(u).startsWith('https://site.example') ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${poort}/` } }) : echt(u as string)) as typeof fetch
  try { await assert.rejects(veiligOphalen('https://site.example/', {}, { zoek: publiek })) } finally { globalThis.fetch = echt; s.close() }
  assert.equal(geraakt, 0)
})

test('veiligOphalen: gewone doorverwijzingen (ook relatief) werken, eindeloos niet', async () => {
  const echt = globalThis.fetch, gezien: string[] = []
  globalThis.fetch = (async (u: URL | string) => { gezien.push(String(u)); return gezien.length === 1 ? new Response(null, { status: 301, headers: { location: 'https://www.site.example/' } }) : gezien.length === 2 ? new Response(null, { status: 307, headers: { location: '/nl' } }) : new Response('welkom') }) as typeof fetch
  try {
    const r = await veiligOphalen('https://site.example/', {}, { zoek: publiek })
    assert.equal(await leesTekst(r), 'welkom'); assert.deepEqual(gezien, ['https://site.example/', 'https://www.site.example/', 'https://www.site.example/nl'])
    globalThis.fetch = (async () => new Response(null, { status: 302, headers: { location: '/lus' } })) as typeof fetch
    await assert.rejects(veiligOphalen('https://site.example/', {}, { zoek: publiek }), /doorverwijzingen/)
  } finally { globalThis.fetch = echt }
})

test('leesTekst stopt bij het maximum', async () => {
  const eindeloos = new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1000).fill(97)) } }))
  assert.equal((await leesTekst(eindeloos, 2500)).length, 2500)
  assert.equal(await leesTekst(new Response(null)), '')
})

test('ilike: exact zoeken zonder jokers, en zoektermen die geen voorwaarden toevoegen', () => {
  assert.equal(ilikeExact(' jan_p%x*@site.be '), 'jan\\_p\\%x_@site.be')
  assert.ok(zelfdeTekst('Jan@Site.be ', 'jan@site.be')); assert.ok(!zelfdeTekst('jan.p@site.be', 'jan_p@site.be')); assert.ok(!zelfdeTekst('', '')); assert.ok(!zelfdeTekst(null, undefined))
  assert.equal(ilikeBevat('bakker'), '"%bakker%"')
  assert.equal(ilikeBevat('a,status.eq.x)'), '"%a,status.eq.x)%"')
  assert.equal(ilikeBevat('50%"'), '"%50\\\\%\\"%"')
})
