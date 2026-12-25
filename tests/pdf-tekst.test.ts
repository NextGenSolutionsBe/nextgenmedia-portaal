// Tekst op een pdf: een naam blijft leesbaar en een nieuwe regel plakt geen woorden aan elkaar.
import test from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { kaleLetter, tekstVoorFont, tekstWinAnsi } from '../lib/pdf-tekst'
import { veilig, veiligeAlineas } from '../lib/shoot-document-model'

test('een letter met een teken dat het lettertype niet kent, wordt de gewone letter', () => {
  assert.equal(tekstWinAnsi('Yıldız Şahin en Łukasz Dvořák'), 'Yildiz Sahin en Lukasz Dvorák')
  assert.equal(veilig('Yıldız Şahin en Łukasz Dvořák'), 'Yildiz Sahin en Lukasz Dvorák')
  assert.equal(kaleLetter('😀'), '')
  assert.equal(kaleLetter('a'), '')
})

test('wat het lettertype kent, blijft exact', () => {
  const zelfde = 'D’Hondt – “Café” € 1.250, 100 % … é è ë ç ß ø æ œ š ž •'
  assert.equal(tekstWinAnsi(zelfde), zelfde)
  assert.equal(veilig('D’Hondt – “Café” € 1.250 … é'), 'D’Hondt – “Café” € 1.250 … é')
})

test('een nieuwe regel of tab wordt een spatie, of een nieuwe alinea waar de pdf afbreekt', () => {
  assert.equal(veilig('Regel een\nRegel twee\r\n\tdrie'), 'Regel een Regel twee drie')
  assert.equal(veiligeAlineas('Regel een\r\nRegel 😀 twee\n\nslot'), 'Regel een\nRegel twee\n\nslot')
  assert.equal(tekstWinAnsi('Regel een\r\nRegel twee'), 'Regel een Regel twee')
})

test('emoji, ander schrift en onzichtbare tekens laten een pdf nooit mislukken', async () => {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (const t of ['👍🏽 klaar 🇧🇪', 'مرحبا 你好 Привет', 'C1 \u0085\u009f\u007f x', 'Nul \u0000 \u200b\u200d\ufeff x', 'half \ud83d x', '\u202eomgekeerd', '\u2028 lijn \u2029', '']) {
    for (const uit of [tekstWinAnsi(t), veilig(t), tekstVoorFont(font, t), veiligeAlineas(t)]) font.widthOfTextAtSize(uit.replace(/[\n\r\u0085\u2028\u2029]/g, ' '), 10)
  }
  // Elk teken dat we als bekend beschouwen, kent Helvetica ook echt.
  for (let c = 0x20; c <= 0xffff; c++) {
    const t = String.fromCharCode(c)
    if (c >= 0xd800 && c <= 0xdfff) continue
    font.encodeText(tekstWinAnsi(t))
  }
})
