// pdf.js op de server zonder @napi-rs/canvas, zoals op Vercel: vroeger "DOMMatrix is not defined",
// waardoor contractvelden nooit op de lijnen kwamen (25 dec 2026).
// Uitvoeren: npx tsx --test tests/pdfjs-zonder-canvas.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { PDFDocument, StandardFonts } from 'pdf-lib'

const M = Module as any
const laad = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req.startsWith('@napi-rs/')) throw new Error(`Cannot find module '${req}'`)
  return laad.call(this, req, ...rest)
}
const { vormenVanPdf } = require('../lib/contracten/velden-uitlijnen-server') as typeof import('../lib/contracten/velden-uitlijnen-server')
const { extractText } = require('../lib/tekst-extract') as typeof import('../lib/tekst-extract')

test('lijnen en tekst lezen lukt zonder het canvaspakket', async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const p = pdf.addPage([595, 842])
  p.drawText('Naam van de klant die dit contract ondertekent:', { x: 50, y: 700, size: 10, font })
  p.drawLine({ start: { x: 300, y: 698 }, end: { x: 500, y: 698 }, thickness: 0.6 })
  const bytes = await pdf.save()
  const [v] = await vormenVanPdf(bytes, [1])
  assert.equal(v.lijnen.length, 1)
  assert.equal(v.teksten.length, 1)
  const t = await extractText('contract.pdf', bytes)
  assert.equal(t.status, 'ok')
  assert.match(t.tekst, /Naam van de klant/)
})
