/**
 * Een goedkeuring hoort bij wat de goedkeurder op zijn scherm zag. De aanvrager mag een
 * wachtende aanvraag nog aanpassen, en een scherm dat al open stond toont dan nog de oude
 * cijfers. Pure regels, getest in tests/aankoop-goedkeuring.test.ts.
 */
type Rij = Record<string, unknown>

const TEKST = ['title', 'supplier', 'description'] as const
const GETAL = ['amount_excl', 'vat_pct'] as const
/** Verandert een van deze velden, dan geldt een goedkeuring niet meer (zelfde velden als bij Aanpassen, met de versie). */
export const GOEDKEUR_VELDEN = ['version', 'amount_excl', 'vat_pct', 'title', 'supplier'] as const

const tekst = (v: unknown) => (v === null || v === undefined ? null : String(v))
const versie = (v: unknown) => Number(v ?? 1)

/** Wat de kaart meestuurt bij Goedkeuren. */
export function gezienVan(p: { version?: number | null; amount_excl: number | string; vat_pct: number | string; title: string; supplier?: string | null; description?: string | null }) {
  return { version: versie(p.version), amount_excl: Number(p.amount_excl), vat_pct: Number(p.vat_pct), title: p.title, supplier: p.supplier ?? null, description: p.description ?? null }
}

/** Is wat de goedkeurder zag nog precies wat er in de databank staat? Niets meegestuurd = nee. */
export function zagDezelfde(gezien: unknown, p: Rij): boolean {
  if (!gezien || typeof gezien !== 'object') return false
  const g = gezien as Rij
  return versie(g.version) === versie(p.version)
    && GETAL.every((k) => g[k] !== undefined && g[k] !== null && Number(g[k]) === Number(p[k]))
    && TEKST.every((k) => tekst(g[k]) === tekst(p[k]))
}

/** Zelfde inhoud waarvoor een goedkeuring telt? (twee lezingen van dezelfde aanvraag) */
export const zelfdeInhoud = (a: Rij, b: Rij): boolean => GOEDKEUR_VELDEN.every((k) => tekst(a[k]) === tekst(b[k]))
