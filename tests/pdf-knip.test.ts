// Een heel lang woord (een link) in een pdf: zelfde regels als vroeger, maar in milliseconden in
// plaats van minuten (de aankoopfacturen liepen erop vast, 24 dec 2026).
// Uitvoeren: npx tsx --test tests/pdf-knip.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { PDFDocument, StandardFonts } from 'pdf-lib'

const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const oud = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) { return req === 'server-only' || req.endsWith('/supabase/server') ? {} : oud.call(this, req, parent, isMain) }
/* eslint-disable @typescript-eslint/no-require-imports */
const { passendeTekens } = require('../lib/pdf-knip') as typeof import('../lib/pdf-knip')
const { maakMailPdf } = require('../lib/aankoopfacturen/mail-pdf') as typeof import('../lib/aankoopfacturen/mail-pdf')
const { wikkel } = require('../lib/shoot-document') as typeof import('../lib/shoot-document')
const { merkFonts } = require('../lib/pdf-merk') as typeof import('../lib/pdf-merk')
/* eslint-enable @typescript-eslint/no-require-imports */

const link = (n: number) => ('https://klik.voorbeeld.test/r?u=' + 'aZ09-_mW'.repeat(Math.ceil(n / 8))).slice(0, n)

/** Zo ging het vroeger: teken per teken inkorten. */
const tekenPerTeken = (woord: string, past: (s: string) => boolean) => { let n = woord.length; while (n > 1 && !past(woord.slice(0, n))) n--; return n }

test('zelfde plek om te knippen als teken per teken, voor elk lettertype', async () => {
  const pdf = await PDFDocument.create()
  const f = await merkFonts(pdf)
  for (const font of [f.font, f.vet, await pdf.embedFont(StandardFonts.Helvetica)]) for (const breedte of [1, 60, 483]) {
    const past = (s: string) => font.widthOfTextAtSize(s, 10) <= breedte
    assert.equal(passendeTekens(link(200), past), tekenPerTeken(link(200), past))
  }
  assert.equal(passendeTekens('x', () => false), 1)
  assert.equal(passendeTekens('abc', () => true), 3)
})

test('een link van 2000 tekens in het shootdocument: snel, en geen teken weg', async () => {
  const f = await merkFonts(await PDFDocument.create())
  const start = Date.now()
  const regels = wikkel(f.font, `Zie ${link(2000)} voor de map`, 10, 480)
  assert.ok(Date.now() - start < 5_000)
  assert.equal(regels.join('').replace(/ /g, ''), `Zie${link(2000)}voordemap`)
})

test('een mail vol losse letters: enkel meten wat nodig is', async () => {
  const { PDFFont } = await import('pdf-lib')
  const echt = PDFFont.prototype.widthOfTextAtSize
  let gemeten = 0
  PDFFont.prototype.widthOfTextAtSize = function (t: string, g: number) { gemeten += t.length; return echt.call(this, t, g) }
  try {
    await maakMailPdf({ onderwerp: 'Factuur', van: null, vanNaam: 'Winkel', aan: [], datum: '2026-12-24T10:00:00Z', tekst: 'i '.repeat(5_000) })
  } finally { PDFFont.prototype.widthOfTextAtSize = echt }
  // Elk woord opnieuw de hele regel meten was meer dan een miljoen tekens.
  assert.ok(gemeten < 400_000, `${gemeten} tekens gemeten`)
})

test('een mail met één woord van 40.000 tekens blokkeert de ronde niet', async () => {
  const start = Date.now()
  const pdf = await maakMailPdf({ onderwerp: 'Factuur', van: null, vanNaam: 'Winkel', aan: [], datum: '2026-12-24T10:00:00Z', tekst: link(40_000) })
  assert.ok(pdf.length > 1000)
  assert.ok(Date.now() - start < 30_000)
})
