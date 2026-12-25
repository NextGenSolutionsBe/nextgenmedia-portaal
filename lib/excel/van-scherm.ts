import type { Werkmap } from '@/lib/excel/spec'

/**
 * De werkmap die een scherm uit zijn eigen, al geladen cijfers opbouwt, nagekeken voor de server er
 * een .xlsx van maakt. Gebruikt door /api/admin/export/xlsx (team) en /api/kantoor/export (partners).
 */
export const MAX_EXPORT_BYTES = 8 * 1024 * 1024
const MAX_BLADEN = 25
const MAX_RIJEN = 60_000

export function valideerWerkmap(w: unknown): Werkmap {
  if (!w || typeof w !== 'object') throw new Error('Geen werkmap meegegeven.')
  const m = w as Partial<Werkmap>
  if (!m.titel || typeof m.titel !== 'string') throw new Error('Titel ontbreekt.')
  if (!Array.isArray(m.bladen) || m.bladen.length === 0) throw new Error('Geen bladen om te exporteren.')
  if (m.bladen.length > MAX_BLADEN) throw new Error(`Te veel bladen (max ${MAX_BLADEN}).`)
  let rijen = 0
  for (const b of m.bladen) {
    if (!b || typeof b.naam !== 'string' || !Array.isArray(b.blokken)) throw new Error('Ongeldig blad.')
    for (const blok of b.blokken) {
      if (blok.soort === 'tabel') {
        if (!Array.isArray(blok.kolommen) || !Array.isArray(blok.rijen)) throw new Error('Ongeldige tabel.')
        rijen += blok.rijen.length
      }
    }
  }
  if (rijen > MAX_RIJEN) throw new Error(`Te veel rijen (${rijen}); maximaal ${MAX_RIJEN} per export.`)
  return { ...m, bestandsnaam: typeof m.bestandsnaam === 'string' && m.bestandsnaam ? m.bestandsnaam : 'NextGenMedia_Export' } as Werkmap
}
