/**
 * Een oud Excel-bestand (.xls, ook een .xls die eigenlijk een tabel uit een
 * webpagina is) lezen in de browser, met SheetJS. Het eerste werkblad, als
 * rijen tekst; een datum wordt JJJJ-MM-DD. Wordt pas geladen als iemand een
 * .xls kiest (dynamische import), zodat het de rest van de app niet zwaarder maakt.
 */
export async function leesXls(bestand: File): Promise<string[][]> {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(new Uint8Array(await bestand.arrayBuffer()), { type: 'array', cellDates: true, dense: true })
  const naam = wb.SheetNames[0]
  if (!naam) throw new Error('Er staat geen werkblad in dit bestand.')
  const rijen = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[naam], { header: 1, raw: true, defval: '', blankrows: false })
  return rijen.map((rij) => (Array.isArray(rij) ? rij : []).map(celTekst))
}

const p2 = (n: number) => String(n).padStart(2, '0')

/** Een cel als tekst: een datum als JJJJ-MM-DD (een halve dag erbij, zodat een tijdzone de dag niet verschuift), een getal zoals het is. */
export function celTekst(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return ''
    const d = new Date(v.getTime() + 12 * 3_600_000)
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
  }
  if (typeof v === 'number') return String(v)
  return String(v).trim()
}
