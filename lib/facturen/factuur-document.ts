// De verkoopfactuur als document — PUUR (client-safe, getest in tests/factuur-pdf.test.ts).
//
// Eén juridische entiteit (NextGen Agency BV) met twee handelsnamen: een factuur
// staat in de huisstijl van NextGenMedia of NextGenSolutions, maar de wettelijke
// gegevens van de BV staan er altijd op (KB nr. 1 art. 5, WVV art. 2:20).
//
// Hier staat wat er op de factuur komt en de controles die vóór de pdf lopen:
// een fout blokkeert (de pdf wordt niet gemaakt), een waarschuwing niet.
// Niets hiervan wijzigt een factuur: de pdf leest enkel.

import { berekenRegel, type FactuurRegel } from '@/lib/facturen/regels'
import { adresRegels, prestatieTekst, type ItemDetail } from '@/lib/facturatie/item-model'
import { normalizeBtw, isValidBelgianBtw } from '@/lib/btw'

/** De vaste gegevens van de BV (KBO: BE 1044.961.303, opgericht 6 nov 2026). */
export const FACTUUR_AFZENDER = {
  vennootschap: 'NextGen Agency BV',
  straat: 'Roosterstraat 12',
  postcode: '3510',
  gemeente: 'Hasselt',
  land: 'België',
  landCode: 'BE',
  ondernemingsnummer: '1044.961.303',
  btw: 'BE 1044.961.303',
  btwRuw: 'BE1044961303',
  /** WVV art. 2:20: RPR + de ondernemingsrechtbank van de zetel (Hasselt valt onder Antwerpen, afdeling Hasselt). */
  rpr: 'RPR Antwerpen, afdeling Hasselt',
  iban: 'BE19 7310 8094 0512',
  bic: 'KREDBEBB',
  email: 'legal@nextgenmedia.be',
  telefoon: '+32 469 66 99 19',
} as const

export type FactuurMerk = 'nextgenmedia' | 'nextgensolutions'
export const FACTUUR_MERKEN: FactuurMerk[] = ['nextgenmedia', 'nextgensolutions']
export const isFactuurMerk = (v: unknown): v is FactuurMerk => v === 'nextgenmedia' || v === 'nextgensolutions'

export const MERK_INFO: Record<FactuurMerk, { naam: string; omschrijving: string; website: string }> = {
  nextgenmedia: { naam: 'NextGenMedia', omschrijving: 'Marketing, content en advertising', website: 'nextgenmedia.be' },
  nextgensolutions: { naam: 'NextGenSolutions', omschrijving: 'AI, software en automatisatie', website: 'nextgensolutions.be' },
}

/** Welke huisstijl: het bedrijf van de factuur; Algemeen of leeg = geen keuze (de gebruiker kiest). */
export function merkVanBedrijf(bedrijf: string | null | undefined): FactuurMerk | null {
  return isFactuurMerk(bedrijf) ? bedrijf : null
}

// ── Land en btw ──────────────────────────────────────────────────────────────

