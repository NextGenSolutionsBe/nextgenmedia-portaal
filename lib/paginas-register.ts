// De pagina's die deze gebruiker mag openen, zoals de zijbalk ze kent (rechten, rol, eigen keuzes), voor Cmd/Ctrl+K.
// Eén bron: de zijbalk zet ze hier, het zoekvenster leest ze. Recent geopende dingen blijven in deze browser.

export type Pagina = { href: string; label: string; sectie?: string }
let paginas: Pagina[] = []
export const zetPaginas = (l: Pagina[]) => { paginas = l }
export const lijstPaginas = (): Pagina[] => paginas

const kaal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** Verdraagt één letter te veel, te weinig, verkeerd of omgewisseld. */
function bijna(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0; while (i < a.length && a[i] === b[i]) i++
  if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)) return true
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
}

/** Hoe goed past een pagina bij wat getypt werd? 0 = niet. */
export function past(p: Pagina, vraag: string): number {
  const v = kaal(vraag), l = kaal(p.label)
  if (!v) return 0
  if (l === v) return 6
  if (l.startsWith(v)) return 5
  const woorden = l.split(' ')
  if (woorden.some((w) => w.startsWith(v))) return 4
  if (v.length >= 3 && l.includes(v)) return 3
  if (v.length >= 4 && woorden.some((w) => bijna(w, v) || (w.length > v.length && bijna(w.slice(0, v.length), v)))) return 2
  return v.length >= 3 && kaal(p.sectie ?? '').startsWith(v) ? 1 : 0
}

export const zoekPaginas = (l: Pagina[], vraag: string, max = 6): Pagina[] =>
  l.map((p) => [p, past(p, vraag)] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, max).map(([p]) => p)

export type Recent = { href: string; titel: string; label: string }
const SLEUTEL = 'ngm-recent', MAX = 6
export function leesRecent(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(SLEUTEL) ?? '[]')
    return Array.isArray(v) ? v.filter((r): r is Recent => !!r && typeof r.href === 'string' && r.href.startsWith('/') && !r.href.startsWith('//') && typeof r.titel === 'string').slice(0, MAX) : []
  } catch { return [] }
}
export function bewaarRecent(r: Recent) {
  try { localStorage.setItem(SLEUTEL, JSON.stringify([r, ...leesRecent().filter((x) => x.href !== r.href)].slice(0, MAX))) } catch { /* geen opslag */ }
}
/** Bij het uitloggen: de volgende op deze computer hoort niet te zien wat jij opende. */
export const wisRecent = () => { try { localStorage.removeItem(SLEUTEL) } catch { /* geen opslag */ } }
