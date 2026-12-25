import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import Module from 'node:module'
import { deflateRawSync } from 'node:zlib'
import { readSheet, readSharedStrings, stukkenTussen } from '../lib/xlsx-kern'
import { telefoonsInHtml, zonderTags } from '../lib/sales/lead-kwaliteit'
import { controleerSite } from '../lib/sales/site-controle'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oudLaden = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { return req === 'server-only' ? {} : oudLaden.call(this, req, parent, isMain) }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readZip, writeZip } = require('../lib/zip') as typeof import('../lib/zip')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { extractText } = require('../lib/tekst-extract') as typeof import('../lib/tekst-extract')

const snel = (fn: () => void, ms = 1500) => { const t = Date.now(); fn(); assert.ok(Date.now() - t < ms, `duurde ${Date.now() - t} ms`) }

/** Een ZIP waarvan elk onderdeel naar dezelfde ingepakte nullen wijst. */
function bom(delen: number, mb: number): Buffer {
  const data = deflateRawSync(Buffer.alloc(mb * 1024 * 1024))
  const lokaal = Buffer.alloc(30); lokaal.writeUInt32LE(0x04034b50, 0)
  const cd: Buffer[] = []
  for (let i = 0; i < delen; i++) {
    const naam = Buffer.from(`d${i}`)
    const k = Buffer.alloc(46); k.writeUInt32LE(0x02014b50, 0); k.writeUInt16LE(8, 10); k.writeUInt32LE(data.length, 20); k.writeUInt16LE(naam.length, 28)
    cd.push(k, naam)
  }
  const c = Buffer.concat(cd)
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(delen, 8); e.writeUInt16LE(delen, 10); e.writeUInt32LE(c.length, 12); e.writeUInt32LE(30 + data.length, 16)
  return Buffer.concat([lokaal, data, c, e])
}

test('zip: een gewoon bestand leest zoals altijd', () => {
  const m = readZip(writeZip([{ name: 'a.txt', data: 'hallo' }, { name: 'b/c.xml', data: '<x/>' }]))
  assert.deepEqual([...m].map(([n, d]) => [n, d.toString()]), [['a.txt', 'hallo'], ['b/c.xml', '<x/>']])
})

test('zip: uitgepakt te groot of te veel onderdelen wordt geweigerd', () => {
  assert.throws(() => readZip(bom(5, 50)), /uitgepakt te groot/)
  assert.throws(() => readZip(bom(5001, 0)), /te veel onderdelen/)
  assert.equal(readZip(bom(1, 101)).size, 0, 'één reusachtig onderdeel telt als onleesbaar')
})

test('xlsx: lege cellen met opmaak, verborgen rijen, teksten en soorten', () => {
  const shared = readSharedStrings('<sst><si><t>Naam</t></si><si><r><t>Bakkerij </t></r><r><t xml:space="preserve">Jansen &amp; zoon</t></r></si></sst>')
  assert.deepEqual(shared, ['Naam', 'Bakkerij Jansen & zoon'])
  const xml = '<cols><col min="1"/></cols><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="3"/><c r="C1" t="inlineStr"><is><t>Tel</t></is></c></row>'
    + '<row r="2" ht="15"/>'
    + '<row r="3" hidden="1"><c r="A3" t="s"><v>1</v></c><c r="D3"><v>12.5</v></c></row>'
    + '<row r="4"><c r="A4" t="b"><v>1</v></c><c/><c r="C4" t="str"><f>A1</f><v>x</v></c></row></sheetData>'
  assert.deepEqual(readSheet(xml, shared), [
    { cellen: ['Naam', '', 'Tel'], verborgen: false },
    { cellen: [], verborgen: false },
    { cellen: ['Bakkerij Jansen & zoon', '', '', '12.5'], verborgen: true },
    { cellen: ['waar', '', 'x'], verborgen: false },
  ])
})

test('xlsx: rijen, cellen en teksten die nooit sluiten, blijven snel', () => {
  snel(() => assert.deepEqual(readSheet('<row>'.repeat(200_000), []), []))
  snel(() => readSheet(`<row>${'<c>'.repeat(200_000)}</row>`, []))
  snel(() => readSheet(`<row><c>${'<v>'.repeat(200_000)}</c></row>`, []))
  snel(() => readSharedStrings('<si>'.repeat(200_000)))
  snel(() => stukkenTussen('<w:p >'.repeat(200_000), /<w:p[ >]/, '</w:p>'))
})

test('xlsx: duizenden rijen met enkel de laatste kolom vullen het geheugen niet', () => {
  assert.throws(() => readSheet('<row><c r="XFD1"><v>1</v></c></row>'.repeat(2000), []), /te groot/)
})

test('website: scripts en stijlen weg, telefoon blijft', () => {
  assert.equal(zonderTags('a<SCRIPT>var x="<b>"</Script>b<style>p{}</style><p class="x">c</p><>d < e'), 'a b  c <>d < e')
  assert.deepEqual([...telefoonsInHtml('<script>0470 11 22 33</script><p>Bel <b>011 22 33 44</b></p>')], ['11223344'])
})

test('website: tags die nooit sluiten, blijven snel', () => {
  snel(() => telefoonsInHtml('<script'.repeat(200_000)))
  snel(() => telefoonsInHtml('<style>'.repeat(200_000)))
  snel(() => zonderTags('<'.repeat(1_000_000)))
})

test('website: een adres op ons eigen netwerk wordt nooit opgehaald', async () => {
  let gevraagd = 0
  const s = createServer((_req, res) => { gevraagd++; res.end('<p>011 22 33 44</p>') })
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  const poort = (s.address() as { port: number }).port
  const r = await controleerSite(`http://127.0.0.1:${poort}`, 'Jansen', 'jansen.test', ['11223344'], 3000)
  s.close()
  assert.equal(gevraagd, 0)
  assert.equal(r.bereikbaar, false)
})

test('docx: alinea\'s en tabellen lezen zoals altijd', async () => {
  const xml = '<w:body><w:p><w:r><w:t>Bestek voor de nieuwe website van de klant</w:t></w:r></w:p>'
    + '<w:tbl><w:tblPr/><w:tr ><w:tc><w:p><w:r><w:t xml:space="preserve">Post </w:t></w:r><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>€ 5 &amp; btw</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
    + '<w:p w:rsid="1"><w:r><w:t>Einde</w:t></w:r></w:p></w:body>'
  const r = await extractText('a.docx', writeZip([{ name: 'word/document.xml', data: xml }]))
  assert.equal(r.tekst, 'Bestek voor de nieuwe website van de klant\nPost 1 | € 5 & btw\nEinde')
})
