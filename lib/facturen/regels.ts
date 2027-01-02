// Factuurregels en totalen — pure module (client-safe, testbaar).
//
// Alle rekenwerk gebeurt in EUROCENTEN (gehele getallen), zodat 979 × 6 of
// 21 % btw nooit een zwevendekommafout oplevert. Naar buiten toe zijn de
// bedragen gewone euro's met twee decimalen.

import { leesGetal } from '@/lib/getal'
import { dienstVanRegel } from '@/lib/omzet/diensten'

export type Classificatie = 'dienst' | 'doorgerekende_kost' | 'gemengd'

export type FactuurRegel = {
  id?: string | null
  volgnr: number
  /** Korte naam van het artikel of de dienst, bv. "Social media beheer". */
  artikel: string
  omschrijving: string
  aantal: number
  eenheid: string
  /** Eenheidsprijs excl. btw, in euro. */
  prijs_excl: number
  btw_pct: number
  /** Regelkorting in procent (0–100). */
  korting_pct: number
  /** Regelkorting in euro (excl. btw), na de procentkorting. */
  korting_eur?: number
  /** Extra kost bovenop het contractuele bedrag (kilometers, huur, freelancers, …). */
  is_extra: boolean
  classificatie: Classificatie
  opmerking?: string | null
  /** Dienst van deze regel voor de omzetrapportage (undefined = niet meegestuurd → ongewijzigd laten). */
  dienst?: string | null
  /** Kopie uit een samengevoegde factuur (id van die factuur). Enkel gelezen, nooit bewaard via de editor. */
  gebundeld_uit?: string
}

/** De regels uit samengevoegde facturen zoals ze geladen zijn: zo ziet de server of er intussen iets bij of af ging. */
export const samengevoegdeRegels = (regels: FactuurRegel[]): string[] => regels.flatMap((r) => (r.gebundeld_uit && r.id ? [r.id] : []))

export type Bedragen = { excl: number; btw: number; incl: number }
export type Totalen = Bedragen & {
  contractueel: Bedragen
  extra: Bedragen
  /** Btw per tarief, voor de samenvatting onderaan een factuur. */
  perBtw: { pct: number; excl: number; btw: number }[]
  aantalRegels: number
}

export const EENHEDEN = ['stuk', 'uur', 'dag', 'maand', 'km', 'forfait'] as const
/** Leesbare namen van de eenheden; een vrije eenheid toont zichzelf. */
export const EENHEID_LABEL: Record<string, { een: string; meer: string }> = {
  stuk: { een: 'stuk', meer: 'stuks' }, uur: { een: 'uur', meer: 'uren' }, dag: { een: 'dag', meer: 'dagen' },
  maand: { een: 'maand', meer: 'maanden' }, km: { een: 'km', meer: 'km' }, forfait: { een: 'forfait', meer: 'forfait' },
}
export const eenheidTekst = (eenheid: string, aantal: number): string => {
  const l = EENHEID_LABEL[eenheid]
  return l ? (aantal === 1 ? l.een : l.meer) : eenheid
}

const NUL: Bedragen = { excl: 0, btw: 0, incl: 0 }
const centen = (euro: number): number => Math.round(euro * 100)
const euro = (c: number): number => c / 100

/** Getal uit invoer: accepteert komma of punt; onzin wordt 0. */
export function getal(v: unknown, standaard = 0): number {
  return leesGetal(v) ?? standaard
}

/** Een aantal heeft hoogstens vier cijfers na de komma, een korting in procent twee: zo staan ze op de factuur en worden ze bewaard. */
const rondAantal = (n: number): number => Math.round(n * 10000) / 10000
const rondPct = (n: number): number => Math.round(Math.min(100, Math.max(0, n || 0)) * 100) / 100

/** Btw in centen, even ver afgerond voor een creditnota (negatief) als voor de factuur. */
const btwCenten = (excl: number, pct: number): number => Math.sign(excl) * Math.round(Math.abs(excl) * (pct || 0) / 100) || 0

