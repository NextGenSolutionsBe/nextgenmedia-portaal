// Factuurnummers — pure module (client-safe, getest in tests/factuurnummer.test.ts).
//
// Bram maakt de factuur in het externe facturatiesysteem en zet het nummer
// hier op het item ("extern factuurnummer"). De nummers lopen per jaar door:
// 2026-123, 2026-124 … en vanaf 1 januari 2027-001. De app stelt het volgende
// nummer zelf voor (hoogste nummer van dit jaar + 1); een startnummer in de
// instellingen gaat voor als de reeks buiten de app hoger staat.
//
// Sinds 10 dec 2026 factureren we met de BV, met een eigen reeks (2027-0017,
// 2027-0018 …). Ligt het jaar van het startnummer vóór op de kalender, dan
// loopt de app in die reeks verder (`reeksJaar`), en het aantal cijfers van
// het startnummer blijft (vier cijfers blijven vier cijfers).

export const FACTUURNUMMER = /^(\d{4})-(\d{1,6})$/

/** "2026-0074" en "2026-74" zijn hetzelfde nummer; onzin geeft null. */
export function leesFactuurnummer(v: unknown): { jaar: number; volgnr: number } | null {
  const m = String(v ?? '').trim().match(FACTUURNUMMER)
  if (!m) return null
  const jaar = Number(m[1]), volgnr = Number(m[2])
  return jaar >= 2000 && jaar <= 2999 && volgnr >= 1 ? { jaar, volgnr } : null
}

/** Volgnummer altijd minstens drie cijfers (of `breedte`): 2027-001, 2026-124, 2026-1000, 2027-0017. */
export const maakFactuurnummer = (jaar: number, volgnr: number, breedte = 3): string => `${jaar}-${String(volgnr).padStart(Math.max(3, breedte), '0')}`

/** Hoeveel cijfers het volgnummer heeft zoals het geschreven is ("2027-0017" = 4); onzin = 0. */
export function breedteVan(v: unknown): number {
  const m = String(v ?? '').trim().match(FACTUURNUMMER)
  return m && leesFactuurnummer(v) ? m[2].length : 0
}

/**
 * In welk jaar de reeks loopt: het kalenderjaar, tenzij het startnummer uit
 * de instellingen in een later jaar staat (de reeks van de BV, 2027-0017 in
 * december 2026).
 */
export function reeksJaar(jaar: number, vanaf?: string | null): number {
  const start = leesFactuurnummer(vanaf)
  return start && start.jaar > jaar ? start.jaar : jaar
}

/** Zelfde nummer, ongeacht voorloopnullen of spaties. */
export function zelfdeFactuurnummer(a: unknown, b: unknown): boolean {
  const x = leesFactuurnummer(a), y = leesFactuurnummer(b)
  if (x && y) return x.jaar === y.jaar && x.volgnr === y.volgnr
  const s = String(a ?? '').trim().toLowerCase()
  return s !== '' && s === String(b ?? '').trim().toLowerCase()
}

/**
 * Het volgende nummer: het hoogste gebruikte nummer van de reeks + 1, of het
 * startnummer uit de instellingen als dat hoger ligt (enkel in hetzelfde
 * jaar). De reeks is `jaar`, of het jaar van het startnummer als dat later
 * is. Geen nummers in de reeks = JAAR-001 (of JAAR-0001 met een startnummer
 * van vier cijfers).
 */
export function volgendFactuurnummer(gebruikt: Iterable<unknown>, jaar: number, vanaf?: string | null): string {
  const reeks = reeksJaar(jaar, vanaf)
  let hoogste = 0
  let breedte = breedteVan(vanaf)
  for (const g of gebruikt) {
    const n = leesFactuurnummer(g)
    if (!n || n.jaar !== reeks) continue
    if (n.volgnr > hoogste) hoogste = n.volgnr
    breedte = Math.max(breedte, breedteVan(g))
  }
  let volgnr = hoogste + 1
  const start = leesFactuurnummer(vanaf)
  if (start && start.jaar === reeks && start.volgnr > volgnr) volgnr = start.volgnr
  return maakFactuurnummer(reeks, volgnr, breedte)
}

/** Het nummer na dit nummer (in een facturatieronde: na het vorige item), met evenveel cijfers. */
export function naFactuurnummer(nummer: string): string | null {
  const n = leesFactuurnummer(nummer)
  return n ? maakFactuurnummer(n.jaar, n.volgnr + 1, breedteVan(nummer)) : null
}

/** Het hoogste van twee voorstellen (zelfde jaar), bv. server en wat in deze ronde al gebruikt werd. */
export function hoogsteFactuurnummer(a: string | null | undefined, b: string | null | undefined): string | null {
  const x = leesFactuurnummer(a), y = leesFactuurnummer(b)
  if (!x) return y ? maakFactuurnummer(y.jaar, y.volgnr, breedteVan(b)) : null
  if (!y) return maakFactuurnummer(x.jaar, x.volgnr, breedteVan(a))
  if (x.jaar !== y.jaar) return x.jaar > y.jaar ? maakFactuurnummer(x.jaar, x.volgnr, breedteVan(a)) : maakFactuurnummer(y.jaar, y.volgnr, breedteVan(b))
  return maakFactuurnummer(x.jaar, Math.max(x.volgnr, y.volgnr), Math.max(breedteVan(a), breedteVan(b)))
}

/** Waar een nummer gebruikt is: op een factuur, een maand van een reeks, of in een verzending die al vertrok. */
export type Gebruik = { nummer: string; waar: string; invoice_id?: string; recurring_id?: string; maand?: string }
export type NummerItem = { invoice_id?: string; recurring_id?: string; maand?: string }

/** Het eerste andere item met dit nummer. `zelf` = het item zelf (en de maand waar het bij hoort), dat telt niet. */
export function anderMetNummer(gebruikt: Gebruik[], nummer: string, zelf: NummerItem[]): Gebruik | null {
  const eigen = (g: Gebruik) => zelf.some((z) => (!!z.invoice_id && g.invoice_id === z.invoice_id) || (!!z.recurring_id && g.recurring_id === z.recurring_id && g.maand === z.maand))
  return gebruikt.find((g) => zelfdeFactuurnummer(g.nummer, nummer) && !eigen(g)) ?? null
}

/** Weigerde de databank omdat dit factuurnummer net op een andere factuur kwam (twee mensen tegelijk)? */
export const isNummerBezet = (fout: { code?: string | null; message?: string | null } | null | undefined): boolean => fout?.code === '23505' && /factuurnummer/i.test(String(fout.message ?? ''))
