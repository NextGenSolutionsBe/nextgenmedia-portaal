// Bundelen: meerdere facturen van dezelfde klant samen op één factuur. Pure
// regels (client-safe, testbaar). De databank doet het in één transactie
// (functies factuur_bundel en factuur_ontbundel); hier staat wat mag en hoe
// de totalen gerekend worden (dezelfde rekenregel als de editor).
//
// Sinds 21 dec 2026 ook over contracten heen (zelfde klant en bedrijf): elke
// gekopieerde regel draagt het contract van de factuur waar ze vandaan komt
// (invoice_lines.contract_id), dus de aflettering per contract blijft juist.
// Een factuur zonder contract kan nooit op een factuur met een contract (haar
// regels zouden dan bij dat contract tellen); omgekeerd kan het wel.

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
  /** Een creditnota hoort bij haar eigen factuur en blijft altijd apart. */
  credit_van?: string | null
}

export const isOpen = (f: Pick<BundelFactuur, 'status' | 'gebundeld_in' | 'wacht_op'>): boolean =>
  !(GESLOTEN_STATUSSEN as readonly string[]).includes(String(f.status ?? '').toLowerCase()) && !f.gebundeld_in && !f.wacht_op

/** Waarom een factuur niet bij de hoofdfactuur kan (null = kan wel). Zelfde regels als de databank. */
export function waaromNietBundelen(h: BundelFactuur, o: BundelFactuur): string | null {
  if (o.id === h.id) return 'Dat is de factuur zelf.'
  if (h.credit_van || o.credit_van) return 'Een creditnota blijft apart.'
  if ((o.client_id ?? null) !== (h.client_id ?? null)) return 'Andere klant.'
  if (h.contract_id && !o.contract_id) return 'Hangt aan geen contract.'
  if ((o.bedrijf ?? '') !== (h.bedrijf ?? '')) return 'Ander bedrijf.'
  if (o.gebundeld_in) return 'Zit al in een andere factuur.'
  if (o.wacht_op) return 'Wacht nog op een oplevering.'
  if (!isOpen(o)) return 'Al gefactureerd of geannuleerd.'
  if (o.heeft_bundel) return 'Daar zitten zelf al andere facturen in.'
  return null
}

/**
 * Welke factuur wordt de factuur waarop de rest komt? Een factuur zonder contract
 * eerst (anders telden haar regels bij het contract van de hoofdfactuur), dan de
 * vroegste datum, dan de volgorde van de keuze.
 */
export function kiesHoofd<T extends Pick<BundelFactuur, 'contract_id' | 'invoice_date'>>(lijst: T[]): T | null {
  if (!lijst.length) return null
  const geenContract = lijst.some((f) => !f.contract_id) && lijst.some((f) => !!f.contract_id)
  return lijst.map((f, i) => ({ f, i })).sort((a, b) =>
    (geenContract ? Number(!!a.f.contract_id) - Number(!!b.f.contract_id) : 0)
    || String(a.f.invoice_date ?? '9999').localeCompare(String(b.f.invoice_date ?? '9999'))
    || a.i - b.i)[0].f
}

/** Waarom deze keuze niet samen kan (null = kan wel). Enkel open facturen van één klant en één bedrijf. */
export function waaromNietSamen(lijst: Pick<BundelFactuur, 'client_id' | 'bedrijf' | 'credit_van'>[]): string | null {
  if (lijst.length < 2) return 'Duid minstens twee facturen aan.'
  if (lijst.some((f) => f.credit_van)) return 'Een creditnota blijft apart.'
  if (lijst.length > 40) return 'Hoogstens 40 facturen tegelijk.'
  if (new Set(lijst.map((f) => f.client_id ?? '')).size > 1 || !lijst[0].client_id) return 'Enkel facturen van dezelfde klant.'
  if (new Set(lijst.map((f) => f.bedrijf ?? '')).size > 1) return 'Enkel facturen van hetzelfde bedrijf.'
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

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']

/**
 * Titel bij samenvoegen uit de lijst: één contract = de titel van dat contract;
 * meerdere contracten = "Facturatie <maand jaar>" van de hoofdfactuur. Altijd aan te passen.
 */
export function samenvoegTitel(contractTitels: (string | null | undefined)[], hoofd: { invoice_date: string | null; description: string | null }): string {
  const titels = [...new Set(contractTitels.map((t) => (t ?? '').trim()).filter(Boolean))]
  const contracten = new Set(contractTitels.map((t) => (t ?? '').trim()))
  if (titels.length === 1 && contracten.size === 1) return titels[0]
  const d = String(hoofd.invoice_date ?? '')
  const m = /^(\d{4})-(\d{2})/.exec(d)
  if (m) return `Facturatie ${MAANDEN[Number(m[2]) - 1]} ${m[1]}`
  return (hoofd.description ?? '').trim() || 'Facturatie'
}

/** Leesbare fout uit de databankfunctie. */
export function bundelFout(bericht: string): string {
  if (/regels_gewijzigd/.test(bericht)) return 'Er veranderde intussen iets aan de regels. Open het item opnieuw en probeer nog eens.'
  if (/andere_niet_open/.test(bericht)) return 'Een van de facturen is intussen gefactureerd, gebundeld of aangepast. Open het item opnieuw.'
  if (/hoofd_niet_open/.test(bericht)) return 'Deze factuur staat niet meer bij Te factureren.'
  if (/niets_te_bundelen/.test(bericht)) return 'Kies minstens één andere factuur.'
  return 'Bundelen is niet gelukt. Er is niets veranderd.'
}