/** De centen van één regel: aantal × prijs, min korting, dan btw op het afgeronde exclusieve bedrag. */
function regelCenten(r: Pick<FactuurRegel, 'aantal' | 'prijs_excl' | 'btw_pct' | 'korting_pct' | 'korting_eur'>): { excl: number; btw: number } {
  const bruto = rondAantal(r.aantal) * Math.abs(r.prijs_excl)
  const netto = bruto * (1 - rondPct(r.korting_pct) / 100) - Math.max(0, r.korting_eur || 0)
  // Een korting maakt een regel nooit negatief. Een regel van een creditnota (negatieve prijs) is exact het omgekeerde van die op de factuur.
  const excl = Math.max(0, centen(netto)) * (r.prijs_excl < 0 ? -1 : 1) || 0
  return { excl, btw: btwCenten(excl, r.btw_pct) }
}

export function berekenRegel(r: Pick<FactuurRegel, 'aantal' | 'prijs_excl' | 'btw_pct' | 'korting_pct' | 'korting_eur'>): Bedragen {
  const c = regelCenten(r)
  return { excl: euro(c.excl), btw: euro(c.btw), incl: euro(c.excl + c.btw) }
}

/**
 * Totalen over alle regels, met de splitsing contractueel / extra en de btw per tarief.
 * De btw wordt per tarief op het totaal van dat tarief gerekend, zoals op de factuur en via
 * Peppol: per regel afronden geeft enkele centen verschil.
 */
export function berekenTotalen(regels: FactuurRegel[]): Totalen {
  let excl = 0, btw = 0, cExcl = 0, eExcl = 0, eBtw = 0
  const per = new Map<number, { excl: number; extra: number; btw: number }>()
  for (const r of regels) {
    const c = regelCenten(r)
    const p = per.get(r.btw_pct) ?? { excl: 0, extra: 0, btw: 0 }
    excl += c.excl; p.excl += c.excl
    if (r.is_extra) { eExcl += c.excl; p.extra += c.excl } else cExcl += c.excl
    per.set(r.btw_pct, p)
  }
  for (const [pct, p] of per) {
    p.btw = btwCenten(p.excl, pct)
    btw += p.btw
    eBtw += btwCenten(p.extra, pct)
  }
  const cBtw = btw - eBtw
  const b = (e: number, t: number): Bedragen => ({ excl: euro(e), btw: euro(t), incl: euro(e + t) })
  return {
    ...b(excl, btw),
    contractueel: regels.length ? b(cExcl, cBtw) : NUL,
    extra: regels.length ? b(eExcl, eBtw) : NUL,
    perBtw: [...per.entries()].sort((x, y) => x[0] - y[0]).map(([pct, v]) => ({ pct, excl: euro(v.excl), btw: euro(v.btw) })),
    aantalRegels: regels.length,
  }
}

/** Een nieuwe, lege regel (met verstandige standaardwaarden). */
export function nieuweRegel(deel: Partial<FactuurRegel> = {}, btw = 21): FactuurRegel {
  return {
    id: null, volgnr: deel.volgnr ?? 1, artikel: '', omschrijving: '', aantal: 1, eenheid: 'stuk', prijs_excl: 0, btw_pct: btw,
    korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null, ...deel,
  }
}

type OpgeslagenArtikel = { naam: string; beschrijving: string | null; eenheid: string; prijs_excl: number | null; btw_pct: number; soort: 'dienst' | 'doorgerekende_kost' }

/** Een opgeslagen artikel op de regel zetten. Koos je er eerder een ander (`vorig`), dan gaan zijn prijs en beschrijving weg; wat je zelf typte, blijft. */
export function metArtikel(r: FactuurRegel, a: OpgeslagenArtikel, vorig: OpgeslagenArtikel | null): FactuurRegel {
  const doorgerekend = a.soort === 'doorgerekende_kost'
  return {
    ...r, artikel: a.naam, eenheid: a.eenheid, btw_pct: a.btw_pct,
    omschrijving: a.beschrijving ?? (vorig?.beschrijving && r.omschrijving === vorig.beschrijving ? '' : r.omschrijving),
    prijs_excl: a.prijs_excl ?? (vorig?.prijs_excl != null && r.prijs_excl === vorig.prijs_excl ? 0 : r.prijs_excl),
    is_extra: doorgerekend, classificatie: doorgerekend ? 'doorgerekende_kost' : 'dienst',
  }
}

/** Eén regel die een bestaand totaalbedrag vertegenwoordigt (facturen van vóór de regels). */
export function regelUitBedrag(omschrijving: string, bedragExcl: number, btw: number): FactuurRegel {
  return nieuweRegel({ artikel: omschrijving.slice(0, 80), omschrijving, aantal: 1, eenheid: 'forfait', prijs_excl: Math.round(bedragExcl * 100) / 100 }, btw)
}

