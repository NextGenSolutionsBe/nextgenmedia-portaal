// Bundelen: meerdere facturen van dezelfde klant samen op één factuur. Pure
// regels (client-safe, testbaar). De databank doet het in één transactie
// (functies factuur_bundel en factuur_ontbundel); hier staat wat mag en hoe
// de totalen gerekend worden (dezelfde rekenregel als de editor).

import { berekenTotalen, normaliseerRegels, type FactuurRegel } from '@/lib/facturen/regels'

/** Statussen van een factuur die al vertrok of niet meer telt. */
export const GESLOTEN_STATUSSEN = ['verstuurd', 'gefactureerd', 'betaald', 'geannuleerd', 'gecrediteerd'] as const

export type BundelFactuur = {
  id: string
  client_id: string | null
  contract_id: string | null
  bedrijf: string | null
  status: string | null
  gebundeld_in: string | null
  wacht_op: string | null
  /** Er zitten al andere facturen in deze factuur. */
  heeft_bundel?: boolean
  invoice_date: string | null
  description: string | null
  amount_excl: number | string | null
}

export const isOpen = (f: Pick<BundelFactuur, 'status' | 'gebundeld_in' | 'wacht_op'>): boolean =>
  !(GESLOTEN_STATUSSEN as readonly string[]).includes(String(f.status ?? '').toLowerCase()) && !f.gebundeld_in && !f.wacht_op

/** Waarom een factuur niet bij de hoofdfactuur kan (null = kan wel). Zelfde regels als de databank. */
export function waaromNietBundelen(h: BundelFactuur, o: BundelFactuur): string | null {
  if (o.id === h.id) return 'Dat is de factuur zelf.'
  if ((o.client_id ?? null) !== (h.client_id ?? null)) return 'Andere klant.'
  if ((o.contract_id ?? null) !== (h.contract_id ?? null)) return 'Ander contract.'
  if ((o.bedrijf ?? '') !== (h.bedrijf ?? '')) return 'Ander bedrijf.'
  if (o.gebundeld_in) return 'Zit al in een andere factuur.'
  if (o.wacht_op) return 'Wacht nog op een oplevering.'
  if (!isOpen(o)) return 'Al gefactureerd of geannuleerd.'
  if (o.heeft_bundel) return 'Daar zitten zelf al andere facturen in.'
  return null
}

/** Voorgevinkt: dezelfde maand als de hoofdfactuur (later te factureren termijnen niet). */
export const standaardMee = (h: Pick<BundelFactuur, 'invoice_date'>, o: Pick<BundelFactuur, 'invoice_date'>): boolean =>
  !!h.invoice_date && !!o.invoice_date && String(h.invoice_date).slice(0, 7) === String(o.invoice_date).slice(0, 7)

/** Regels uit de databank zoals de editor en de pdf ze lezen (een regel zonder tekst valt nooit weg). */
export function regelsUitRijen(rijen: Record<string, unknown>[], btw: number): FactuurRegel[] {
  return normaliseerRegels(rijen.map((l) => ({ ...l, artikel: l.artikel || l.omschrijving || 'Regel' })), btw)
}

/** Totalen van de gebundelde factuur: alle regels samen, zoals de editor ze rekent. */
export function bundelTotalen(regels: FactuurRegel[]): { excl: number; incl: number; contract: number; vat: number | null } {
  const t = berekenTotalen(regels)
  return { excl: t.excl, incl: t.incl, contract: t.contractueel.excl, vat: t.perBtw.length === 1 ? t.perBtw[0].pct : null }
}

/** Voorstel voor de titel: de titel van het contract, anders die van de hoofdfactuur. */
export function bundelTitel(contractTitel: string | null | undefined, hoofdTitel: string | null | undefined): string {
  return (contractTitel ?? '').trim() || (hoofdTitel ?? '').trim()
}

/** Leesbare fout uit de databankfunctie. */
export function bundelFout(bericht: string): string {
  if (/regels_gewijzigd/.test(bericht)) return 'Er veranderde intussen iets aan de regels. Open het item opnieuw en probeer nog eens.'
  if (/andere_niet_open/.test(bericht)) return 'Een van de facturen is intussen gefactureerd, gebundeld of aangepast. Open het item opnieuw.'
  if (/hoofd_niet_open/.test(bericht)) return 'Deze factuur staat niet meer bij Te factureren.'
  if (/niets_te_bundelen/.test(bericht)) return 'Kies minstens één andere factuur.'
  return 'Bundelen is niet gelukt. Er is niets veranderd.'
}
