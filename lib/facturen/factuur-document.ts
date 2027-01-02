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
import { VERMELDING_CREDIT, alsCredit, alsPositief, type CreditInfo } from '@/lib/facturen/creditnota'
import { heeftEuVorm, normalizeBtw, isValidBelgianBtw } from '@/lib/btw'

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
  'groot-brittannie': 'GB', 'great britain': 'GB', schotland: 'GB', scotland: 'GB', wales: 'GB', 'noord-ierland': 'GB', 'northern ireland': 'GB', vlaanderen: 'BE', wallonie: 'BE', 'czech republic': 'CZ', slovakije: 'SK',
  hongkong: 'HK', 'hong kong': 'HK', macau: 'MO', dubai: 'AE', 'abu dhabi': 'AE', vae: 'AE', uae: 'AE', 'the united kingdom': 'GB', amerika: 'US',
  noorwegen: 'NO', norway: 'NO', 'verenigde staten': 'US', 'united states': 'US', usa: 'US', vs: 'US', canada: 'CA', turkije: 'TR', australie: 'AU',
}
const zonderAccent = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** Elk land van de wereld in het Nederlands, Engels, Frans en Duits (eerste gebruik). */
let wereld: Map<string, string> | null = null
function alleLanden(): Map<string, string> {
  if (wereld) return wereld
  wereld = new Map()
  const talen = ['nl', 'en', 'fr', 'de'].map((t) => new Intl.DisplayNames([t], { type: 'region' }))
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b)
    if (!isLandcode(code)) continue
    for (const t of talen) { const s = zonderAccent(t.of(code) ?? ''); if (!wereld.has(s)) wereld.set(s, code) }
  }
  return wereld
}
let landNamen: Intl.DisplayNames | null = null
/** Een bestaande landcode (geen verouderde zoals DD, geen groep zoals EU). */
const isLandcode = (c: string): boolean => {
  if (['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ'].includes(c)) return false
  try { return Intl.getCanonicalLocales(`und-${c}`)[0] === `und-${c}` && (landNamen ??= new Intl.DisplayNames(['en'], { type: 'region' })).of(c) !== c } catch { return false }
}

/** Het ingevulde land als code, null als we het niet kennen. Monaco hoort voor de btw bij Frankrijk, het eiland Man bij het Verenigd Koninkrijk. */
function codeUitLand(land: string): string | null {
  const t = zonderAccent(land).replace(/\s+/g, ' ')
  const s = t.toUpperCase()
  const c = s === 'EL' ? 'GR' : s === 'UK' ? 'GB' : /^[A-Z]{2}$/.test(s) && isLandcode(s) ? s : NAAM_NAAR_CODE[t] ?? alleLanden().get(t) ?? null
  return c === 'MC' ? 'FR' : c === 'IM' ? 'GB' : c
}

/**
 * Het land van een btw-nummer. Enkel bij een vorm die we kennen: tekst zoals "nvt", of een tikfout in een Belgisch
 * nummer (BR in plaats van BE), is nooit zomaar een ander land.
 */