/** Volgnummers netjes 1..n na toevoegen, verwijderen of verslepen. */
export const hernummer = (regels: FactuurRegel[]): FactuurRegel[] => regels.map((r, i) => ({ ...r, volgnr: i + 1 }))

export function verplaatsRegel(regels: FactuurRegel[], van: number, naar: number): FactuurRegel[] {
  if (van < 0 || van >= regels.length || naar < 0 || naar >= regels.length || van === naar) return regels
  const kopie = [...regels]
  const [r] = kopie.splice(van, 1)
  kopie.splice(naar, 0, r)
  return hernummer(kopie)
}

export function dupliceerRegel(regels: FactuurRegel[], index: number): FactuurRegel[] {
  const bron = regels[index]
  if (!bron) return regels
  const kopie = [...regels]
  kopie.splice(index + 1, 0, { ...bron, id: null })
  return hernummer(kopie)
}

export function verwijderRegel(regels: FactuurRegel[], index: number): FactuurRegel[] {
  return hernummer(regels.filter((_, i) => i !== index))
}

/**
 * Regels uit onbetrouwbare invoer (formulier, API, jsonb) normaliseren.
 * Lege regels (zonder artikel én omschrijving) vallen weg; lege omschrijving
 * krijgt het artikel als tekst en omgekeerd.
 */
export function normaliseerRegels(input: unknown, btwStandaard = 21): FactuurRegel[] {
  if (!Array.isArray(input)) return []
  const uit: FactuurRegel[] = []
  for (const raw of input as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') continue
    const artikel = String(raw.artikel ?? '').trim().slice(0, 120)
    const omschrijving = String(raw.omschrijving ?? '').trim().slice(0, 1000)
    if (!artikel && !omschrijving) continue
    const eenheid = String(raw.eenheid ?? 'stuk').trim().slice(0, 20) || 'stuk'
    // Een kilometertarief heeft vier decimalen (€ 0,4415/km), al de rest twee.
    const fijn = eenheid.toLowerCase() === 'km' ? 10000 : 100
    const klass = ['dienst', 'doorgerekende_kost', 'gemengd'].includes(String(raw.classificatie)) ? (raw.classificatie as Classificatie) : 'dienst'
    uit.push({
      id: typeof raw.id === 'string' && raw.id ? raw.id : null,
      volgnr: uit.length + 1,
      artikel: artikel || omschrijving.slice(0, 120),
      omschrijving: omschrijving || artikel,
      aantal: rondAantal(Math.max(0, getal(raw.aantal, 1))),
      eenheid,
      prijs_excl: Math.round(getal(raw.prijs_excl, 0) * fijn) / fijn,
      btw_pct: Math.min(100, Math.max(0, getal(raw.btw_pct, btwStandaard))),
      korting_pct: rondPct(getal(raw.korting_pct, 0)),
      korting_eur: Math.max(0, Math.round(getal(raw.korting_eur, 0) * 100) / 100),
      is_extra: raw.is_extra === true || raw.is_extra === 'true',
      classificatie: klass,
      opmerking: raw.opmerking ? String(raw.opmerking).slice(0, 500) : null,
      ...('dienst' in raw || 'service_slug' in raw ? { dienst: dienstVanRegel(raw) } : {}),
      ...(typeof raw.gebundeld_uit === 'string' && raw.gebundeld_uit ? { gebundeld_uit: raw.gebundeld_uit } : {}),
    })
  }
  return uit
}

/** Staat er een regel met een bedrag bij zonder artikel en omschrijving? Die zou stil wegvallen (normaliseerRegels). Een lege regel mag. */
export const regelZonderNaam = (input: unknown): boolean => Array.isArray(input) && input.some((raw: Record<string, unknown> | null) => {
  if (!raw || typeof raw !== 'object' || String(raw.artikel ?? '').trim() || String(raw.omschrijving ?? '').trim()) return false
  return berekenRegel(normaliseerRegels([{ ...raw, artikel: '?' }])[0]).excl !== 0
})

/** De inhoud van een regel, los van haar id, plaats en dienst (een korting in % wordt op twee decimalen bewaard). */
const inhoudVan = (r: FactuurRegel): string => JSON.stringify([r.artikel, r.omschrijving, r.aantal, r.eenheid, r.prijs_excl, r.btw_pct, Math.round(r.korting_pct * 100), r.korting_eur ?? 0, r.is_extra, r.classificatie, r.opmerking ?? null])

