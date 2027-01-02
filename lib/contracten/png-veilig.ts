/**
 * Een handtekening is een kleine tekening uit een canvas (700 of 800 px breed). pdf-lib
 * pakt een PNG volledig uit, zonder limiet: een bestandje van enkele kB kan zo een beeld van
 * honderden megapixels vragen, of de lezer eindeloos laten draaien. Daarom kijken we de
 * opbouw na vóór er iets uitgepakt wordt. Puur, zonder Buffer (de module staat ook in de browser).
 */

const MAX_ZIJDE = 4000
const MAX_PIXELS = 4_000_000
const KANALEN: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

type Zlib = { inflateSync: (b: Uint8Array, o: { maxOutputLength: number }) => unknown }

/** zlib van Node, zonder import: in de browser bestaat het niet en valt enkel die ene controle weg. */
const zlib = (): Zlib | null => {
  const p = (globalThis as { process?: { getBuiltinModule?: (naam: string) => unknown } }).process
  return (p?.getBuiltinModule?.('zlib') as Zlib | undefined) ?? null
}

export function pngVeilig(base64: string): boolean {
  let s: string
  try { s = atob(base64) } catch { return false }
  if (!s.startsWith('\x89PNG\r\n\x1a\n')) return false
  const getal = (i: number) => ((s.charCodeAt(i) << 24) | (s.charCodeAt(i + 1) << 16) | (s.charCodeAt(i + 2) << 8) | s.charCodeAt(i + 3)) >>> 0
  let uitgepakt = 0
  let beeld = ''
  for (let o = 8, nr = 0; o + 12 <= s.length; nr++) {
    const lengte = getal(o)
    const soort = s.slice(o + 4, o + 8)
    const inhoud = o + 8
    // Een blok dat verder loopt dan het bestand laat de lezer miljarden keren draaien.
    if (inhoud + lengte + 4 > s.length) return false
    // Precies één IHDR, helemaal vooraan: bij meerdere neemt de lezer de laatste.
    if ((soort === 'IHDR') !== (nr === 0)) return false
    if (soort === 'IHDR') {
      const b = getal(inhoud), h = getal(inhoud + 4)
      const diepte = s.charCodeAt(inhoud + 8), kanalen = KANALEN[s.charCodeAt(inhoud + 9)]
      if (lengte !== 13 || !b || !h || b > MAX_ZIJDE || h > MAX_ZIJDE || b * h > MAX_PIXELS) return false
      if (!kanalen || ![1, 2, 4, 8, 16].includes(diepte) || s.charCodeAt(inhoud + 12) > 1) return false
      uitgepakt = (Math.ceil((b * kanalen * diepte) / 8) + 8) * h + 1024
    } else if (soort === 'acTL' || soort === 'fcTL' || soort === 'fdAT') {
      return false // een animatie: elk beeldje wordt apart uitgepakt
    } else if (soort === 'tEXt' || soort === 'iTXt') {
      // De lezer zoekt een nulteken en stopt niet op het einde van het bestand.
      const tekst = s.slice(inhoud, inhoud + lengte)
      if (!(soort === 'tEXt' ? /\0/ : /^[^\0]*\0[\s\S]{2}[^\0]*\0[^\0]*\0/).test(tekst)) return false
    } else if (soort === 'IDAT') {
      beeld += s.slice(inhoud, inhoud + lengte)
    } else if (soort === 'IEND') {
      return !!beeld && pakUit(beeld, uitgepakt)
    }
    o = inhoud + lengte + 4
  }
  return false
}

/** Een afgeknipte of kapotte stroom laat pdf-lib eindeloos draaien; zlib van Node weigert hem meteen. */
function pakUit(beeld: string, max: number): boolean {
  const z = zlib()
  if (!z) return true
  try { z.inflateSync(Uint8Array.from(beeld, (c) => c.charCodeAt(0)), { maxOutputLength: max }); return true } catch { return false }
}
