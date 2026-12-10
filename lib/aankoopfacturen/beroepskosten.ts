// Soort beroepskost per aankoopfactuur, met een SUGGESTIE van wat aftrekbaar
// is (client-safe, getest in tests/aankoopfacturen-beroepskosten.test.ts).
//
// De AI kiest enkel de soort (een sleutel uit KOST_SOORTEN). De percentages
// staan hier en nergens anders, met hun bron. Het blijft een voorstel om aan de
// boekhouder door te geven: die beslist, want veel hangt af van de situatie
// (beroepsgedeelte, welke wagen, wie er at …).
//
// Bronnen (gelezen 10 dec 2026):
//  K  = KBC, "Beroepskosten fiscaal aftrekbaar"
//       https://www.kbc.be/ondernemen/nl/artikel/administratie/boekhouding/beroepskosten-fiscaal-aftrekbaar.html
//  B  = beroepskosten.be (Accountable): /klantgeschenken, /telefoonkosten, /reiskosten
//  F  = FOD Financiën en andere bronnen, zie BRONNEN onderaan per soort.

import type { Entiteit } from './model'

export type BtwRegime = 'normaal' | 'vrijstelling'
export const BTW_REGIMES: { key: BtwRegime; label: string; uitleg: string }[] = [
  { key: 'normaal', label: 'Normaal btw-regime', uitleg: 'Btw op aankopen voor het beroep is terug te vorderen.' },
  { key: 'vrijstelling', label: 'Vrijstellingsregeling kleine onderneming', uitleg: 'Je rekent geen btw aan en kan dus ook geen btw op aankopen terugvorderen.' },
]
export const isBtwRegime = (v: unknown): v is BtwRegime => v === 'normaal' || v === 'vrijstelling'

/** Aftrekbaar: een vast percentage, of "hangt af" met een korte reden. */
export type Aftrek = { pct: number | null; uitleg?: string }

export type KostSoort = {
  key: string
  label: string
  /** Voor de AI: wat valt eronder. */
  voorbeelden: string
  /** Fiscaal aftrekbaar (vennootschapsbelasting of personenbelasting). */
  fiscaal: Aftrek
  /** Btw terug te vorderen in het normale btw-regime. */
  btw: Aftrek
  bron: string
}

