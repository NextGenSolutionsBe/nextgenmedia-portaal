// Teller van Peppol-verzendingen per maand (21 dec 2026, op vraag): Recommand laat
// 25 facturen per kalendermaand toe. Pure regels (client-safe, testbaar); de stuks
// komen uit onze eigen lijst factuur_peppol (wat de app echt verstuurde).

/** Hoeveel facturen Recommand per kalendermaand toelaat. */
export const PEPPOL_MAAND_MAX = 25

export type PeppolTelRij = { status: string | null; verstuurd_op: string | null; created_at: string | null }
export type PeppolTeller = { maand: string; aantal: number; bezig: number; max: number; over: number; vol: boolean; bijna: boolean }

/** De maand 'YYYY-MM' van een tijdstip in Belgische tijd. */
export function maandBrussel(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit' }).format(d).slice(0, 7)
}

/**
 * Stuks in een maand: elke verstuurde factuur telt in de maand waarin ze vertrok
 * (verstuurd_op), een factuur die nu vertrekt (bezig) telt al mee. Mislukt telt niet.
 */
export function peppolTeller(rijen: PeppolTelRij[], maand: string, max = PEPPOL_MAAND_MAX): PeppolTeller {
  let aantal = 0, bezig = 0
  for (const r of rijen) {
    if (r.status === 'verstuurd' && maandBrussel(r.verstuurd_op ?? r.created_at) === maand) aantal++
    else if (r.status === 'bezig' && maandBrussel(r.created_at) === maand) bezig++
  }
  const totaal = aantal + bezig
  return { maand, aantal: totaal, bezig, max, over: Math.max(0, max - totaal), vol: totaal >= max, bijna: totaal >= max - 5 && totaal < max }
}
