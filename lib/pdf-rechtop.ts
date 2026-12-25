import { concatTransformationMatrix, popGraphicsState, pushGraphicsState, type PDFPage } from 'pdf-lib'

type Kader = { x: number; y: number; width: number; height: number }

/** Het zichtbare deel van de pagina (linksonder en rechtsboven), zoals pdf.js het bepaalt. Een vreemd snijkader telt niet mee. */
function zichtbaar(pagina: PDFPage): [number, number, number, number] {
  const hoeken = (k: Kader): [number, number, number, number] => [Math.min(k.x, k.x + k.width), Math.min(k.y, k.y + k.height), Math.max(k.x, k.x + k.width), Math.max(k.y, k.y + k.height)]
  const blad = hoeken(pagina.getMediaBox())
  try {
    const snij = hoeken(pagina.getCropBox())
    const [x0, y0, x1, y1] = [Math.max(blad[0], snij[0]), Math.max(blad[1], snij[1]), Math.min(blad[2], snij[2]), Math.min(blad[3], snij[3])]
    return x1 > x0 && y1 > y0 ? [x0, y0, x1, y1] : blad
  } catch { return blad }
}

/**
 * Een pagina zoals ze op het scherm staat: rechtop en enkel het zichtbare deel. Daar kies je de plaats van een
 * handtekening of een veld, dus zo tekenen we ze er ook op, ook als de pagina in de pdf gedraaid of bijgesneden is.
 * Een gewone pagina komt gewoon zelf terug.
 */
export function rechtop(pagina: PDFPage): Pick<PDFPage, 'getSize' | 'drawText' | 'drawImage'> {
  const [x0, y0, x1, y1] = zichtbaar(pagina), { width, height } = pagina.getSize()
  const graden = pagina.getRotation().angle, draai = graden % 90 ? 0 : ((graden % 360) + 360) % 360
  if (!draai && !x0 && !y0 && x1 === width && y1 === height) return pagina
  // Van "vanaf linksonder zoals je ze ziet" naar de punten in de pdf zelf.
  const matrix = draai === 90 ? [0, 1, -1, 0, x1, y0] : draai === 180 ? [-1, 0, 0, -1, x1, y1] : draai === 270 ? [0, -1, 1, 0, x0, y1] : [1, 0, 0, 1, x0, y0]
  const teken = (doe: () => void) => {
    pagina.pushOperators(pushGraphicsState(), concatTransformationMatrix(...(matrix as [number, number, number, number, number, number])))
    doe()
    pagina.pushOperators(popGraphicsState())
  }
  return {
    getSize: () => (draai % 180 ? { width: y1 - y0, height: x1 - x0 } : { width: x1 - x0, height: y1 - y0 }),
    drawText: (tekst, o) => teken(() => pagina.drawText(tekst, o)),
    drawImage: (beeld, o) => teken(() => pagina.drawImage(beeld, o)),
  }
}