export const KOST_SOORTEN: KostSoort[] = [
  { key: 'software', label: 'Software en abonnementen', voorbeelden: 'SaaS, AI-tools, licenties, hosting, domeinnamen, cloud, stockbeelden en muziek (Artlist), Adobe, Metricool, Supabase, Vercel',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'marketing', label: 'Advertenties en promotie', voorbeelden: 'Meta Ads, Google Ads, LinkedIn Ads, drukwerk, promotiemateriaal met ons logo',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: reclame- en promotiemateriaal 100%; B: inclusief btw' },
  { key: 'onderaanneming', label: 'Onderaanneming en freelancers', voorbeelden: 'werk van freelancers of andere bedrijven voor onze klanten',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'erelonen', label: 'Erelonen en advies', voorbeelden: 'boekhouder, advocaat, notaris, consultant, sociaal secretariaat',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'materiaal', label: 'Klein materiaal en kantoor', voorbeelden: 'kantoorbenodigdheden, kabels, kleine accessoires, verbruiksgoederen',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'investering', label: 'Investering (afschrijven)', voorbeelden: 'camera, lens, laptop, computer, meubilair, drone: duurzaam materiaal dat meerdere jaren meegaat',
    fiscaal: { pct: 100, uitleg: 'via afschrijving over meerdere jaren' }, btw: { pct: 100 }, bron: 'B (telefoon): toestel boven € 250 over 3 jaar afschrijven' },
  { key: 'telecom', label: 'Telefoon en internet', voorbeelden: 'gsm-abonnement, internet, nieuwe gsm',
    fiscaal: { pct: null, uitleg: 'enkel het beroepsgedeelte (enkel zakelijk = 100%)' }, btw: { pct: null, uitleg: 'het beroepsgedeelte; overwegend zakelijk: forfait 75%' }, bron: 'B /telefoonkosten' },
  { key: 'huur', label: 'Huur, kantoor en energie', voorbeelden: 'huur van kantoor of coworking, elektriciteit, water, onderhoud van het kantoor',
    fiscaal: { pct: 100 }, btw: { pct: 100, uitleg: 'huur van een kantoor is meestal zonder btw' }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'opleiding', label: 'Opleiding, seminarie en vakliteratuur', voorbeelden: 'cursus, seminarie, congres, vakboeken, vakbladen',
    fiscaal: { pct: 100, uitleg: 'als het rechtstreeks met het beroep te maken heeft' }, btw: { pct: 100 }, bron: 'K: seminaries' },
  { key: 'verzekering', label: 'Verzekering', voorbeelden: 'beroepsaansprakelijkheid, brandverzekering kantoor, materiaalverzekering',
    fiscaal: { pct: 100 }, btw: { pct: null, uitleg: 'verzekeringen zijn zonder btw' }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'bank', label: 'Bank- en betaalkosten', voorbeelden: 'bankkosten, Stripe-, PayPal- of Mollie-kosten, kredietkaart',
    fiscaal: { pct: 100 }, btw: { pct: null, uitleg: 'meestal zonder btw' }, bron: 'K: kosten met een noodzakelijk verband met de beroepsactiviteit' },
  { key: 'reis', label: 'Reiskosten', voorbeelden: 'trein, vliegtuig, openbaar vervoer, taxi, parking op verplaatsing voor het werk',
    fiscaal: { pct: 100, uitleg: 'enkel zakelijke reizen; kosten van partner of gezin niet' }, btw: { pct: 100 }, bron: 'B /reiskosten' },
  { key: 'hotel', label: 'Hotel en logies', voorbeelden: 'hotel, Airbnb tijdens een zakenreis of shoot',
    fiscaal: { pct: 100, uitleg: 'als de reis zakelijk is' }, btw: { pct: 0 }, bron: 'B /reiskosten' },
  { key: 'restaurant', label: 'Restaurant', voorbeelden: 'zakenlunch, etentje met een klant, broodjes tijdens een shoot',
    fiscaal: { pct: 69 }, btw: { pct: 0 }, bron: 'K: restaurantkosten 69%' },
  { key: 'receptie', label: 'Receptie en evenement voor relaties', voorbeelden: 'receptie, feest of event voor klanten, catering daarvoor',
    fiscaal: { pct: 50 }, btw: { pct: 0 }, bron: 'K: receptiekosten 50%' },
  { key: 'geschenk', label: 'Relatiegeschenk', voorbeelden: 'cadeau, bloemen, wijn of cadeaubon voor een klant of partner',
    fiscaal: { pct: 50 }, btw: { pct: null, uitleg: 'enkel onder € 50 excl. btw per geschenk; nooit voor sterke drank of tabak' }, bron: 'K en B /klantgeschenken' },
  { key: 'auto', label: 'Autokosten', voorbeelden: 'leasing, onderhoud, banden, verzekering of taks van de wagen, carwash',
    fiscaal: { pct: null, uitleg: 'hangt af van de wagen (CO2, brandstof, aankoopdatum)' }, btw: { pct: null, uitleg: 'het beroepsgebruik, hoogstens 50%' }, bron: 'F' },
  { key: 'brandstof', label: 'Brandstof en laden', voorbeelden: 'tanken, laden van een elektrische wagen',
    fiscaal: { pct: null, uitleg: 'zoals de wagen' }, btw: { pct: null, uitleg: 'zoals de wagen, hoogstens 50%' }, bron: 'F' },
  { key: 'kledij', label: 'Kledij', voorbeelden: 'kleding die je ook privé kan dragen',
    fiscaal: { pct: 0, uitleg: 'enkel specifieke werkkledij (uniform, werkvest) is aftrekbaar' }, btw: { pct: 0 }, bron: 'K: kledij' },
  { key: 'boete', label: 'Boete', voorbeelden: 'verkeersboete, GAS-boete, administratieve boete',
    fiscaal: { pct: 0 }, btw: { pct: 0 }, bron: 'F' },
  { key: 'prive', label: 'Privé-uitgave', voorbeelden: 'iets voor privégebruik, niet voor het werk',
    fiscaal: { pct: 0 }, btw: { pct: 0 }, bron: 'K: enkel kosten om winst te verkrijgen of te behouden' },
  { key: 'anders', label: 'Nakijken', voorbeelden: 'past nergens zeker in',
    fiscaal: { pct: null, uitleg: 'vraag het aan de boekhouder' }, btw: { pct: null }, bron: '' },
]

export const isKostSoort = (v: unknown): v is string => typeof v === 'string' && KOST_SOORTEN.some((k) => k.key === v)
export const kostSoort = (v: unknown): KostSoort | null => KOST_SOORTEN.find((k) => k.key === v) ?? null

/** Korte tekst: "69%" of "hangt af". */
export const pctTekst = (a: Aftrek): string => (a.pct === null ? 'hangt af' : `${a.pct}%`)

/**
 * Wat er aftrekbaar is voor deze factuur, volgens de soort en het btw-regime
 * van het bedrijf. In de vrijstellingsregeling is er nooit btw terug te vorderen.
 * Btw verlegd (buitenlandse leverancier) in het normale regime: geen btw op de
 * factuur, je geeft ze aan en trekt ze in dezelfde aangifte weer af.
 */
export function aftrekVoor(soortKey: string | null, regime: BtwRegime, o: { btwVerlegd?: boolean } = {}): { soort: KostSoort; fiscaal: Aftrek; btw: Aftrek } | null {
  const soort = kostSoort(soortKey)
  if (!soort) return null
  let btw: Aftrek = soort.btw
  if (regime === 'vrijstelling') btw = { pct: 0, uitleg: 'vrijstellingsregeling: geen btw terug te vorderen' }
  else if (o.btwVerlegd && soort.btw.pct !== 0) btw = { pct: soort.btw.pct, uitleg: 'btw verlegd: aangeven en in dezelfde aangifte aftrekken' }
  return { soort, fiscaal: soort.fiscaal, btw }
}

/** Lijst voor de AI: "sleutel: label (voorbeelden)". */
export function soortenVoorAi(): string {
  return KOST_SOORTEN.map((k) => `- ${k.key}: ${k.label} (${k.voorbeelden})`).join('\n')
}

export type Regimes = Record<Entiteit, BtwRegime>
export const STANDAARD_REGIMES: Regimes = { bv: 'normaal', eenmanszaak: 'normaal' }

/** Instelling lezen: enkel geldige waarden, anders normaal. */
export function leesRegimes(v: unknown): Regimes {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    bv: isBtwRegime(o.bv) ? o.bv : STANDAARD_REGIMES.bv,
    eenmanszaak: isBtwRegime(o.eenmanszaak) ? o.eenmanszaak : STANDAARD_REGIMES.eenmanszaak,
  }
}