/**
 * Veranderden de bewaarde regels (`nu`) terwijl een venster open stond? Ja als er een regel bij kwam (uren, kilometers, een collega),
 * als er een anders is (een andere prijs), of als een regel die het venster terugstuurt (`nieuw`) er niet meer staat.
 * `geladen` = de regels die het venster kreeg en wat het zelf al verstuurde: zo houdt een eigen vorige poging een nieuwe nooit tegen.
 */
export function regelsIntussenAnders(nu: FactuurRegel[], geladen: unknown, nieuw: FactuurRegel[]): boolean {
  const bekend = normaliseerRegels(geladen), ids = new Set(bekend.map((r) => r.id)), staat = new Set(nu.map((r) => r.id))
  const kent = new Set(bekend.map((r) => `${r.id} ${inhoudVan(r)}`))
  // Een regel met een onbekend id mag enkel als het venster ze zelf toevoegde (toen nog zonder id).
  // Nog eens genormaliseerd: dat gebeurde met wat het venster terugstuurt ook.
  return normaliseerRegels(nu).some((r) => !kent.has(`${ids.has(r.id) ? r.id : null} ${inhoudVan(r)}`)) || nieuw.some((r) => !!r.id && !staat.has(r.id))
}

/** Leest de klant met deze regels iets anders op zijn factuur? Classificatie, dienst en opmerking zijn intern en tellen niet. */
export function factuurAnders(nu: FactuurRegel[], nieuw: FactuurRegel[]): boolean {
  const lees = (r: FactuurRegel) => JSON.stringify([r.artikel, r.omschrijving, r.aantal, r.eenheid, r.prijs_excl, r.btw_pct, Math.round(r.korting_pct * 100), r.korting_eur ?? 0])
  return nu.length !== nieuw.length || normaliseerRegels(nu).some((r, i) => lees(r) !== lees(nieuw[i]))
}

/**
 * Kilometervergoeding als gewone factuurregel: kilometers × afgesproken tarief.
 * `km` is het TOTAAL aantal gereden kilometers — een retourrit wordt nooit
 * automatisch verdubbeld. De omschrijving is meteen kopieerbaar voor de factuur.
 */
export function kmRegel(p: { datum?: string | null; traject: string; km: number; tarief: number; btw: number }): FactuurRegel {
  const km = Math.max(0, Math.round(p.km * 100) / 100)
  const tarief = Math.max(0, Math.round(p.tarief * 10000) / 10000)
  const datum = p.datum && /^\d{4}-\d{2}-\d{2}$/.test(p.datum) ? ` — ${p.datum.slice(8, 10)}/${p.datum.slice(5, 7)}/${p.datum.slice(0, 4)}` : ''
  const traject = p.traject.trim()
  const tariefTekst = `€${tarief.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/km`
  return nieuweRegel({
    artikel: 'Kilometervergoeding',
    omschrijving: `Kilometervergoeding${traject ? ` — ${traject}` : ''}${datum} — ${km.toLocaleString('nl-BE')} km × ${tariefTekst}`,
    aantal: km, eenheid: 'km', prijs_excl: tarief, is_extra: true, classificatie: 'doorgerekende_kost',
  }, p.btw)
}

/** Staat er al een regel met kilometers op? (eenheid km of "kilometer" in artikel of omschrijving) */
export function heeftKilometers(regels: Pick<FactuurRegel, 'eenheid' | 'artikel' | 'omschrijving'>[] | null | undefined): boolean {
  return (regels ?? []).some((r) => String(r.eenheid ?? '').trim().toLowerCase() === 'km' || /kilometer|km-vergoeding|verplaatsingsvergoeding/i.test(`${r.artikel ?? ''} ${r.omschrijving ?? ''}`))
}

/** Een leesbaar verschil tussen twee waarden voor de wijzigingshistoriek. */
export function verschillen(oud: Record<string, unknown>, nieuw: Record<string, unknown>, velden: string[]): { veld: string; oud: string; nieuw: string }[] {
  const uit: { veld: string; oud: string; nieuw: string }[] = []
  const tekst = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
  for (const v of velden) {
    const a = tekst(oud[v]), b = tekst(nieuw[v])
    if (a !== b) uit.push({ veld: v, oud: a, nieuw: b })
  }
  return uit
}
