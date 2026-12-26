/**
 * pdf.js maakt bij het laden al een DOMMatrix en haalt die in Node uit @napi-rs/canvas. Dat
 * zware pakket zit niet in de functies op Vercel, dus daar mislukte het laden altijd. Op de
 * server lezen we enkel tekst en lijnen en tekenen we nooit: deze kleine vervanger volstaat.
 * Altijd oproepen vóór de import van pdfjs-dist op de server.
 */
class KleineMatrix {
  a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
  // Enkel deze twee gebruikt de lezer zelf (kleine zwart-witbeeldjes).
  scaleSelf(x = 1, y = x) { this.a *= x; this.b *= x; this.c *= y; this.d *= y; return this }
  translateSelf(x = 0, y = 0) { this.e += this.a * x + this.c * y; this.f += this.b * x + this.d * y; return this }
}

export function zorgVoorPdfjsInNode(): void {
  const g = globalThis as Record<string, unknown>
  g.DOMMatrix ??= KleineMatrix
  g.Path2D ??= class {}
}
