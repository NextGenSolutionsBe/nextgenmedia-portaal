// Soort beroepskost per aankoopfactuur, met een SUGGESTIE van wat aftrekbaar
// is (client-safe, getest in tests/aankoopfacturen-entiteit.test.ts).
//
// De AI kiest enkel de soort (een sleutel uit KOST_SOORTEN). De percentages
// staan hier en nergens anders, met hun bron. Het blijft een voorstel om aan de
// boekhouder door te geven: die beslist, want veel hangt af van de situatie
// (beroepsgedeelte, welke wagen, wie er at …).
//
// Regels voor inkomstenjaar 2026 (aanslagjaar 2027), nagekeken op 10 dec 2026.
// De pagina's van FOD Financiën zelf waren niet leesbaar voor de app
// (botcontrole), dus de bronnen zijn:
//  WIB  = art. 49 en 53 WIB 92 (codex.vlaanderen.be)
//  BTW  = art. 45 WBTW (beperkingen op de aftrek), art. 56bis (vrijstelling)
//  BDO  = BDO, verworpen uitgaven AJ 2027 en de fiche aftrekbare kosten
//  K    = KBC, "Beroepskosten fiscaal aftrekbaar" en fiscaliteit bedrijfswagens
//  B    = beroepskosten.be (Accountable): klantgeschenken, telefoon, reiskosten
//  U    = Unizo ondernemersgids (btw-vrijstelling, autofiscaliteit)
//  X    = Xerius, aftrekbare kosten voor zelfstandigen

import type { Entiteit } from './model'

