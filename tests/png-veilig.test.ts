// Een handtekening mag de server niet laten vastlopen: te grote, dubbele of kapotte PNG's
// worden geweigerd vóór pdf-lib ze uitpakt (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/png-veilig.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { pngVeilig } from '../lib/contracten/png-veilig'
import { leesHandtekening } from '../lib/contracten/tegenhandtekening'

const blok = (soort: string, inhoud: Uint8Array) => {
  const lengte = Buffer.alloc(4); lengte.writeUInt32BE(inhoud.length)
  const kern = Buffer.concat([Buffer.from(soort, 'latin1'), inhoud])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(kern) >>> 0)
  return Buffer.concat([lengte, kern, crc])
}
const ihdr = (b: number, h: number, diepte = 8, kleur = 6) => { const d = Buffer.alloc(13); d.writeUInt32BE(b, 0); d.writeUInt32BE(h, 4); d[8] = diepte; d[9] = kleur; return blok('IHDR', d) }
const beeld = (b: number, h: number) => deflateSync(Buffer.from(Array.from({ length: (b * 4 + 1) * h }, (_, i) => (i % (b * 4 + 1) === 0 ? 0 : (i * i * 31) % 251))))
const KOP = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const EIND = blok('IEND', Buffer.alloc(0))
const png = (...delen: Uint8Array[]) => Buffer.concat([KOP, ...delen]).toString('base64')
const gewoon = png(ihdr(80, 22), blok('IDAT', beeld(80, 22)), EIND)

test('een gewone handtekening gaat door, ook met extra gegevens van de browser', () => {
  assert.equal(pngVeilig(gewoon), true)
  assert.equal(pngVeilig(png(ihdr(80, 22), blok('sRGB', Buffer.from([0])), blok('tEXt', Buffer.from('Software\0x', 'latin1')), blok('iTXt', Buffer.from('XML:com.adobe.xmp\0\0\0\0\0<x/>', 'latin1')), blok('IDAT', beeld(80, 22)), EIND)), true)
  const heel = beeld(80, 22)
  assert.equal(pngVeilig(png(ihdr(80, 22), blok('IDAT', heel.subarray(0, 40)), blok('IDAT', heel.subarray(40)), EIND)), true, 'beeld in stukken')
  assert.deepEqual(leesHandtekening(`data:image/png;base64,${gewoon}`), { ok: true, base64: gewoon })
  assert.equal(pngVeilig(readFileSync('public/merk/ngm/logo-pdf.png').toString('base64')), true, 'een echt bestand')
})

test('te groot, dubbele kop of animatie: geweigerd', () => {
  const klein = blok('IDAT', beeld(4, 4))
  for (const [b, h] of [[12000, 12000], [4001, 10], [3000, 3000], [0, 10]]) assert.equal(pngVeilig(png(ihdr(b, h), klein, EIND)), false, `${b}x${h}`)
  assert.equal(pngVeilig(png(ihdr(4, 4), ihdr(6000, 6000), klein, EIND)), false, 'tweede IHDR')
  assert.equal(pngVeilig(png(ihdr(4, 4, 255), klein, EIND)), false, 'onmogelijke kleurdiepte')
  assert.equal(pngVeilig(png(ihdr(4, 4), blok('acTL', Buffer.alloc(8)), klein, EIND)), false)
  assert.equal(leesHandtekening(`data:image/png;base64,${png(ihdr(12000, 12000), blok('IDAT', beeld(80, 22)), EIND)}`).ok, false)
})

test('wat de lezer eindeloos laat draaien: geweigerd', () => {
  const vol = beeld(80, 22)
  assert.equal(pngVeilig(png(ihdr(80, 22), blok('IDAT', vol.subarray(0, vol.length >> 1)), EIND)), false, 'afgeknipte stroom')
  assert.equal(pngVeilig(png(ihdr(4, 4), blok('IDAT', deflateSync(Buffer.alloc(5_000_000))), EIND)), false, 'veel meer beeld dan aangegeven')
  assert.equal(pngVeilig(png(ihdr(80, 22), blok('IDAT', vol))), false, 'geen einde')
  const lang = blok('IDAT', vol); lang.writeUInt32BE(0xfffffff0, 0)
  assert.equal(pngVeilig(png(ihdr(80, 22), lang, EIND)), false, 'blok voorbij het einde')
  assert.equal(pngVeilig(png(ihdr(80, 22), blok('iTXt', Buffer.from('abc')), blok('IDAT', vol), EIND)), false, 'tekst zonder nulteken')
  assert.equal(pngVeilig('A'.repeat(800)), false)
  assert.equal(pngVeilig('<geen base64>'), false)
})