function landUitBtw(btw: string | null | undefined): string | null {
  const n = normalizeBtw(btw), p = n.slice(0, 2) === 'EL' ? 'GR' : n.slice(0, 2)
  if (/^(GB|XI)(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/.test(n)) return 'GB'
  if (/^CHE\d{9}(MWST|TVA|IVA)?$/.test(n)) return 'CH'
  if (/^NO\d{9}MVA$/.test(n)) return 'NO'
  return isEuLand(p) && (heeftEuVorm(n) || n.replace(/\D/g, '').length >= 4) ? p : null
}

/** Landcode van de klant: het ingevulde land, anders de landcode van het btw-nummer. Onbekend = null. */
export function landCodeVan(k: { land?: string | null; btw?: string | null } | null): string | null {
  if (!k) return null
  return (k.land?.trim() ? codeUitLand(k.land) : null) ?? landUitBtw(k.btw)
}
export const landNaam = (code: string | null, ingevuld?: string | null): string => (ingevuld?.trim() || (code ? LANDEN[code] ?? new Intl.DisplayNames(['nl'], { type: 'region' }).of(code) ?? code : ''))

/** Een btw-nummer zoals het op de factuur hoort: BE 0123.456.789, anders het genormaliseerde nummer. */
export function btwOpFactuur(v: string | null | undefined): string {
  const n = normalizeBtw(v)
  if (/^BE\d{10}$/.test(n)) return `BE ${n.slice(2, 6)}.${n.slice(6, 9)}.${n.slice(9)}`
  return n
}

/** Het btw-regime van de factuur, afgeleid uit de klant (nooit gegokt). */
export type BtwRegime = 'binnenland' | 'eu_verlegd' | 'eu_particulier' | 'buiten_eu' | 'onbekend'

export type BtwStand = {
  regime: BtwRegime
  landCode: string | null
  /** Er mag geen Belgische btw op: een onderneming in een ander EU-land (verlegd) of buiten de EU. */
  nul: boolean
  /** Wat eerst rechtgezet moet worden bij de klant, want zo kennen we de juiste btw niet. */
  fout: string | null
}

/**
 * Welke btw hoort bij deze klant? Diensten aan een onderneming zijn belastbaar waar die onderneming zit
 * (Btw-Wetboek art. 21, § 2): in een ander EU-land verlegd, buiten de EU niet onderworpen. Een particulier
 * in de EU betaalt Belgische btw (art. 21bis, § 1). Het land van de klant telt, zijn btw-nummer bewijst dat
 * hij een onderneming is. Spreken die twee elkaar tegen, dan kiest de app niets.
 */
export function btwStand(k: { naam?: string | null; land?: string | null; btw?: string | null } | null | undefined): BtwStand {
  const landTekst = k?.land?.trim() ?? '', nummer = normalizeBtw(k?.btw), wie = k?.naam?.trim() || 'de klant'
  const landCode = landCodeVan(k ?? null), vanNummer = landUitBtw(k?.btw)
  const uit = (regime: BtwRegime, nul = false, fout: string | null = null): BtwStand => ({ regime, landCode, nul, fout })
  // Kennen we de schrijfwijze van het land niet, dan zegt een volledig btw-nummer het ook.
  if (landTekst && !codeUitLand(landTekst) && !(vanNummer && (!isEuLand(vanNummer) || heeftEuVorm(nummer)))) return uit('onbekend', false, `Het land van ${wie} (“${landTekst}”) kennen we niet, en daar hangt de btw van af. Schrijf het voluit bij de klant, bv. Nederland of Verenigd Koninkrijk.`)
  if (!landCode) return uit('onbekend')
  if (!isEuLand(landCode)) return uit('buiten_eu', nummer.replace(/\D/g, '').length >= 4)
  if (vanNummer && vanNummer !== landCode) {
    return uit(landCode === 'BE' ? 'binnenland' : 'eu_verlegd', false, `Het btw-nummer van ${wie} is van ${landNaam(vanNummer)}, maar het adres is in ${landNaam(landCode)}. Daar hangt de btw van af. Zet bij de klant het land van de zetel en het btw-nummer van dat land.`)
  }
  if (landCode === 'BE') return uit('binnenland')
  if (heeftEuVorm(nummer)) return uit('eu_verlegd', true)
  if (/\d/.test(nummer)) return uit('eu_verlegd', false, `Het btw-nummer van ${wie} (${k?.btw}) klopt niet voor ${landNaam(landCode)}. Zonder juist btw-nummer kan de btw niet verlegd worden. Kijk het na bij de klant.`)
  return uit('eu_particulier')
}

/** Waarom deze klant geen Belgische btw krijgt (bij `nul`), voor op het scherm. */
export const waaromNul = (k: { naam?: string | null; land?: string | null; btw?: string | null }): string => {
  const s = btwStand(k), wie = k.naam?.trim() || 'De klant'
  return s.regime === 'buiten_eu' ? `${wie} is een onderneming buiten de EU: er komt geen Belgische btw op (0%).` : `${wie} is een onderneming in ${landNaam(s.landCode)}: de btw is verlegd (0%).`
}

export const VERMELDING = {
  eu_verlegd: 'Btw verlegd (reverse charge): intracommunautaire dienst, art. 21, § 2 van het Btw-Wetboek en art. 196 van Richtlijn 2006/112/EG. De btw is verschuldigd door de afnemer.',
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
  /** Wettelijke vermeldingen (btw verlegd, niet onderworpen, btw terug te storten). */
  vermeldingen: string[]
  /** Enkel bij een creditnota: de factuur waar ze bij hoort. De bedragen zijn dan positief, zonder betaling. */
  credit?: CreditInfo | null
}

export const docWoord = (d: { credit?: unknown }): 'Factuur' | 'Creditnota' => (d.credit ? 'Creditnota' : 'Factuur')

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
 * van het moment van factureren). `uitgereikt` = de klant heeft ze al: dan
 * tonen we ze zoals ze vertrok, zonder nieuwe eisen aan de klantgegevens van nu.
 */