const EU = new Set(['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'GR', 'ES', 'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'])
export const isEuLand = (code: string | null | undefined): boolean => !!code && EU.has(code)

const LANDEN: Record<string, string> = {
  BE: 'België', NL: 'Nederland', DE: 'Duitsland', FR: 'Frankrijk', LU: 'Luxemburg', AT: 'Oostenrijk', IT: 'Italië', ES: 'Spanje',
  PT: 'Portugal', IE: 'Ierland', DK: 'Denemarken', SE: 'Zweden', FI: 'Finland', PL: 'Polen', CZ: 'Tsjechië', SK: 'Slowakije',
  HU: 'Hongarije', RO: 'Roemenië', BG: 'Bulgarije', GR: 'Griekenland', HR: 'Kroatië', SI: 'Slovenië', EE: 'Estland', LV: 'Letland',
  LT: 'Litouwen', CY: 'Cyprus', MT: 'Malta', GB: 'Verenigd Koninkrijk', CH: 'Zwitserland', NO: 'Noorwegen', US: 'Verenigde Staten',
  CA: 'Canada', AE: 'Verenigde Arabische Emiraten', TR: 'Turkije', AU: 'Australië',
}
/** Namen zoals mensen ze typen (kleine letters, zonder accenten) → landcode. */
const NAAM_NAAR_CODE: Record<string, string> = {
  belgie: 'BE', belgium: 'BE', belgique: 'BE', belgien: 'BE', nederland: 'NL', netherlands: 'NL', 'the netherlands': 'NL', holland: 'NL', 'pays-bas': 'NL',
  duitsland: 'DE', germany: 'DE', deutschland: 'DE', allemagne: 'DE', frankrijk: 'FR', france: 'FR', luxemburg: 'LU', luxembourg: 'LU',
  oostenrijk: 'AT', austria: 'AT', italie: 'IT', italy: 'IT', spanje: 'ES', spain: 'ES', portugal: 'PT', ierland: 'IE', ireland: 'IE',
  denemarken: 'DK', denmark: 'DK', zweden: 'SE', sweden: 'SE', finland: 'FI', polen: 'PL', poland: 'PL', tsjechie: 'CZ', griekenland: 'GR', greece: 'GR',
  'verenigd koninkrijk': 'GB', 'united kingdom': 'GB', engeland: 'GB', england: 'GB', uk: 'GB', zwitserland: 'CH', switzerland: 'CH', schweiz: 'CH', suisse: 'CH',
  noorwegen: 'NO', norway: 'NO', 'verenigde staten': 'US', 'united states': 'US', usa: 'US', vs: 'US', canada: 'CA', turkije: 'TR', australie: 'AU',
}
const zonderAccent = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Landcode van de klant: het ingevulde land, anders de landcode van het btw-nummer. Onbekend = null. */
export function landCodeVan(k: { land?: string | null; btw?: string | null } | null): string | null {
  if (!k) return null
  const land = (k.land ?? '').trim()
  if (land) {
    if (/^[A-Za-z]{2}$/.test(land)) return land.toUpperCase() === 'EL' ? 'GR' : land.toUpperCase()
    const c = NAAM_NAAR_CODE[zonderAccent(land).replace(/\s+/g, ' ')]
    if (c) return c
  }
  const btw = normalizeBtw(k.btw)
  const prefix = btw.slice(0, 2)
  if (/^[A-Z]{2}$/.test(prefix)) return prefix === 'EL' ? 'GR' : prefix === 'XI' ? 'GB' : prefix
  return null
}
export const landNaam = (code: string | null, ingevuld?: string | null): string => (ingevuld?.trim() || (code ? LANDEN[code] ?? code : ''))

/** Een btw-nummer zoals het op de factuur hoort: BE 0123.456.789, anders het genormaliseerde nummer. */
export function btwOpFactuur(v: string | null | undefined): string {
  const n = normalizeBtw(v)
  if (/^BE\d{10}$/.test(n)) return `BE ${n.slice(2, 6)}.${n.slice(6, 9)}.${n.slice(9)}`
  return n
}

/** Het btw-regime van de factuur, afgeleid uit de klant (nooit gegokt). */
export type BtwRegime = 'binnenland' | 'eu_verlegd' | 'buiten_eu' | 'onbekend'

export const VERMELDING = {
  eu_verlegd: 'Btw verlegd: intracommunautaire levering van diensten, art. 21, § 2 van het Btw-Wetboek. De btw is verschuldigd door de afnemer.',
  buiten_eu: 'Niet onderworpen aan Belgische btw: dienst aan een onderneming buiten de EU, art. 21, § 2 van het Btw-Wetboek.',
} as const

export const BELGISCHE_TARIEVEN = [0, 6, 12, 21]

// ── Betaling ─────────────────────────────────────────────────────────────────

/** Gestructureerde mededeling uit het factuurnummer: 10 cijfers + controlegetal (mod 97, 0 wordt 97). */
export function gestructureerdeMededeling(nummer: string): string | null {
  const cijfers = String(nummer ?? '').replace(/\D/g, '')
  if (!cijfers) return null
  const basis = cijfers.slice(-10).padStart(10, '0')
  let rest = 0
  for (const c of basis) rest = (rest * 10 + Number(c)) % 97
  const controle = String(rest === 0 ? 97 : rest).padStart(2, '0')
  const v = basis + controle
  return `+++${v.slice(0, 3)}/${v.slice(3, 7)}/${v.slice(7)}+++`
}

/** Klopt een gestructureerde mededeling? (12 cijfers, laatste twee = eerste tien mod 97, 0 = 97) */
export function isGeldigeMededeling(v: string): boolean {
  const c = v.replace(/\D/g, '')
  if (c.length !== 12) return false
  let rest = 0
  for (const x of c.slice(0, 10)) rest = (rest * 10 + Number(x)) % 97
  return (rest === 0 ? 97 : rest) === Number(c.slice(10))
}

/** De tekst achter de QR-code "Scan & betaal" (EPC-QR, SEPA-overschrijving, versie 002, UTF-8). */
export function epcQrTekst(o: { naam: string; iban: string; bic: string; bedrag: number; mededeling: string | null }): string | null {
  if (!(o.bedrag >= 0.01) || o.bedrag > 999_999_999.99) return null
  return [
    'BCD', '002', '1', 'SCT', o.bic.replace(/\s+/g, ''), o.naam.slice(0, 70), o.iban.replace(/\s+/g, ''),
    `EUR${o.bedrag.toFixed(2)}`, '', '', (o.mededeling ?? '').slice(0, 140),
  ].join('\n')
}

// ── Het document ─────────────────────────────────────────────────────────────

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const datumBe = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d)
export function plusDagen(d: string, n: number): string {
  const t = new Date(`${d.slice(0, 10)}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

/** Totalen van de factuur: btw per tarief op het totaal van dat tarief (zoals Peppol, EN 16931 BR-CO-17). */
export type FactuurTotalen = { excl: number; btw: number; incl: number; perBtw: { pct: number; excl: number; btw: number }[] }

export function factuurTotalen(regels: FactuurRegel[]): FactuurTotalen {
  const per = new Map<number, number>()
  for (const r of regels) {
    const c = Math.round(berekenRegel(r).excl * 100)
    per.set(r.btw_pct, (per.get(r.btw_pct) ?? 0) + c)
  }
  const perBtw = [...per.entries()].sort((a, b) => b[0] - a[0]).map(([pct, excl]) => ({ pct, excl, btw: Math.round(excl * pct / 100) }))
  const excl = perBtw.reduce((n, p) => n + p.excl, 0)
  const btw = perBtw.reduce((n, p) => n + p.btw, 0)
  return { excl: excl / 100, btw: btw / 100, incl: (excl + btw) / 100, perBtw: perBtw.map((p) => ({ pct: p.pct, excl: p.excl / 100, btw: p.btw / 100 })) }
}

export type FactuurKlant = {
  naam: string; contact: string | null; straat: string | null; postcode: string | null; gemeente: string | null
  land: string; landCode: string | null; btw: string | null; email: string | null
  /** Het btw-nummer zonder opmaak (BE0403170701), voor Peppol. */
  btwRuw: string | null
}

export type FactuurDocument = {
  merk: FactuurMerk
  nummer: string
  datum: string
  vervaldatum: string
  betaaltermijn: number
  klant: FactuurKlant
  /** Uw referentie (enkel als ze iets anders zegt dan de bestelbon). */
  referentie: string | null
  /** Het bestelbonnummer: van het contract, anders de referentie van het item. Komt altijd op de factuur. */
  bestelbon: string | null
  periode: string | null
  /** De periode als datums (voor Peppol), enkel als ze vaststaat. */
  periodeVan: string | null
  periodeTot: string | null
  titel: string | null
  regels: FactuurRegel[]
  totalen: FactuurTotalen
  regime: BtwRegime
  mededeling: string | null
  qr: string | null
  /** Vrije tekst van het item die op de factuur hoort. */
  opmerking: string | null
  /** Wettelijke vermeldingen (btw verlegd, niet onderworpen). */
  vermeldingen: string[]
}

export type FactuurUitkomst = { fouten: string[]; waarschuwingen: string[]; doc: FactuurDocument | null }

const leeg = (v: string | null | undefined) => !String(v ?? '').trim()

const zonderOpmaak = (s: string) => s.toLowerCase().replace(/[\s.\-_/:]/g, '')

/**
 * Bestelbon en referentie op de factuur. De bestelbon van het contract staat er
 * altijd op, ook als de referentie van het item leeg is of iets anders zegt.
 * Zegt de referentie hetzelfde als de bestelbon, dan staat ze er één keer.
 */
export function referenties(klantReferentie: string | null | undefined, bestelbon: string | null | undefined): { bestelbon: string | null; referentie: string | null } {
  const kr = String(klantReferentie ?? '').trim()
  const bb = String(bestelbon ?? '').trim()
  if (!bb) return { bestelbon: null, referentie: kr || null }
  if (!kr || zonderOpmaak(kr) === zonderOpmaak(bb) || zonderOpmaak(kr) === zonderOpmaak(`bestelbon${bb}`)) return { bestelbon: bb, referentie: null }
  return { bestelbon: bb, referentie: kr }
}

/** De periode op de factuur: van–tot, of een maand ("december 2026"). */
export function periodeOpFactuur(d: Pick<ItemDetail, 'prestatie_van' | 'prestatie_tot' | 'periode'>): string | null {
  const p = prestatieTekst(d)
  if (p) return p
  const m = /^(\d{4})-(\d{2})$/.exec(d.periode ?? '')
  return m ? `${MAANDEN[Number(m[2]) - 1]} ${m[1]}` : null
}

/** De periode als datums: van–tot, of de eerste en laatste dag van de maand. */
export function periodeDatums(d: Pick<ItemDetail, 'prestatie_van' | 'prestatie_tot' | 'periode'>): { periodeVan: string | null; periodeTot: string | null } {
  const iso = /^\d{4}-\d{2}-\d{2}$/
  const van = d.prestatie_van?.slice(0, 10) ?? '', tot = d.prestatie_tot?.slice(0, 10) ?? ''
  if (iso.test(van) && iso.test(tot) && van <= tot) return { periodeVan: van, periodeTot: tot }
  const m = /^(\d{4})-(\d{2})$/.exec(d.periode ?? '')
  if (m) {
    const laatste = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate()
    return { periodeVan: `${m[1]}-${m[2]}-01`, periodeTot: `${m[1]}-${m[2]}-${String(laatste).padStart(2, '0')}` }
  }
  return { periodeVan: null, periodeTot: null }
}

/**
 * Alle controles en, als er geen fout is, het document. `nummer` en `datum`
 * komen van wie de pdf maakt (het nummer uit het veld, de datum van vandaag of
 * van het moment van factureren).
 */
export function bouwFactuur(d: ItemDetail, o: { merk: FactuurMerk; nummer: string; datum: string }): FactuurUitkomst {
  const fouten: string[] = []
  const waarschuwingen: string[] = []
  const nummer = String(o.nummer ?? '').trim()
  const k = d.klant

  // Verplichte gegevens (KB nr. 1 art. 5).
  if (!nummer) fouten.push('Vul eerst het factuurnummer in.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.datum)) fouten.push('De factuurdatum ontbreekt.')
  if (!k) fouten.push('Er is geen klant gekoppeld.')
  if (k && leeg(k.naam)) fouten.push('De naam van de klant ontbreekt.')
  if (k && (leeg(k.straat) || leeg(k.postcode) || leeg(k.gemeente))) fouten.push(`Het facturatieadres van ${k.naam} is niet volledig (straat, postcode en gemeente). Vul het aan bij de klant.`)
  if (d.regels.length === 0) fouten.push('Er staat nog geen enkel artikel op.')
  d.regels.forEach((r, i) => {
    const naam = r.artikel || r.omschrijving || `regel ${i + 1}`
    if (!r.artikel && !r.omschrijving) fouten.push(`Regel ${i + 1} heeft geen naam of omschrijving.`)
    if (!(r.aantal > 0)) fouten.push(`Regel ${i + 1} (${naam}) heeft geen aantal.`)
    if (!(r.prijs_excl >= 0) || !Number.isFinite(r.prijs_excl)) fouten.push(`Regel ${i + 1} (${naam}) heeft geen geldige prijs.`)
    if (!BELGISCHE_TARIEVEN.includes(r.btw_pct)) fouten.push(`Regel ${i + 1} (${naam}): ${r.btw_pct}% btw bestaat niet in België (21, 12, 6 of 0).`)
    else if (r.btw_pct === 6 || r.btw_pct === 12) fouten.push(`Regel ${i + 1} (${naam}) staat op ${r.btw_pct}% btw. Een verlaagd tarief kan enkel met een wettelijke grondslag (KB nr. 20); marketing, content, software en consultancy zijn 21%. Pas het tarief aan of vraag het na bij de boekhouder.`)
  })
  const totalen = factuurTotalen(d.regels)
  if (d.regels.length > 0 && !(totalen.excl > 0)) fouten.push('Het totaal is € 0,00. Een factuur heeft een bedrag.')

  // Btw-regime uit de klant.
  const landCode = landCodeVan(k)
  const btwNorm = normalizeBtw(k?.btw)
  const btwLand = /^[A-Z]{2}/.test(btwNorm) ? (btwNorm.slice(0, 2) === 'EL' ? 'GR' : btwNorm.slice(0, 2)) : null
  const regime: BtwRegime = !landCode ? 'onbekend' : landCode === 'BE' ? 'binnenland' : isEuLand(landCode) ? 'eu_verlegd' : 'buiten_eu'
  const nul = d.regels.filter((r) => r.btw_pct === 0)
  const metBtw = d.regels.filter((r) => r.btw_pct > 0)

  if (btwNorm.startsWith('BE') && !isValidBelgianBtw(btwNorm)) fouten.push(`Het btw-nummer van ${k?.naam ?? 'de klant'} (${k?.btw}) klopt niet. Kijk het na bij de klant.`)
  if (k && regime === 'binnenland' && !btwNorm) waarschuwingen.push(`${k.naam} heeft geen btw-nummer. Dat is enkel juist als de klant een particulier is.`)

  if (nul.length > 0) {
    if (regime === 'onbekend') fouten.push(`Er staat een regel op 0% btw, maar we weten niet in welk land ${k?.naam ?? 'de klant'} zit. Vul het land of het btw-nummer in bij de klant.`)
    else if (regime === 'binnenland') fouten.push(`Er staat een regel op 0% btw voor een Belgische klant. Dat kan enkel met een wettelijke grondslag (vrijstelling of verlegging) en die kent de app niet. Zet de btw op 21% of vraag het na bij de boekhouder.`)
    else if (regime === 'eu_verlegd') {
      if (!btwNorm || btwLand === 'BE' || !isEuLand(btwLand)) fouten.push(`Btw verleggen naar een klant in ${landNaam(landCode)} kan enkel als die een btw-nummer uit de EU heeft. Vul het btw-nummer in bij de klant, of reken 21% aan als het een particulier is.`)
      else if (btwLand !== landCode) waarschuwingen.push(`Het btw-nummer van ${k?.naam} is van ${landNaam(btwLand)}, het adres van ${landNaam(landCode)}. Kijk na wat klopt.`)
    } else if (regime === 'buiten_eu') waarschuwingen.push(`Klant buiten de EU: geen Belgische btw kan enkel als ${k?.naam} een onderneming is. Bewaar daar een bewijs van.`)
  }
  if (metBtw.length > 0 && regime === 'eu_verlegd' && btwNorm && btwLand !== 'BE') waarschuwingen.push(`${k?.naam} is een onderneming in ${landNaam(landCode)}: diensten aan een onderneming in de EU zijn meestal btw verlegd (0%). Kijk de btw na.`)
  if (metBtw.length > 0 && regime === 'buiten_eu') waarschuwingen.push(`${k?.naam} zit buiten de EU: diensten aan een onderneming daar zijn meestal niet onderworpen aan Belgische btw. Kijk de btw na.`)
  if (d.betaaltermijn > 60) waarschuwingen.push(`De betaaltermijn is ${d.betaaltermijn} dagen. Tussen ondernemingen is 60 dagen in principe het maximum.`)

  const vermeldingen: string[] = []
  if (nul.length > 0 && regime === 'eu_verlegd') vermeldingen.push(VERMELDING.eu_verlegd)
  if (nul.length > 0 && regime === 'buiten_eu') vermeldingen.push(VERMELDING.buiten_eu)

  if (fouten.length > 0 || !k) return { fouten, waarschuwingen, doc: null }

  const mededeling = gestructureerdeMededeling(nummer)
  const doc: FactuurDocument = {
    merk: o.merk,
    nummer,
    datum: o.datum,
    vervaldatum: plusDagen(o.datum, Math.max(0, d.betaaltermijn)),
    betaaltermijn: Math.max(0, d.betaaltermijn),
    klant: {
      naam: k.naam.trim(), contact: k.contact?.trim() || null, straat: k.straat?.trim() || null, postcode: k.postcode?.trim() || null,
      gemeente: k.gemeente?.trim() || null, land: landNaam(landCode, k.land), landCode, btw: btwNorm ? btwOpFactuur(btwNorm) : null,
      email: (k.facturatie_email || k.email)?.trim() || null, btwRuw: btwNorm || null,
    },
    ...referenties(d.klant_referentie, d.bestelbon),
    periode: periodeOpFactuur(d),
    ...periodeDatums(d),
    titel: d.titel?.trim() || null,
    regels: d.regels,
    totalen,
    regime,
    mededeling,
    qr: epcQrTekst({ naam: FACTUUR_AFZENDER.vennootschap, iban: FACTUUR_AFZENDER.iban, bic: FACTUUR_AFZENDER.bic, bedrag: totalen.incl, mededeling }),
    opmerking: d.mededeling?.trim() || null,
    vermeldingen,
  }
  return { fouten, waarschuwingen, doc }
}

/** Bedrag zoals op de factuur: € 1.234,50. */
export const euroBe = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Eenheidsprijs: twee decimalen, of tot vier bij een kilometertarief (€ 0,4415). */
export const eenheidsprijsBe = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
export const getalBe = (n: number) => n.toLocaleString('nl-BE', { maximumFractionDigits: 4 })
export const regelBedrag = (r: FactuurRegel) => berekenRegel(r).excl

/** Bestandsnaam: "Factuur 2027-0017 NextGenMedia Klantnaam.pdf" (ASCII-veilig in de header). */
export function factuurBestandsnaam(doc: Pick<FactuurDocument, 'nummer' | 'merk' | 'klant'>): string {
  const klant = doc.klant.naam.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return `Factuur ${doc.nummer} ${MERK_INFO[doc.merk].naam} ${klant}.pdf`
}

/** De vaste teksten onderaan (handelsnaam, betaling, overgang van de eenmanszaak). */
export function onderaanTeksten(doc: FactuurDocument): { bedrijf: string; betaling: string; overgang: string | null } {
  const m = MERK_INFO[doc.merk]
  const a = FACTUUR_AFZENDER
  return {
    bedrijf: `${m.naam} is een handelsnaam van ${a.vennootschap}, ${a.straat}, ${a.postcode} ${a.gemeente}, ${a.land}. Ondernemingsnummer ${a.ondernemingsnummer}, ${a.rpr}. Meer info: ${m.website}`,
    betaling: `Gelieve het openstaande bedrag vóór de vervaldatum over te schrijven op IBAN ${a.iban}${doc.mededeling ? `, met de mededeling ${doc.mededeling}` : `, met vermelding van het factuurnummer`}. Vragen over deze factuur? Mail naar ${a.email}.`,
    overgang: doc.merk === 'nextgenmedia'
      ? `NextGenMedia was de handelsnaam van de eenmanszaak van Bram Reinquin, met btw-nummer BE 1016.637.895. Vanaf 1 december 2026 worden nieuwe facturen uitgereikt door ${a.vennootschap}, met maatschappelijke zetel te ${a.straat}, ${a.postcode} ${a.gemeente}, ${a.land}, en ondernemings- en btw-nummer ${a.btw}. Het oude btw-nummer hoort bij de eenmanszaak en is niet van toepassing op facturen die door ${a.vennootschap} worden uitgereikt.`
      : null,
  }
}

export { adresRegels }