export type BtwRegime = 'normaal' | 'vrijstelling'
export const BTW_REGIMES: { key: BtwRegime; label: string; uitleg: string }[] = [
  { key: 'normaal', label: 'Normaal btw-regime', uitleg: 'Btw op aankopen voor het beroep is terug te vorderen.' },
  { key: 'vrijstelling', label: 'Vrijstellingsregeling kleine onderneming', uitleg: 'Jaaromzet onder € 25.000 (2026; € 26.000 in 2027). Je rekent geen btw aan en kan geen btw op aankopen terugvorderen; die btw is een kost.' },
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

const ALGEMEEN = 'WIB art. 49: gemaakt om belastbare inkomsten te verwerven of te behouden (K, X)'

export const KOST_SOORTEN: KostSoort[] = [
  { key: 'software', label: 'Software en abonnementen', voorbeelden: 'SaaS, AI-tools, licenties, hosting, domeinnamen, cloud, stockbeelden en muziek (Artlist), Adobe, Metricool, Supabase, Vercel',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: ALGEMEEN },
  { key: 'marketing', label: 'Advertenties en promotie', voorbeelden: 'Meta Ads, Google Ads, LinkedIn Ads, drukwerk, reclameartikelen met ons logo',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: 'K: promotiemateriaal 100%; BDO: reclameartikelen met de naam van de onderneming 100%' },
  { key: 'onderaanneming', label: 'Onderaanneming en freelancers', voorbeelden: 'werk van freelancers of andere bedrijven voor onze klanten',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: ALGEMEEN },
  { key: 'erelonen', label: 'Erelonen en advies', voorbeelden: 'boekhouder, advocaat, notaris, consultant, sociaal secretariaat',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: ALGEMEEN },
  { key: 'materiaal', label: 'Klein materiaal en kantoor', voorbeelden: 'kantoorbenodigdheden, kabels, kleine accessoires, verbruiksgoederen',
    fiscaal: { pct: 100 }, btw: { pct: 100 }, bron: ALGEMEEN },
  { key: 'investering', label: 'Investering (afschrijven)', voorbeelden: 'camera, lens, laptop, computer, meubilair, drone: duurzaam materiaal dat meerdere jaren meegaat',
    fiscaal: { pct: 100, uitleg: 'via afschrijving, meestal vanaf € 250 excl. btw (laptop over 3 jaar)' }, btw: { pct: 100 },
    bron: 'Geen wettelijke drempel; Accountable en B: afschrijven vanaf € 250 excl. btw. Een vennootschap schrijft pro rata af, niet degressief.' },
  { key: 'telecom', label: 'Telefoon en internet', voorbeelden: 'gsm-abonnement, internet, nieuwe gsm',
    fiscaal: { pct: null, uitleg: 'enkel het beroepsgedeelte (enkel zakelijk = 100%)' },
    btw: { pct: null, uitleg: 'het beroepsgedeelte; de wet legt geen vast percentage op' }, bron: 'X en U: beroepsgedeelte met een geloofwaardige verdeelsleutel; BTW art. 45 §1' },
  { key: 'huur', label: 'Huur, kantoor en energie', voorbeelden: 'huur van kantoor of coworking, elektriciteit, water, onderhoud van het kantoor',
    fiscaal: { pct: 100, uitleg: 'thuiskantoor: in verhouding tot de beroepsoppervlakte' }, btw: { pct: 100, uitleg: 'huur van een kantoor is meestal zonder btw' }, bron: 'X: kantoor 100%, thuiskantoor volgens oppervlakte' },
  { key: 'opleiding', label: 'Opleiding, seminarie en vakliteratuur', voorbeelden: 'cursus, seminarie, congres, vakboeken, vakbladen',
    fiscaal: { pct: 100, uitleg: 'als het rechtstreeks met het beroep te maken heeft' }, btw: { pct: 100 }, bron: 'K: seminaries; X: opleidingen die rechtstreeks met de activiteit verband houden' },
  { key: 'verzekering', label: 'Verzekering', voorbeelden: 'beroepsaansprakelijkheid, brandverzekering kantoor, materiaalverzekering',
    fiscaal: { pct: 100, uitleg: 'enkel wat de beroepsactiviteit dekt' }, btw: { pct: null, uitleg: 'verzekeringen zijn zonder btw' }, bron: 'X: verzekeringen die enkel de beroepsactiviteit dekken' },
  { key: 'bank', label: 'Bank- en betaalkosten', voorbeelden: 'bankkosten, Stripe-, PayPal- of Mollie-kosten, kredietkaart',
    fiscaal: { pct: 100 }, btw: { pct: null, uitleg: 'meestal zonder btw' }, bron: 'X: bankkosten 100%' },
  { key: 'reis', label: 'Reiskosten', voorbeelden: 'trein, vliegtuig, openbaar vervoer voor het werk',
    fiscaal: { pct: 100, uitleg: 'enkel zakelijke reizen; kosten van partner of gezin niet' }, btw: { pct: 100 }, bron: 'B /reiskosten' },
  { key: 'taxi', label: 'Taxi', voorbeelden: 'taxi, Uber of Bolt voor het werk',
    fiscaal: { pct: 75 }, btw: { pct: 100, uitleg: 'als de rit zakelijk is' }, bron: 'BDO: taxi volgt de autokosten met een tolerantie van 75%' },
  { key: 'hotel', label: 'Hotel en logies', voorbeelden: 'hotel, Airbnb tijdens een zakenreis of shoot',
    fiscaal: { pct: 100, uitleg: 'als de reis zakelijk is; maaltijden op de factuur apart = restaurant' }, btw: { pct: 0, uitleg: 'logies: geen btw-aftrek (uitzondering voor personeel dat buiten de onderneming werkt)' },
    bron: 'WIB art. 53 kent geen beperking; BTW art. 45 §3, 3°' },
  { key: 'restaurant', label: 'Restaurant', voorbeelden: 'zakenlunch, etentje met een klant, broodjes tijdens een shoot',
    fiscaal: { pct: 69, uitleg: 'maaltijden die op kantoor geleverd worden tellen als receptie (50%)' }, btw: { pct: 0, uitleg: 'geen btw-aftrek (uitzondering voor personeel dat buiten de onderneming werkt, met factuur op naam)' },
    bron: 'WIB art. 53 8°bis; BDO, K, U, X: 69%; BTW art. 45 §3' },
  { key: 'receptie', label: 'Receptie en evenement voor relaties', voorbeelden: 'receptie, feest of event voor klanten, catering daarvoor',
    fiscaal: { pct: 50, uitleg: 'een promotie-event met publicitair karakter kan 100% zijn' }, btw: { pct: 0, uitleg: 'behalve kosten die rechtstreeks de verkoop van onze diensten bevorderen' },
    bron: 'WIB art. 53 8°; BDO: receptie 50%; BTW art. 45 §3' },
  { key: 'geschenk', label: 'Relatiegeschenk', voorbeelden: 'cadeau, bloemen, wijn of cadeaubon voor een klant of partner',
    fiscaal: { pct: 50, uitleg: 'met ons logo en voor reclame = 100% (Advertenties)' }, btw: { pct: null, uitleg: 'enkel onder € 50 excl. btw, hoogstens één per relatie per jaar; nooit sterke drank of tabak' },
    bron: 'WIB art. 53 8°; BDO, K, B /klantgeschenken' },
  { key: 'gift', label: 'Gift aan een goed doel', voorbeelden: 'gift of sponsoring zonder tegenprestatie aan een erkende instelling',
    fiscaal: { pct: null, uitleg: 'geen kost: eenmanszaak 30% belastingvermindering (vanaf € 40), BV aftrek van het resultaat tot 5%' }, btw: { pct: 0 },
    bron: 'FOD Financiën (giften, via de zoekindex); WIB art. 200; BDO' },
  { key: 'auto', label: 'Autokosten', voorbeelden: 'leasing, onderhoud, banden, verzekering of taks van de wagen, carwash, parkeren',
    fiscaal: { pct: null, uitleg: 'hangt af van de wagen: elektrisch besteld vóór 2027 100%, fossiel besteld vanaf 2026 0%, oudere wagens volgens de CO2-uitstoot' },
    btw: { pct: null, uitleg: 'het beroepsgebruik, hoogstens 50% (of het forfait van 35%)' }, bron: 'K en U (autofiscaliteit), BDO; BTW art. 45 §2' },
  { key: 'brandstof', label: 'Brandstof en laden', voorbeelden: 'tanken, laden van een elektrische wagen',
    fiscaal: { pct: null, uitleg: 'zoals de wagen; fossiele brandstof voor een plug-in hoogstens 50%' }, btw: { pct: null, uitleg: 'zoals de wagen, hoogstens 50%' }, bron: 'BDO; K' },
  { key: 'kledij', label: 'Kledij', voorbeelden: 'kleding die je ook privé kan dragen',
    fiscaal: { pct: 0, uitleg: 'enkel specifieke werkkledij (uniform, werkvest) is aftrekbaar' }, btw: { pct: 0 }, bron: 'WIB art. 53 7°; K, BDO' },
  { key: 'boete', label: 'Boete', voorbeelden: 'verkeersboete, GAS-boete, administratieve boete',
    fiscaal: { pct: 0 }, btw: { pct: 0 }, bron: 'WIB art. 53 6°; BDO, X' },
  { key: 'prive', label: 'Privé-uitgave', voorbeelden: 'iets voor privégebruik, niet voor het werk',
    fiscaal: { pct: 0 }, btw: { pct: 0 }, bron: 'WIB art. 53 1°' },
  { key: 'anders', label: 'Nakijken', voorbeelden: 'past nergens zeker in',
    fiscaal: { pct: null, uitleg: 'vraag het aan de boekhouder' }, btw: { pct: null }, bron: '' },
]

export const isKostSoort = (v: unknown): v is string => typeof v === 'string' && KOST_SOORTEN.some((k) => k.key === v)
export const kostSoort = (v: unknown): KostSoort | null => KOST_SOORTEN.find((k) => k.key === v) ?? null

/** Korte tekst: "69%" of "hangt af". */
export const pctTekst = (a: Aftrek): string => (a.pct === null ? 'hangt af' : `${a.pct}%`)

/**
 * Wat er aftrekbaar is voor deze factuur, volgens de soort en het btw-regime
 * van het bedrijf. In de vrijstellingsregeling is er nooit btw terug te vorderen;
 * verlegde btw moet je daar wel aangeven en betalen (bijzondere aangifte 629).
 * Btw verlegd in het normale regime: geen btw op de factuur, je geeft ze aan en
 * trekt ze in dezelfde aangifte weer af.
 */
export function aftrekVoor(soortKey: string | null, regime: BtwRegime, o: { btwVerlegd?: boolean } = {}): { soort: KostSoort; fiscaal: Aftrek; btw: Aftrek } | null {
  const soort = kostSoort(soortKey)
  if (!soort) return null
  let btw: Aftrek = soort.btw
  if (regime === 'vrijstelling') {
    btw = o.btwVerlegd
      ? { pct: 0, uitleg: 'btw verlegd: aangeven en betalen via de bijzondere aangifte 629, niet terug te vorderen (wel een kost)' }
      : { pct: 0, uitleg: 'vrijstellingsregeling: geen btw terug te vorderen (wel een kost)' }
  } else if (o.btwVerlegd && soort.btw.pct !== 0) {
    btw = { pct: soort.btw.pct, uitleg: 'btw verlegd: aangeven en in dezelfde aangifte aftrekken' }
  }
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
