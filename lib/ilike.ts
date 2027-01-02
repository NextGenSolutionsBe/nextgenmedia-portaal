/**
 * Exact opzoeken zonder hoofdletters (e-mailadres, naam) met ilike. In een ilike-patroon zijn
 * % en _ jokers, en PostgREST maakt van * ook een %. "jan_peeters@site.be" vond zo ook
 * "jan.peeters@site.be" (security review, 25 dec 2026).
 *
 * Gebruik: .ilike('email', ilikeExact(mail)).limit(20), en kies daarna in de code de rij waarvoor
 * zelfdeTekst(rij.email, mail) klopt. Een * is niet te escapen en wordt "eender welk teken".
 */
export function ilikeExact(waarde: string): string {
  return waarde.trim().replace(/[\\%_]/g, (t) => `\\${t}`).replace(/\*/g, '_')
}

/** Zelfde tekst op hoofdletters en spaties aan de rand na. Leeg is nooit gelijk. */
export function zelfdeTekst(a: unknown, b: unknown): boolean {
  const x = String(a ?? '').trim().toLowerCase(), y = String(b ?? '').trim().toLowerCase()
  return !!x && x === y
}

/**
 * Een zoekterm in een .or(...)-filter: `titel.ilike.${ilikeBevat(q)}`. Tussen aanhalingstekens,
 * anders voegt een komma of haakje in de zoekterm eigen voorwaarden toe aan de vraag.
 */
export function ilikeBevat(term: string): string {
  const patroon = `%${term.trim().replace(/[\\%_]/g, (t) => `\\${t}`)}%`
  return `"${patroon.replace(/[\\"]/g, (t) => `\\${t}`)}"`
}
