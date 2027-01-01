// Creditnota — PUUR (client-safe, getest in tests/creditnota.test.ts).
//
// Een creditnota is een gewone rij in `invoices` met een negatief bedrag en
// `credit_van` = de factuur waar ze bij hoort (`inv:<id>` of `rec:<id>:<maand>`).
// Omzet, contract, export en planning trekken ze dus vanzelf af. De factuur zelf
// verandert nooit. Op het document, via Peppol en in de mail staan de bedragen
// positief, zoals het hoort op een creditnota.

import { berekenRegel, type FactuurRegel } from './regels'
import { leesFactuurnummer } from '@/lib/facturatie/factuurnummer'

/** De factuur waar een creditnota bij hoort, vastgelegd bij het maken. */
export type CreditInfo = { nummer: string; datum: string; reden: string | null }

/** KB nr. 4, art. 4: verplicht op een creditnota met Belgische btw. */
export const VERMELDING_CREDIT = 'Btw terug te storten aan de Staat in de mate waarin ze oorspronkelijk in aftrek werd gebracht.'

/** Alles wat telt als factureren met de app: vanaf deze dag, of een nummer uit de reeks van de BV. */
const APP_SINDS = '2026-12-16', REEKS_BV = 2027

/** Waarom van deze factuur geen creditnota kan (null = het kan). */
export function waaromGeenCredit(o: { gefactureerd: boolean; nummer: string | null; datum: string; isCredit: boolean; restCent: number }): string | null {
  if (o.isCredit) return 'Dit is zelf een creditnota.'
  if (!o.gefactureerd) return 'Deze factuur is nog niet verstuurd. Pas ze gewoon aan.'
  if (!o.nummer?.trim()) return 'Vul eerst het factuurnummer in: een creditnota verwijst ernaar.'
  if (o.datum < APP_SINDS && (leesFactuurnummer(o.nummer)?.jaar ?? 0) < REEKS_BV) return 'Deze factuur is niet met de app gemaakt. Maak de creditnota in het programma waar de factuur uit komt.'
  if (o.restCent <= 0) return 'Deze factuur is al volledig gecrediteerd.'
  return null
}

const cent = (n: number) => Math.round(n * 100)
/** Per btw-tarief: hoeveel er op staat, in centen (een creditnota telt positief). */
const perTarief = (regels: FactuurRegel[]) => {
  const m = new Map<number, number>()
  for (const r of regels) m.set(r.btw_pct, (m.get(r.btw_pct) ?? 0) + Math.abs(cent(berekenRegel(r).excl)))
  return m
}

/** Wat er per btw-tarief nog te crediteren is, in centen. */
export function teCrediteren(factuur: FactuurRegel[], eerder: FactuurRegel[][]): Map<number, number> {
  const rest = perTarief(factuur)
  for (const c of eerder) for (const [pct, n] of perTarief(c)) rest.set(pct, (rest.get(pct) ?? 0) - n)
  return rest
}
export const somCent = (m: Map<number, number>): number => [...m.values()].reduce((t, n) => t + Math.max(0, n), 0)

/**
 * De regels van de creditnota (met een negatieve prijs). `bedragen` = per regel van de factuur hoeveel er
 * gecrediteerd wordt, excl. btw. Het volle bedrag neemt de regel over zoals ze was, een deel wordt één bedrag.
 */
export function creditRegels(factuur: FactuurRegel[], bedragen: (number | null)[], eerder: FactuurRegel[][] = []): { regels: FactuurRegel[]; fout: string | null } {
  const regels: FactuurRegel[] = [], rest = teCrediteren(factuur, eerder)
  for (let i = 0; i < factuur.length; i++) {
    const r = factuur[i], c = cent(Number(bedragen[i] ?? 0)), vol = cent(berekenRegel(r).excl), naam = r.artikel || r.omschrijving
    if (!Number.isFinite(c) || c < 0) return { regels: [], fout: `Vul bij ${naam} een geldig bedrag in.` }
    if (c === 0) continue
    if (c > vol) return { regels: [], fout: `Bij ${naam} staat op de factuur maar ${(vol / 100).toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })}. Meer crediteren kan niet.` }
    const over = (rest.get(r.btw_pct) ?? 0) - c
    if (over < 0) return { regels: [], fout: 'Samen met de vorige creditnota is dat meer dan er op de factuur staat.' }
    rest.set(r.btw_pct, over)
    regels.push({
      ...r, volgnr: regels.length + 1, opmerking: null,
      ...(c === vol ? { prijs_excl: -r.prijs_excl } : { aantal: 1, eenheid: 'forfait', prijs_excl: -c / 100, korting_pct: 0, korting_eur: 0 }),
    })
  }
  return regels.length ? { regels, fout: null } : { regels, fout: 'Kies minstens één regel om te crediteren.' }
}

/** Zoals op het document: positieve bedragen. */
export const alsPositief = (regels: FactuurRegel[]): FactuurRegel[] => regels.map((r) => ({ ...r, prijs_excl: r.prijs_excl === 0 ? 0 : -r.prijs_excl }))

/** Onze zinnen over "deze factuur", voor een creditnota (beide zijn de-woorden). Niet voor tekst van de klant of een verwijzing naar de factuur zelf. */
export const alsCredit = (t: string): string => t
  .replace(/Factuurnummer/g, 'Creditnotanummer').replace(/factuurnummer/g, 'creditnotanummer')
  .replace(/Factuurdatum/g, 'Datum').replace(/factuurdatum/g, 'datum')
  .replace(/\bFactuur\b/g, 'Creditnota').replace(/\bfactuur\b/g, 'creditnota')
