import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { haalIpUitPdf, zonderIpInStream, zonderIpTekst } from '../lib/contracten/ip-weghalen'

const IP = '81.82.123.45'
let fouten = 0
async function test(naam: string, f: () => Promise<void> | void) {
  try { await f(); console.log(`ok  ${naam}`) } catch (e) { fouten++; console.error(`FOUT ${naam}\n`, e) }
}

/** Zoals app/api/sign/route.ts tekent, daarna een tegenhandtekening op een kopie. */
async function getekendePdf(maxWidth = 300): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const p1 = doc.addPage([595, 842])
  p1.drawText('Artikel 1. De opdracht', { x: 50, y: 780, size: 12, font })
  const p2 = doc.addPage([595, 842])
  p2.drawText('Bedrijfsnaam BV', { x: 60, y: 500, size: 9, font })
  p2.drawText(`Ondertekend door Sven Test · 3 december 2026 · IP: ${IP}`, { x: 60, y: 300, size: 7, font, color: rgb(0.4, 0.4, 0.4), maxWidth })
  const klant = await doc.save()
  const tweede = await PDFDocument.load(klant)
  const f2 = await tweede.embedFont(StandardFonts.Helvetica)
  tweede.getPages()[1].drawText('Ondertekend namens NextGen Agency BV', { x: 320, y: 300, size: 7, font: f2 })
  return tweede.save()
}

async function tekstVan(bytes: Uint8Array): Promise<string> {
  const { decodePDFRawStream, PDFRawStream, PDFArray, PDFRef, PDFName } = await import('pdf-lib')
  const doc = await PDFDocument.load(bytes)
  let uit = ''
  for (const p of doc.getPages()) {
    const c = p.node.get(PDFName.of('Contents'))
    const refs = c instanceof PDFArray ? c.asArray() : [c]
    for (const r of refs) {
      const s = r instanceof PDFRef ? doc.context.lookup(r) : r
      if (!(s instanceof PDFRawStream)) continue
      const inhoud = Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')
      for (const m of inhoud.matchAll(/<([0-9A-Fa-f]*)>/g)) uit += `${Buffer.from(m[1], 'hex').toString('latin1')}\n`
    }
  }
  return uit
}

async function main() {
  await test('regel zonder IP, de rest blijft', () => {
    assert.equal(zonderIpTekst(`Ondertekend door Sven · 3 december 2026 · IP: ${IP}`, IP), 'Ondertekend door Sven · 3 december 2026')
    assert.equal(zonderIpTekst('Ondertekend door Sven · 3 december 2026', IP), 'Ondertekend door Sven · 3 december 2026')
  })

  await test('gesplitste regel: IP: | adres', () => {
    const hex = (t: string) => Buffer.from(t, 'latin1').toString('hex').toUpperCase()
    const s = `BT\n<${hex('Ondertekend door Sven · 3 december 2026 · IP:')}> Tj\nT*\n<${hex(IP)}> Tj\nET`
    const r = zonderIpInStream(s, IP)
    assert.equal(r.weg, 2)
    assert.ok(!r.inhoud.includes(hex(IP)))
    assert.ok(r.inhoud.includes(hex('Ondertekend door Sven · 3 december 2026')))
  })

  await test('gesplitste regel: 2026 · | IP: adres', () => {
    const hex = (t: string) => Buffer.from(t, 'latin1').toString('hex').toUpperCase()
    const s = `<${hex('Ondertekend door Sven · 3 december 2026 ·')}> Tj T* <${hex(`IP: ${IP}`)}> Tj`
    const r = zonderIpInStream(s, IP)
    assert.equal(r.weg, 2)
    assert.equal(r.inhoud, `<${hex('Ondertekend door Sven · 3 december 2026')}> Tj T* <> Tj`)
  })

  await test('pdf: IP weg, naam, tekst en tegenhandtekening blijven', async () => {
    const pdf = await getekendePdf()
    assert.ok((await tekstVan(pdf)).includes(IP))
    const r = await haalIpUitPdf(pdf, IP, 'Sven Test')
    assert.ok(r.weg >= 1)
    assert.equal(r.ipNogErin, false)
    assert.equal(r.naamErin, true)
    assert.equal(r.paginas, 2)
    const tekst = await tekstVan(r.bytes)
    assert.ok(!tekst.includes(IP))
    assert.ok(tekst.includes('Ondertekend door Sven Test · 3 december 2026'))
    assert.ok(tekst.includes('Ondertekend namens NextGen Agency BV'))
    assert.ok(tekst.includes('Artikel 1. De opdracht'))
    assert.ok(tekst.includes('Bedrijfsnaam BV'))
  })

  await test('pdf: smalle handtekening (regel over twee lijnen)', async () => {
    const r = await haalIpUitPdf(await getekendePdf(120), IP, 'Sven Test')
    assert.ok(r.weg >= 1)
    assert.equal(r.ipNogErin, false)
    assert.ok(!(await tekstVan(r.bytes)).includes(IP))
  })

  await test('pdf zonder dat IP: byte voor byte dezelfde', async () => {
    const pdf = await getekendePdf()
    const r = await haalIpUitPdf(pdf, '10.0.0.1', 'Sven Test')
    assert.equal(r.weg, 0)
    assert.equal(r.bytes, pdf)
  })

  console.log(fouten ? `${fouten} fout(en)` : 'alles ok')
  if (fouten) process.exit(1)
}
main()