export function bouwFactuur(item: ItemDetail, opties: { merk: FactuurMerk; nummer: string; datum: string; uitgereikt?: boolean }): FactuurUitkomst {
  const credit = item.credit ?? null
  // Een creditnota volgt de btw van haar factuur, ook als de klantgegevens intussen anders zijn, en krijgt dus geen nieuwe btw-eisen.
  const d = credit ? { ...item, regels: alsPositief(item.regels) } : item
  const o = credit ? { ...opties, uitgereikt: true } : opties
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
  const btwNorm = normalizeBtw(k?.btw)
  const { regime, landCode, nul: geenBtw, fout: klantFout } = btwStand(k)
  if (k && klantFout && !o.uitgereikt) fouten.push(klantFout)
  const nul = d.regels.filter((r) => r.btw_pct === 0)
  const metBtw = d.regels.filter((r) => r.btw_pct > 0)

  if (btwNorm.startsWith('BE') && !isValidBelgianBtw(btwNorm)) fouten.push(`Het btw-nummer van ${k?.naam ?? 'de klant'} (${k?.btw}) klopt niet. Kijk het na bij de klant.`)
  if (k && regime === 'binnenland' && !btwNorm) waarschuwingen.push(`${k.naam} heeft geen btw-nummer. Dat is enkel juist als de klant een particulier is.`)

  if (nul.length > 0 && !klantFout && !o.uitgereikt) {
    if (regime === 'onbekend') fouten.push(`Er staat een regel op 0% btw, maar we weten niet in welk land ${k?.naam ?? 'de klant'} zit. Vul het land of het btw-nummer in bij de klant.`)
    else if (regime === 'binnenland') fouten.push(`Er staat een regel op 0% btw voor een Belgische klant. Dat kan enkel met een wettelijke grondslag (vrijstelling of verlegging) en die kent de app niet. Zet de btw op 21% of vraag het na bij de boekhouder.`)
    else if (regime === 'eu_particulier') fouten.push(`Btw verleggen naar een klant in ${landNaam(landCode)} kan enkel als die een btw-nummer uit de EU heeft. Vul het btw-nummer in bij de klant, of reken 21% aan als het een particulier is.`)
    else if (regime === 'buiten_eu' && !geenBtw) waarschuwingen.push(`Klant buiten de EU: geen Belgische btw kan enkel als ${k?.naam} een onderneming is. Bewaar daar een bewijs van.`)
  }
  if (!credit && metBtw.length > 0 && regime === 'eu_verlegd' && geenBtw) waarschuwingen.push(`${k?.naam} is een onderneming in ${landNaam(landCode)}: diensten aan een onderneming in de EU zijn btw verlegd (0%). Kijk de btw na.`)
  if (!credit && metBtw.length > 0 && regime === 'eu_particulier') waarschuwingen.push(`${k?.naam} zit in ${landNaam(landCode)} en heeft geen btw-nummer. Belgische btw is enkel juist voor een particulier. Is het een onderneming, vul dan eerst het btw-nummer in bij de klant.`)
  if (!credit && k && metBtw.length > 0 && regime === 'onbekend' && !klantFout) waarschuwingen.push(`Het land van ${k.naam} is niet ingevuld. Belgische btw klopt enkel voor een klant in België of een particulier in de EU.`)
  if (!credit && metBtw.length > 0 && regime === 'buiten_eu') waarschuwingen.push(`${k?.naam} zit buiten de EU: diensten aan een onderneming daar zijn meestal niet onderworpen aan Belgische btw. Kijk de btw na.`)
  if (d.betaaltermijn > 60 && !credit) waarschuwingen.push(`De betaaltermijn is ${d.betaaltermijn} dagen. Tussen ondernemingen is 60 dagen in principe het maximum.`)

  // Andere regels dan de gewone: toegang tot een opleiding of event (waar het plaatsvindt) en goederen (levering, geen dienst).
  if (geenBtw && !o.uitgereikt && d.regels.some((r) => /opleiding|training|workshop|seminarie|webinar|\bevents?\b|drukwerk|flyer|brochure|visitekaart|roll-?up|merchandis|textiel/i.test(`${r.artikel} ${r.omschrijving}`))) {
    waarschuwingen.push('Toegang tot een opleiding of event in België, en goederen zoals drukwerk, volgen andere btw-regels dan een gewone dienst. Gaat het daarover, vraag dan eerst de boekhouder of 0% klopt.')
  }
  if (!o.uitgereikt && d.regels.length > 0) {
    const tot = periodeDatums(d).periodeTot
    if (!periodeOpFactuur(d)) waarschuwingen.push('Er staat geen periode of datum van de prestatie op. Die is verplicht als je het werk op een andere dag deed dan de factuurdatum.')
    // KB nr. 1 art. 4: uiterlijk de 15de van de maand na de prestatie.
    else if (tot && o.datum > `${plusDagen(`${tot.slice(0, 7)}-28`, 4).slice(0, 7)}-15`) waarschuwingen.push(`Deze factuur is te laat: voor werk tot ${datumBe(tot)} moest ze er zijn op ${datumBe(`${plusDagen(`${tot.slice(0, 7)}-28`, 4).slice(0, 7)}-15`)}. Meld het aan de boekhouder, want de btw kan in een vroeger kwartaal horen.`)
  }

  const vermeldingen: string[] = []
  if (nul.length > 0 && regime === 'eu_verlegd') vermeldingen.push(VERMELDING.eu_verlegd)
  if (nul.length > 0 && regime === 'buiten_eu') vermeldingen.push(VERMELDING.buiten_eu)
  if (credit && metBtw.length > 0) vermeldingen.push(VERMELDING_CREDIT)

  if (credit && (!credit.nummer || !/^\d{4}-\d{2}-\d{2}$/.test(credit.datum))) fouten.push('Het nummer of de datum van de factuur waar deze creditnota bij hoort, ontbreekt.')
  if (fouten.length > 0 || !k) return credit ? { fouten: fouten.map(alsCredit), waarschuwingen: waarschuwingen.map(alsCredit), doc: null } : { fouten, waarschuwingen, doc: null }

  const mededeling = credit ? null : gestructureerdeMededeling(nummer)
  const doc: FactuurDocument = {
    merk: o.merk,
    nummer,
    datum: o.datum,
    vervaldatum: credit ? o.datum : plusDagen(o.datum, Math.max(0, d.betaaltermijn)),
    betaaltermijn: Math.max(0, d.betaaltermijn),
    klant: {
      naam: k.naam.trim(), contact: k.contact?.trim() || null, straat: k.straat?.trim() || null, postcode: k.postcode?.trim() || null,
      gemeente: k.gemeente?.trim() || null, land: landNaam(landCode, k.land), landCode,
      // Buiten de EU staat het nummer er zoals de klant het gaf.
      btw: !btwNorm ? null : landCode && !isEuLand(landCode) ? k.btw!.trim() : btwOpFactuur(btwNorm),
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
    qr: credit ? null : epcQrTekst({ naam: FACTUUR_AFZENDER.vennootschap, iban: FACTUUR_AFZENDER.iban, bic: FACTUUR_AFZENDER.bic, bedrag: totalen.incl, mededeling }),
    opmerking: d.mededeling?.trim() || null,
    vermeldingen,
    ...(credit ? { credit } : {}),
  }
  return { fouten, waarschuwingen: credit ? waarschuwingen.map(alsCredit) : waarschuwingen, doc }
}

/** Bedrag zoals op de factuur: € 1.234,50. */
export const euroBe = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** Eenheidsprijs: twee decimalen, of tot vier bij een kilometertarief (€ 0,4415). */
export const eenheidsprijsBe = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
export const getalBe = (n: number) => n.toLocaleString('nl-BE', { maximumFractionDigits: 4 })
export const regelBedrag = (r: FactuurRegel) => berekenRegel(r).excl

/** Bestandsnaam: "Factuur 2027-0017 NextGenMedia Klantnaam.pdf" (ASCII-veilig in de header). */
export function factuurBestandsnaam(doc: Pick<FactuurDocument, 'nummer' | 'merk' | 'klant' | 'credit'>): string {
  const klant = doc.klant.naam.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return `${docWoord(doc)} ${doc.nummer} ${MERK_INFO[doc.merk].naam} ${klant}.pdf`
}

/** De vaste teksten onderaan (handelsnaam, betaling, overgang van de eenmanszaak). */
export function onderaanTeksten(doc: FactuurDocument): { bedrijf: string; betaling: string; overgang: string | null } {
  const m = MERK_INFO[doc.merk]
  const a = FACTUUR_AFZENDER
  return {
    bedrijf: `${m.naam} is een handelsnaam van ${a.vennootschap}, ${a.straat}, ${a.postcode} ${a.gemeente}, ${a.land}. Ondernemingsnummer ${a.ondernemingsnummer}, ${a.rpr}. Meer info: ${m.website}`,
    betaling: doc.credit ? `Dit bedrag gaat af van factuur ${doc.credit.nummer} van ${datumBe(doc.credit.datum)}. Vragen over deze creditnota? Mail naar ${a.email}.` : `Gelieve het openstaande bedrag vóór de vervaldatum over te schrijven op IBAN ${a.iban}${doc.mededeling ? `, met de mededeling ${doc.mededeling}` : `, met vermelding van het factuurnummer`}. Vragen over deze factuur? Mail naar ${a.email}.`,
    overgang: doc.merk === 'nextgenmedia' && !doc.credit
      ? `NextGenMedia was de handelsnaam van de eenmanszaak van Bram Reinquin, met btw-nummer BE 1016.637.895. Vanaf 1 december 2026 worden nieuwe facturen uitgereikt door ${a.vennootschap}, met maatschappelijke zetel te ${a.straat}, ${a.postcode} ${a.gemeente}, ${a.land}, en ondernemings- en btw-nummer ${a.btw}. Het oude btw-nummer hoort bij de eenmanszaak en is niet van toepassing op facturen die door ${a.vennootschap} worden uitgereikt.`
      : null,
  }
}

export { adresRegels }
