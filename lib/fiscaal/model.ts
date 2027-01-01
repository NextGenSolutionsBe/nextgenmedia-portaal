// Boekhouding & Fiscaal (20 dec 2026): de fiscale kalender en takenlijst van de
// eenmanszaak (Bram Reinquin / NextGenMedia) en NextGen Agency BV.
//
// Pure regels, client-safe, getest in tests/fiscaal.test.ts:
// - welke taken er zijn (generator), per onderneming en per periode, met een
//   vaste sleutel (`btw:ez:2027-Q1`): dezelfde periode geeft nooit een tweede taak;
// - deadlines volgens de Belgische regels. Wat jaarlijks verandert, staat op
//   "Deadline nog te bevestigen" en krijgt een controletaak;
// - kleur, rode waarschuwing, herinneringen en de cijfers bovenaan.
//
// De app verwijdert nooit een fiscale taak. Wat de generator niet meer maakt
// (een instelling veranderde) en nog niemand aanraakte, wordt "niet actief".

import { feestdagen, isFeestdag, pasen } from '../feestdagen'

// ── Vaste lijsten ────────────────────────────────────────────────────────────

export const ONDERNEMINGEN = [
  { key: 'eenmanszaak', label: 'Eenmanszaak', kort: 'Eenmanszaak' },
  { key: 'bv', label: 'NextGen Agency BV', kort: 'BV' },
  { key: 'beide', label: 'Beide', kort: 'Beide' },
] as const
export type Onderneming = (typeof ONDERNEMINGEN)[number]['key']
export const ondernemingLabel = (o: string | null | undefined) => ONDERNEMINGEN.find((x) => x.key === o)?.label ?? 'Onbekend'
export const ondernemingKort = (o: string | null | undefined) => ONDERNEMINGEN.find((x) => x.key === o)?.kort ?? ''

export const CATEGORIEEN = [
  'Btw', 'Personenbelasting', 'Vennootschapsbelasting', 'Sociale bijdragen', 'Jaarrekening', 'UBO-register', 'Voorafbetalingen',
  'Bedrijfsvoorheffing', 'Fiscale fiches', 'Intracommunautaire verplichtingen', 'Vennootschapsbijdrage', 'Lonen en personeel',
  'Dividenden', 'Facturatie', 'Overige fiscale verplichtingen',
] as const
export type Categorie = (typeof CATEGORIEEN)[number]

export const STATUSSEN = [
  { key: 'nog_te_doen', label: 'Nog te doen' },
  { key: 'in_voorbereiding', label: 'In voorbereiding' },
  { key: 'wachten_op_documenten', label: 'Wachten op documenten' },
  { key: 'klaar_voor_controle', label: 'Klaar voor controle' },
  { key: 'ingediend', label: 'Ingediend' },
  { key: 'betaald', label: 'Betaald' },
  { key: 'niet_van_toepassing', label: 'Niet van toepassing' },
] as const

/** De opvolging van een verkoopfactuur heeft haar eigen statussen. */
export const OPVOLG_STATUSSEN = [
  { key: 'openstaand', label: 'Openstaand' },
  { key: 'eerste_herinnering', label: 'Eerste herinnering' },
  { key: 'tweede_herinnering', label: 'Tweede herinnering' },
  { key: 'ingebrekestelling', label: 'Ingebrekestelling' },
  { key: 'betwist', label: 'Betwist' },
  { key: 'betaald', label: 'Betaald' },
  { key: 'oninbaar', label: 'Oninbaar' },
] as const

export type Status = (typeof STATUSSEN)[number]['key'] | (typeof OPVOLG_STATUSSEN)[number]['key']
export const ALLE_STATUSSEN = new Set<string>([...STATUSSEN.map((s) => s.key), ...OPVOLG_STATUSSEN.map((s) => s.key)])
export const statusLabel = (s: string) => [...STATUSSEN, ...OPVOLG_STATUSSEN].find((x) => x.key === s)?.label ?? s
export const statussenVoor = (soort: string) => (soort === 'opvolging' ? OPVOLG_STATUSSEN : STATUSSEN)

export type Soort = 'aangifte' | 'betaling' | 'intern' | 'controle' | 'opvolging'

export const HERHALINGEN = [
  { key: 'maand', label: 'Maandelijks' },
  { key: 'kwartaal', label: 'Per kwartaal' },
  { key: 'jaar', label: 'Jaarlijks' },
  { key: 'eenmalig', label: 'Eenmalig' },
  { key: 'gebeurtenis', label: 'Bij een gebeurtenis' },
] as const
export const herhalingLabel = (h: string) => HERHALINGEN.find((x) => x.key === h)?.label ?? h

export const STANDAARD_HERINNERINGEN = [30, 14, 7, 3, 1, 0]

/** Links die we nakeken (20 dec 2026). Intervat, Tax-on-web, Biztax, Belcotax en het UBO-register zitten in MyMinfin. */
export const LINKS = {
  myminfin: 'https://eservices.minfin.fgov.be/myminfin-web/',
  nbb: 'https://www.nbb.be/nl/balanscentrale',
  socialsecurity: 'https://www.socialsecurity.be/',
} as const

/** NextGen Agency BV werd opgericht op 6 november 2026 (KBO). */
export const BV_OPRICHTING = '2026-11-06'
/** Taken van vóór deze dag maakt de generator nooit (de module bestaat sinds 20 dec 2026). */
export const MODULE_START = '2026-12-20'

export const VVPR_LABELS = ['VVPR-bis', 'Liquidatiereserve'] as const

export const UBO_WIJZIGINGEN = [
  'Nieuwe aandeelhouder', 'Overdracht aandelen', 'Gewijzigd stemrecht', 'Gewijzigd eigendomspercentage',
  'Nieuwe of vertrekkende bestuurder indien relevant voor UBO', 'Wijziging controleconstructie',
] as const

// ── Instellingen ─────────────────────────────────────────────────────────────

export type OndInstellingen = {
  btw_regime: 'kwartaal' | 'maand'
  boekhouder: string
  ic: boolean
  oss: boolean
  intrastat: boolean
  bankrekening: string
}
export type Instellingen = {
  eenmanszaak: OndInstellingen & { sociaal_fonds: string }
  bv: OndInstellingen & {
    /** Afsluitdatum van het boekjaar als MM-DD (standaard 12-31). */
    boekjaar_einde: string
    /** Datum waarop het eerste boekjaar afsluit (JJJJ-MM-DD); leeg = de eerste afsluitdatum na de oprichting. */
    eerste_boekjaar_einde: string | null
    /** Datum waarop het eerste boekjaar begint (JJJJ-MM-DD); leeg = de oprichting. */
    eerste_boekjaar_start: string | null
    /** Datum van de jaarlijkse algemene vergadering volgens de statuten (MM-DD); leeg = zes maanden na afsluiting. */
    av_datum: string | null
    personeel: boolean
    /** Aangifteregime bedrijfsvoorheffing; geen = er worden geen lonen of bedrijfsleidersbezoldigingen uitbetaald. */
    bv_regime: 'geen' | 'maand' | 'kwartaal'
    ubo_laatste: string | null
  }
  herinneringen: number[]
  /** Series waarvan de herhaling gestopt is (`btw:ez`). */
  series_uit: string[]
}

const leegOnd = (): OndInstellingen => ({ btw_regime: 'kwartaal', boekhouder: '', ic: false, oss: false, intrastat: false, bankrekening: '' })
export const STANDAARD_INSTELLINGEN: Instellingen = {
  eenmanszaak: { ...leegOnd(), sociaal_fonds: '' },
  bv: { ...leegOnd(), boekjaar_einde: '12-31', eerste_boekjaar_einde: null, eerste_boekjaar_start: null, av_datum: null, personeel: false, bv_regime: 'geen', ubo_laatste: null },
  herinneringen: STANDAARD_HERINNERINGEN,
  series_uit: [],
}

const tekst = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isDag = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v
const isMaandDag = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{2}-\d{2}$/.test(v)) return false
  const [m, d] = v.split('-').map(Number)
  return m >= 1 && m <= 12 && d >= 1 && d <= laatsteDag(2025, m)
}

/** Herinneringen: 0 tot 365 dagen, uniek, van groot naar klein. */
export function leesHerinneringen(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null
  const n = [...new Set(v.map((x) => Math.round(Number(x))).filter((x) => Number.isFinite(x) && x >= 0 && x <= 365))].sort((a, b) => b - a)
  return n.slice(0, 12)
}

function leesOnd(v: unknown): OndInstellingen {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    btw_regime: o.btw_regime === 'maand' ? 'maand' : 'kwartaal',
    boekhouder: tekst(o.boekhouder), ic: o.ic === true, oss: o.oss === true, intrastat: o.intrastat === true,
    bankrekening: tekst(o.bankrekening, 60),
  }
}

/** Instellingen uit `app_settings.fiscaal`; ongeldig of leeg = de beginwaarde. */
export function leesInstellingen(ruw: unknown): Instellingen {
  const r = (ruw && typeof ruw === 'object' ? ruw : {}) as Record<string, unknown>
  const ez = (r.eenmanszaak && typeof r.eenmanszaak === 'object' ? r.eenmanszaak : {}) as Record<string, unknown>
  const bv = (r.bv && typeof r.bv === 'object' ? r.bv : {}) as Record<string, unknown>
  return {
    eenmanszaak: { ...leesOnd(ez), sociaal_fonds: tekst(ez.sociaal_fonds) },
    bv: {
      ...leesOnd(bv),
      boekjaar_einde: isMaandDag(bv.boekjaar_einde) ? bv.boekjaar_einde : '12-31',
      eerste_boekjaar_einde: isDag(bv.eerste_boekjaar_einde) && bv.eerste_boekjaar_einde > BV_OPRICHTING ? bv.eerste_boekjaar_einde : null,
      eerste_boekjaar_start: isDag(bv.eerste_boekjaar_start) ? bv.eerste_boekjaar_start : null,
      av_datum: isMaandDag(bv.av_datum) ? bv.av_datum : null,
      personeel: bv.personeel === true,
      bv_regime: bv.bv_regime === 'maand' || bv.bv_regime === 'kwartaal' ? bv.bv_regime : 'geen',
      ubo_laatste: isDag(bv.ubo_laatste) ? bv.ubo_laatste : null,
    },
    herinneringen: leesHerinneringen(r.herinneringen) ?? STANDAARD_HERINNERINGEN,
    series_uit: Array.isArray(r.series_uit) ? [...new Set(r.series_uit.filter((s): s is string => typeof s === 'string' && /^[a-z0-9]+:(ez|bv|beide)$/.test(s)))] : [],
  }
}

// ── Datums (JJJJ-MM-DD, rekenen in UTC rond de middag) ───────────────────────

const DAG_MS = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const nr = (d: string) => Date.parse(`${d}T12:00:00Z`)
export const dagVan = (j: number, m: number, d: number) => `${j}-${pad(m)}-${pad(d)}`
export const laatsteDag = (j: number, m: number) => new Date(Date.UTC(j, m, 0)).getUTCDate()
export const plusDagen = (d: string, n: number) => new Date(nr(d) + n * DAG_MS).toISOString().slice(0, 10)
export const dagenTussen = (van: string, tot: string) => Math.round((nr(tot) - nr(van)) / DAG_MS)
export const isDatum = isDag

/** n maanden later. De laatste dag van een maand blijft de laatste dag (31 dec + 6 = 30 jun). */
export function plusMaanden(d: string, n: number): string {
  const [j, m, dd] = d.split('-').map(Number)
  const t = j * 12 + (m - 1) + n
  const nj = Math.floor(t / 12), nm = (t % 12) + 1
  const laatste = laatsteDag(nj, nm)
  return dagVan(nj, nm, dd === laatsteDag(j, m) ? laatste : Math.min(dd, laatste))
}
export const plusJaar = (d: string, n = 1) => plusMaanden(d, 12 * n)

export { pasen, feestdagen, isFeestdag }
export const isWeekend = (d: string) => { const w = new Date(nr(d)).getUTCDay(); return w === 0 || w === 6 }
export const isWerkdag = (d: string) => !isWeekend(d) && !isFeestdag(d)

/** De n-de werkdag van een maand (weekends en feestdagen tellen niet). */
export function werkdagVanMaand(j: number, m: number, n: number): string {
  let d = dagVan(j, m, 1), teller = 0
  for (;;) {
    if (isWerkdag(d)) { teller++; if (teller === n) return d }
    d = plusDagen(d, 1)
  }
}

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const maandNaam = (m: number) => MAANDEN[m - 1]
const MAANDEN_KORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
/** "25 jan 2027" */
export const datumKort = (d: string) => `${Number(d.slice(8, 10))} ${MAANDEN_KORT[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
/** "25 januari 2027" */
export const datumLang = (d: string) => `${Number(d.slice(8, 10))} ${MAANDEN[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`

// ── Sjablonen (wat de generator maakt) ───────────────────────────────────────

export type Sjabloon = {
  sleutel: string
  serie: string
  soort: Soort
  onderneming: Onderneming
  categorie: Categorie
  titel: string
  aangifteperiode: string | null
  herhaling: string
  startdatum: string | null
  wettelijke_deadline: string | null
  interne_deadline: string | null
  deadline_te_bevestigen: boolean
  deadline_varianten?: DeadlineVarianten | null
  actief: boolean
  checklist: string[]
  uitleg: string | null
  platform_link: string | null
  boekhouder: string | null
  herinneringen: number[]
  /** Enkel bij het aanmaken (daarna van de gebruiker). */
  begin?: { notities?: string; bedrag_terug?: number; labels?: string[]; status?: Status }
  bron?: 'generator' | 'gebeurtenis' | 'factuur'
  factuur_id?: string | null
}

export const VARIANTEN = [
  { key: 'papier', label: 'Papieren aangifte' },
  { key: 'tax_on_web', label: 'Online aangifte via Tax-on-web' },
  { key: 'complex', label: 'Aangifte met specifieke inkomsten/complexe aangifte' },
  { key: 'mandataris', label: 'Aangifte via mandataris' },
] as const
export type VariantKey = (typeof VARIANTEN)[number]['key']
export type DeadlineVarianten = { papier: string | null; tax_on_web: string | null; complex: string | null; mandataris: string | null; gekozen: VariantKey | null }
export const LEGE_VARIANTEN: DeadlineVarianten = { papier: null, tax_on_web: null, complex: null, mandataris: null, gekozen: null }

export function leesVarianten(v: unknown): DeadlineVarianten {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const dag = (x: unknown) => (isDag(x) ? x : null)
  return {
    papier: dag(o.papier), tax_on_web: dag(o.tax_on_web), complex: dag(o.complex), mandataris: dag(o.mandataris),
    gekozen: VARIANTEN.some((x) => x.key === o.gekozen) ? (o.gekozen as VariantKey) : null,
  }
}
/** De wettelijke deadline uit de varianten: de gekozen manier, anders de vroegste die ingevuld is. */
export function deadlineUitVarianten(v: DeadlineVarianten): string | null {
  if (v.gekozen && v[v.gekozen]) return v[v.gekozen]
  const dagen = VARIANTEN.map((x) => v[x.key]).filter((x): x is string => !!x).sort()
  return dagen[0] ?? null
}

const ODK = { eenmanszaak: 'ez', bv: 'bv', beide: 'beide' } as const

const SERIE_NAMEN: Record<string, string> = {
  btw: 'Btw-aangifte', icc: 'Controle intracommunautaire opgave', ic: 'Intracommunautaire opgave', kl: 'Klantenlisting', oss: 'OSS-aangifte',
  intrastat: 'Intrastat-aangifte', fact: 'Facturatie en boekhouding', sb: 'Sociale bijdragen zelfstandige', pb: 'Personenbelasting',
  va: 'Voorafbetalingen', vac: 'Controle data voorafbetalingen', afs: 'Jaarlijkse fiscale afsluiting', vbijdr: 'Vennootschapsbijdrage',
  vb: 'Vennootschapsbelasting', vbc: 'Controle Biztax-deadline', jr: 'Jaarrekening', av: 'Jaarlijkse algemene vergadering', fiche: 'Fiscale fiches',
  bvh: 'Bedrijfsvoorheffing', bvhc: 'Controle deadlines bedrijfsvoorheffing', lonen: 'Lonen', dmfa: 'DmfA-aangifte', vakantiegeld: 'Vakantiegeld',
  ejp: 'Eindejaarspremie', ubo: 'Jaarlijkse bevestiging UBO-register',
}
/** "Btw-aangifte · Eenmanszaak" */
export function serieNaam(serie: string): string {
  const [type, o] = serie.split(':')
  const ond = o === 'ez' ? 'Eenmanszaak' : o === 'bv' ? 'NextGen Agency BV' : 'Beide'
  return `${SERIE_NAMEN[type] ?? type} · ${ond}`
}
export const serieVan = (type: string, o: Onderneming) => `${type}:${ODK[o]}`

const CHECK_BTW = [
  'Alle verkoopfacturen verwerkt', 'Alle aankoopfacturen verwerkt', 'Banktransacties gecontroleerd', 'Openstaande facturen gecontroleerd',
  'Btw-aftrek gecontroleerd', 'Intracommunautaire transacties gecontroleerd', 'Creditnota’s verwerkt', 'Privé- en beroepsmatig gebruik gecontroleerd',
  'Aangifte nagekeken', 'Terugbetaling aangevraagd indien er een tegoed is', 'Aangifte ingediend', 'Betaling uitgevoerd of terugbetaling opgevolgd',
]
const CHECK_IC = [
  'Buitenlandse EU-klanten controleren', 'Btw-nummers via VIES controleren', 'Intracommunautaire diensten controleren',
  'Intracommunautaire leveringen controleren', 'Totalen vergelijken met btw-aangifte', 'Opgave indienen via Intervat',
]
const CHECK_KLANTENLISTING = [
  'Belgische btw-plichtige klanten verzamelen', 'Alleen klanten boven de wettelijke drempel opnemen', 'Omzet en aangerekende btw controleren',
  'Vergelijken met boekhouding', 'Nihillisting aanduiden indien van toepassing', 'Indienen via Intervat',
]
const CHECK_SOCIAAL = [
  'Vervaldagbericht controleren', 'Voorlopig inkomen controleren', 'Verhoging of verlaging aanvragen indien nodig',
  'Bijdrage betalen', 'Betalingsbewijs bewaren', 'Eventuele regularisatie controleren',
]
const CHECK_VBIJDRAGE = ['Controleren of vrijstelling als startende vennootschap geldt', 'Bevestiging van Liantis bewaren', 'Indien geen vrijstelling: bedrag controleren en betalen']
const CHECK_VA = [
  'Verwachte belastbare winst actualiseren', 'Reeds betaalde voorafbetalingen controleren', 'Belastingvermeerdering simuleren',
  'Bedrag bespreken met boekhouder', 'Betaling uitvoeren', 'Betalingsbewijs bewaren',
]
const CHECK_AV = [
  'Agenda opstellen', 'Jaarrekening toevoegen', 'Resultaatbestemming bepalen', 'Kwijting bestuurders behandelen',
  'Eventuele bestuurdersvergoedingen controleren', 'Notulen opstellen', 'Notulen ondertekenen', 'Documenten bewaren in vennootschapsdossier',
]
const CHECK_UBO = ['UBO-gegevens controleren', 'Percentages controleren', 'Bewijsstukken opladen', 'Registratie bevestigen', 'Bevestigingsbewijs bewaren']
const CHECK_BVH = ['Aangifte bedrijfsvoorheffing', 'Betaling bedrijfsvoorheffing', 'Loonboekingen controleren', 'Vergelijken met sociaal secretariaat', 'Betalingsbewijs bewaren']
const CHECK_LONEN = ['Maandelijkse loonverwerking', 'Betaling nettolonen', 'Betaling bedrijfsvoorheffing', 'Betaling factuur sociaal secretariaat', 'RSZ-betaling']
const CHECK_FACTURATIE = [
  'Alle verkoopfacturen verstuurd', 'Alle aankoopfacturen verwerkt', 'Bank gekoppeld en gecontroleerd', 'Openstaande klanten opvolgen',
  'Openstaande leveranciers opvolgen', 'Creditnota’s verwerken', 'Onkostennota’s verwerken', 'Privébetalingen controleren',
  'Documenten bezorgen aan boekhouder', 'Kas- en banksaldo afstemmen', 'Btw-codes controleren', 'Intracommunautaire facturen controleren',
]
const CHECK_AFSLUITING_EZ = [
  'Omzet controleren', 'Kosten controleren', 'Afschrijvingen controleren', 'Openstaande klanten controleren', 'Openstaande leveranciers controleren',
  'Voorraad controleren indien van toepassing', 'Privégebruik controleren', 'Sociale bijdragen controleren', 'Voorafbetalingen controleren',
  'Btw-saldo controleren', 'Belastbare winst ramen', 'Documenten aan boekhouder bezorgen',
]
const CHECK_AFSLUITING_BV = [
  'Proef- en saldibalans controleren', 'Overlopende rekeningen boeken', 'Afschrijvingen verwerken', 'Schulden en vorderingen bevestigen',
  'Rekening-courant bestuurders controleren', 'Voorafbetalingen controleren', 'Vennootschapsbelasting ramen', 'Resultaatbestemming voorbereiden',
  'Jaarrekening voorbereiden', 'Documenten naar boekhouder sturen',
]

export const PEPPOL_WAARSCHUWING = 'Belgische B2B-facturen moeten vanaf 2026 via gestructureerde elektronische facturatie (Peppol) kunnen verlopen waar dat wettelijk verplicht is.'
export const BIZTAX_REGEL = 'Doorgaans moet de aangifte binnen zeven maanden na afsluiting van het boekjaar worden ingediend, maar de officiële Biztax-deadline is leidend.'

/** De conditionele verplichtingen: beschikbaar, standaard niet actief. */
export const CONDITIONELE = [
  { key: 'buitenlandse_btw', titel: 'Buitenlandse btw-aangiften', categorie: 'Btw' },
  { key: 'onroerende_voorheffing', titel: 'Onroerende voorheffing', categorie: 'Overige fiscale verplichtingen' },
  { key: 'patrimoniumtaks', titel: 'Patrimoniumtaks', categorie: 'Overige fiscale verplichtingen' },
  { key: 'kilometeradministratie', titel: 'Kilometeradministratie', categorie: 'Overige fiscale verplichtingen' },
  { key: 'investeringsaftrek', titel: 'Investeringsaftrek', categorie: 'Overige fiscale verplichtingen' },
  { key: 'subsidierapportering', titel: 'Subsidierapportering', categorie: 'Overige fiscale verplichtingen' },
  { key: 'auteursrechten', titel: 'Aangifte auteursrechten', categorie: 'Overige fiscale verplichtingen' },
  { key: 'vaa', titel: 'Aangifte voordeel alle aard', categorie: 'Overige fiscale verplichtingen' },
  { key: 'bedrijfswagens', titel: 'Fiscale verwerking bedrijfswagens', categorie: 'Overige fiscale verplichtingen' },
  { key: 'gdpr', titel: 'GDPR-documentatie rond fiscale dossiers', categorie: 'Overige fiscale verplichtingen' },
  { key: 'stopzetting_btw', titel: 'Stopzettingsaangifte btw', categorie: 'Btw' },
  { key: 'klantenlisting_stopzetting', titel: 'Klantenlisting binnen drie maanden na stopzetting', categorie: 'Btw' },
] as const satisfies readonly { key: string; titel: string; categorie: Categorie }[]

// ── Generator ────────────────────────────────────────────────────────────────

export type GeneratorOpties = {
  vandaag: string
  /** Bestaande taken die de generator nodig heeft (goedkeuring van de jaarrekening). */
  goedkeuring?: Record<string, string>
  /** Verlegde facturen van de BV per kwartaal ("2027-Q1"): dan is de intracommunautaire opgave verplicht. */
  verlegd?: Record<string, VerlegdeKlant[]>
}

/** Wat in de intracommunautaire opgave komt: per btw-nummer het bedrag aan diensten (code S). */
export type VerlegdeKlant = { btw: string; naam: string; bedrag: number }

const opgaveTekst = (l: VerlegdeKlant[]): string => [
  'Verplicht: in dit kwartaal zijn er diensten met btw verlegd naar een ander EU-land. Dit komt erin (code S), en hetzelfde totaal hoort in vak 44 van de btw-aangifte:',
  ...l.map((k) => `${k.btw} · ${k.naam} · € ${k.bedrag.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`),
  'Het kwartaal volgt de maand waarin het werk gebeurt, niet de factuurdatum. Betaalde de klant vroeger, dan telt het kwartaal van de betaling. Laat de boekhouder dit bevestigen.',
].join('\n')


type Groep = Sjabloon[]

/** Het venster waarin de generator nieuwe periodes maakt. */
export function venster(vandaag: string): { van: string; tot: string } {
  const van = plusDagen(vandaag, -31)
  // Tot ruim een jaar vooruit, en altijd tot eind januari van het jaar na volgend jaar (de btw van Q4 van volgend jaar).
  const tot = plusDagen(vandaag, 400)
  const jan = dagVan(Number(vandaag.slice(0, 4)) + 2, 1, 31)
  return { van: van < MODULE_START ? MODULE_START : van, tot: tot > jan ? tot : jan }
}

/** De datum waarop een taak in de kalender staat (wettelijk, anders intern, anders de start). */
export const anker = (t: { wettelijke_deadline: string | null; interne_deadline: string | null; startdatum: string | null }) =>
  t.wettelijke_deadline ?? t.interne_deadline ?? t.startdatum

/** De afsluitdata van het boekjaar van de BV die in het venster kunnen vallen. */
export function afsluitdata(inst: Instellingen, totJaar: number): string[] {
  const [mm, dd] = inst.bv.boekjaar_einde.split('-').map(Number)
  const opDatum = (j: number) => dagVan(j, mm, Math.min(dd, laatsteDag(j, mm)))
  let eerste = inst.bv.eerste_boekjaar_einde
  if (!eerste) {
    const j0 = Number(BV_OPRICHTING.slice(0, 4))
    eerste = opDatum(j0) > BV_OPRICHTING ? opDatum(j0) : opDatum(j0 + 1)
  }
  const uit = [eerste]
  for (let j = Number(eerste.slice(0, 4)) + 1; j <= totJaar; j++) { const d = opDatum(j); if (d > eerste) uit.push(d) }
  return uit
}

export type Boekjaar = {
  /** Volgnummer (1 = het eerste boekjaar). */
  nr: number
  /** Het boekjaar heet naar het jaar waarin het afsluit: 1 okt 2026 tot 30 sep 2027 = boekjaar 2027. */
  label: number
  start: string
  einde: string
  /** De maanden die erin vallen, als JJJJ-MM. */
  maanden: string[]
}

/**
 * De boekjaren van de BV: het eerste begint op eerste_boekjaar_start (anders de
 * oprichting) en sluit op de eerste afsluitdatum, elk volgend begint de dag erna.
 */
export function boekjaren(inst: Instellingen, totJaar: number): Boekjaar[] {
  const afs = afsluitdata(inst, totJaar)
  let start = inst.bv.eerste_boekjaar_start && inst.bv.eerste_boekjaar_start < afs[0] ? inst.bv.eerste_boekjaar_start : BV_OPRICHTING
  return afs.map((einde, i) => {
    const maanden: string[] = []
    for (let m = start.slice(0, 7); m <= einde.slice(0, 7); m = volgendeMaandVan(m)) maanden.push(m)
    const b = { nr: i + 1, label: Number(einde.slice(0, 4)), start, einde, maanden }
    start = dagNa(einde)
    return b
  })
}
const volgendeMaandVan = (m: string) => { const j = Number(m.slice(0, 4)), mm = Number(m.slice(5, 7)); return mm === 12 ? `${j + 1}-01` : `${j}-${pad(mm + 1)}` }
const dagNa = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/**
 * Uiterste betaaldag van de vennootschapsbijdrage voor bijdragejaar j. Bij een
 * oprichting in oktober, november of december: de laatste dag van de derde
 * maand na de oprichtingsmaand; anders 30 juni (na te kijken op het vervaldagbericht).
 */
export function vennootschapsbijdrageDag(j: number): string {
  const oprJaar = Number(BV_OPRICHTING.slice(0, 4))
  const opr = Number(BV_OPRICHTING.slice(5, 7))
  return j === oprJaar && opr >= 10 ? naPeriode(j, opr, 3, 'laatste') : dagVan(j, 6, 30)
}
/** De eerste drie bijdragejaren: vrijstelling als startende vennootschap aangevraagd. */
export const vennootschapsbijdrageVrijAangevraagd = (j: number) => j <= Number(BV_OPRICHTING.slice(0, 4)) + 2

/** Aanslagjaar van een boekjaar dat afsluit op C: afgesloten t.e.m. 30/12 = dat jaar, op 31/12 = het jaar erna. */
export const aanslagjaarVan = (c: string) => (c.slice(5) === '12-31' ? Number(c.slice(0, 4)) + 1 : Number(c.slice(0, 4)))

/** Deadline van de algemene vergadering voor een boekjaar dat afsluit op C. */
export function avDeadline(inst: Instellingen, c: string): string {
  const max = plusMaanden(c, 6)
  const av = inst.bv.av_datum
  if (!av) return max
  const [mm, dd] = av.split('-').map(Number)
  for (let j = Number(c.slice(0, 4)); j <= Number(c.slice(0, 4)) + 1; j++) {
    const d = dagVan(j, mm, Math.min(dd, laatsteDag(j, mm)))
    if (d > c && d <= max) return d
  }
  return max
}

/** Neerlegging van de jaarrekening: 30 dagen na goedkeuring, absoluut uiterlijk zeven maanden na afsluiting. */
export function neerleggingDeadline(inst: Instellingen, c: string, goedkeuring?: string | null): string {
  const max = plusMaanden(c, 7)
  const basis = goedkeuring && isDag(goedkeuring) ? goedkeuring : avDeadline(inst, c)
  const d = plusDagen(basis, 30)
  return d < max ? d : max
}

const kwartaalLabel = (j: number, q: number) => `Q${q} ${j}`
const maandLabel = (j: number, m: number) => `${maandNaam(m)} ${j}`
/** Dag na een periode die eindigt in maand m van jaar j, n maanden later op dag d (of de laatste dag). */
const naPeriode = (j: number, m: number, plusMaand: number, d: number | 'laatste') => {
  const t = j * 12 + (m - 1) + plusMaand
  const nj = Math.floor(t / 12), nm = (t % 12) + 1
  return dagVan(nj, nm, d === 'laatste' ? laatsteDag(nj, nm) : Math.min(d, laatsteDag(nj, nm)))
}

export function genereer(inst: Instellingen, o: GeneratorOpties): Sjabloon[] {
  const { vandaag } = o
  const v = venster(vandaag)
  const totJaar = Number(v.tot.slice(0, 4)) + 1
  const groepen: Groep[] = []
  const altijd: Sjabloon[] = []
  const her = inst.herinneringen
  const bh = (ond: Onderneming) => (ond === 'beide' ? [inst.eenmanszaak.boekhouder, inst.bv.boekhouder].filter((x, i, a) => x && a.indexOf(x) === i).join(' / ') : inst[ond].boekhouder) || null
  const sj = (s: Omit<Sjabloon, 'boekhouder' | 'herinneringen' | 'deadline_te_bevestigen' | 'actief' | 'checklist' | 'uitleg' | 'platform_link' | 'interne_deadline'> & Partial<Sjabloon>): Sjabloon => ({
    deadline_te_bevestigen: false, actief: true, checklist: [], uitleg: null, platform_link: null, interne_deadline: null,
    boekhouder: bh(s.onderneming), herinneringen: her, ...s,
  })
  const placeholder = (sleutel: string, ond: Onderneming, categorie: Categorie, titel: string, uitleg: string, herhaling: string) =>
    altijd.push(sj({ sleutel, serie: sleutel, soort: 'intern', onderneming: ond, categorie, titel, aangifteperiode: null, herhaling, startdatum: null, wettelijke_deadline: null, actief: false, uitleg }))

  for (const ond of ['eenmanszaak', 'bv'] as const) {
    const s = inst[ond]
    const ok = ODK[ond]
    const bank = s.bankrekening ? ` Terugbetaling op rekening ${s.bankrekening}.` : ''

    // 1. Btw-aangifte (per kwartaal of per maand) — 2. intracommunautaire opgave en de controle.
    for (let j = 2026; j <= totJaar; j++) {
      if (s.btw_regime === 'kwartaal') {
        for (let q = 1; q <= 4; q++) {
          const eindMaand = q * 3
          const wet = naPeriode(j, eindMaand, 1, 25)
          const p = `${j}-Q${q}`
          const start = naPeriode(j, eindMaand, 1, 1)
          const btw = sj({
            sleutel: `btw:${ok}:${p}`, serie: serieVan('btw', ond), soort: 'aangifte', onderneming: ond, categorie: 'Btw',
            titel: `Btw-aangifte ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
            startdatum: start, wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), checklist: CHECK_BTW,
            uitleg: `De betaling van eventueel verschuldigde btw heeft dezelfde deadline.${bank}`, platform_link: LINKS.myminfin,
          })
          if (ond === 'eenmanszaak' && p === '2026-Q4') {
            btw.begin = { bedrag_terug: 4591.79, notities: 'Voorlopig btw-tegoed: € 4.591,79\nTerugbetaling aanvragen bij indiening\nVerwachte uiterste terugbetaling: 31 maart 2027\nBedrag blijft aanpasbaar zolang de aangifte niet definitief is' }
          }
          const groep: Groep = [btw]
          groep.push(sj({
            sleutel: `icc:${ok}:${p}`, serie: serieVan('icc', ond), soort: 'controle', onderneming: ond, categorie: 'Intracommunautaire verplichtingen',
            titel: `Controleren of intracommunautaire opgave nodig is (${kwartaalLabel(j, q)})`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
            startdatum: start, wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), checklist: CHECK_IC, platform_link: LINKS.myminfin,
          }))
          const verlegd = ond === 'bv' ? o.verlegd?.[p] : undefined
          if (s.ic || verlegd?.length) groep.push(sj({
            sleutel: `ic:${ok}:${p}`, serie: serieVan('ic', ond), soort: 'aangifte', onderneming: ond, categorie: 'Intracommunautaire verplichtingen',
            titel: `Intracommunautaire opgave ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
            startdatum: start, wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), platform_link: LINKS.myminfin,
            uitleg: verlegd?.length ? opgaveTekst(verlegd) : 'Alleen verplicht wanneer in de betreffende periode intracommunautaire leveringen of diensten werden verricht die in de opgave moeten staan.',
          }))
          groepen.push(groep)
        }
      } else {
        for (let m = 1; m <= 12; m++) {
          const wet = naPeriode(j, m, 1, 25)
          groepen.push([sj({
            sleutel: `btw:${ok}:${j}-M${pad(m)}`, serie: serieVan('btw', ond), soort: 'aangifte', onderneming: ond, categorie: 'Btw',
            titel: `Btw-aangifte ${maandLabel(j, m)}`, aangifteperiode: maandLabel(j, m), herhaling: 'maand',
            startdatum: naPeriode(j, m, 1, 1), wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), deadline_te_bevestigen: true, checklist: CHECK_BTW,
            uitleg: `De betaling van eventueel verschuldigde btw heeft dezelfde deadline. Kijk de officiële datum voor maandaangevers na.${bank}`, platform_link: LINKS.myminfin,
          })])
        }
        // De intracommunautaire opgave en de controle blijven per kwartaal.
        for (let q = 1; q <= 4; q++) {
          const wet = naPeriode(j, q * 3, 1, 25)
          const p = `${j}-Q${q}`
          const start = naPeriode(j, q * 3, 1, 1)
          const groep: Groep = [sj({
            sleutel: `icc:${ok}:${p}`, serie: serieVan('icc', ond), soort: 'controle', onderneming: ond, categorie: 'Intracommunautaire verplichtingen',
            titel: `Controleren of intracommunautaire opgave nodig is (${kwartaalLabel(j, q)})`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
            startdatum: start, wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), checklist: CHECK_IC, platform_link: LINKS.myminfin,
          })]
          const verlegd = ond === 'bv' ? o.verlegd?.[p] : undefined
          if (s.ic || verlegd?.length) groep.push(sj({
            sleutel: `ic:${ok}:${p}`, serie: serieVan('ic', ond), soort: 'aangifte', onderneming: ond, categorie: 'Intracommunautaire verplichtingen',
            titel: `Intracommunautaire opgave ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
            startdatum: start, wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -10), platform_link: LINKS.myminfin,
            uitleg: verlegd?.length ? opgaveTekst(verlegd) : 'Alleen verplicht wanneer in de betreffende periode intracommunautaire leveringen of diensten werden verricht die in de opgave moeten staan.',
          }))
          groepen.push(groep)
        }
      }
    }
    if (!s.ic) placeholder(`plh:ic:${ok}`, ond, 'Intracommunautaire verplichtingen', 'Intracommunautaire opgave per kwartaal',
      'Zet "Doet intracommunautaire handelingen" aan bij Instellingen, dan komt er per kwartaal een opgave bij.', 'kwartaal')

    // 3. Jaarlijkse klantenlisting (voor het voorgaande kalenderjaar).
    for (let j = 2026; j <= totJaar; j++) {
      groepen.push([sj({
        sleutel: `kl:${ok}:${j}`, serie: serieVan('kl', ond), soort: 'aangifte', onderneming: ond, categorie: 'Btw',
        titel: `Klantenlisting over ${j}`, aangifteperiode: String(j), herhaling: 'jaar',
        startdatum: dagVan(j + 1, 1, 1), wettelijke_deadline: dagVan(j + 1, 3, 31), checklist: CHECK_KLANTENLISTING, platform_link: LINKS.myminfin,
      })])
    }

    // OSS en Intrastat: enkel als de instelling aan staat.
    if (s.oss) {
      for (let j = 2027; j <= totJaar; j++) for (let q = 1; q <= 4; q++) groepen.push([sj({
        sleutel: `oss:${ok}:${j}-Q${q}`, serie: serieVan('oss', ond), soort: 'aangifte', onderneming: ond, categorie: 'Btw',
        titel: `OSS-aangifte voor Europese B2C-verkopen ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
        startdatum: naPeriode(j, q * 3, 1, 1), wettelijke_deadline: naPeriode(j, q * 3, 1, 'laatste'), platform_link: LINKS.myminfin,
      })])
    } else placeholder(`plh:oss:${ok}`, ond, 'Btw', 'OSS-aangifte voor Europese B2C-verkopen', 'Zet "Doet OSS-verkopen" aan bij Instellingen, dan komt er per kwartaal een aangifte bij.', 'kwartaal')
    if (s.intrastat) {
      for (let j = 2027; j <= totJaar; j++) for (let m = 1; m <= 12; m++) groepen.push([sj({
        sleutel: `intrastat:${ok}:${j}-M${pad(m)}`, serie: serieVan('intrastat', ond), soort: 'aangifte', onderneming: ond, categorie: 'Intracommunautaire verplichtingen',
        titel: `Intrastat-aangifte ${maandLabel(j, m)}`, aangifteperiode: maandLabel(j, m), herhaling: 'maand',
        startdatum: naPeriode(j, m, 1, 1), wettelijke_deadline: null, deadline_te_bevestigen: true,
        uitleg: 'Bij overschrijding van de wettelijke drempels. Kijk de officiële deadline na.',
      })])
    } else placeholder(`plh:intrastat:${ok}`, ond, 'Intracommunautaire verplichtingen', 'Intrastat-aangifte bij overschrijding wettelijke drempels', 'Zet "Is Intrastat-plichtig" aan bij Instellingen, dan komt er per maand een aangifte bij.', 'maand')

    // 16. Facturatie en boekhouding: elke maand, intern tegen de vijfde werkdag van de maand erna.
    for (let j = 2026; j <= totJaar; j++) for (let m = 1; m <= 12; m++) {
      const vj = m === 12 ? j + 1 : j, vm = m === 12 ? 1 : m + 1
      groepen.push([sj({
        sleutel: `fact:${ok}:${j}-${pad(m)}`, serie: serieVan('fact', ond), soort: 'intern', onderneming: ond, categorie: 'Facturatie',
        titel: `Facturatie en boekhouding ${maandLabel(j, m)}`, aangifteperiode: maandLabel(j, m), herhaling: 'maand',
        startdatum: dagVan(vj, vm, 1), wettelijke_deadline: null, interne_deadline: werkdagVanMaand(vj, vm, 5), checklist: CHECK_FACTURATIE,
        uitleg: PEPPOL_WAARSCHUWING,
      })])
    }
  }

  // ── Eenmanszaak / Bram persoonlijk ──
  const ez = inst.eenmanszaak
  // 4. Sociale bijdragen zelfstandige.
  for (let j = 2026; j <= totJaar; j++) for (let q = 1; q <= 4; q++) {
    const wet = dagVan(j, q * 3, laatsteDag(j, q * 3))
    groepen.push([sj({
      sleutel: `sb:ez:${j}-Q${q}`, serie: 'sb:ez', soort: 'betaling', onderneming: 'eenmanszaak', categorie: 'Sociale bijdragen',
      titel: `Sociale bijdragen zelfstandige ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
      startdatum: dagVan(j, q * 3 - 2, 1), wettelijke_deadline: wet, interne_deadline: plusDagen(wet, -7), checklist: CHECK_SOCIAAL,
      uitleg: `Het bedrag moet uiterlijk op de deadline op de rekening van het sociaal verzekeringsfonds staan.${ez.sociaal_fonds ? ` Sociaal verzekeringsfonds: ${ez.sociaal_fonds}.` : ''}`,
    })])
  }
  // 6. Personenbelasting (aanslagjaar j = inkomsten j-1).
  for (let j = 2027; j <= totJaar; j++) {
    const p = `Aanslagjaar ${j} (inkomsten ${j - 1})`
    const mei = dagVan(j, 5, 1)
    const pb = (stap: string, titel: string, soort: Soort, extra: Partial<Sjabloon> = {}) => sj({
      sleutel: `pb:ez:${j}:${stap}`, serie: 'pb:ez', soort, onderneming: 'eenmanszaak', categorie: 'Personenbelasting',
      titel, aangifteperiode: p, herhaling: 'jaar', startdatum: mei, wettelijke_deadline: null, platform_link: LINKS.myminfin, ...extra,
    })
    groepen.push([
      pb('deadline', 'Officiële deadline personenbelasting controleren', 'controle', { uitleg: 'De exacte deadline wordt jaarlijks door de FOD Financiën gepubliceerd.' }),
      pb('documenten', 'Documenten personenbelasting verzamelen', 'intern'),
      pb('voorstel', 'Voorstel aangifte voorbereiden', 'intern'),
      pb('controle', 'Aangifte personenbelasting controleren', 'intern'),
      pb('indienen', 'Aangifte personenbelasting indienen', 'aangifte', {
        deadline_te_bevestigen: true, deadline_varianten: LEGE_VARIANTEN,
        uitleg: 'Nog te bevestigen tot de FOD Financiën de officiële data publiceert. Vul per manier van indienen de deadline in.',
      }),
      pb('aanslag', 'Aanslagbiljet controleren', 'controle'),
      pb('saldo', 'Eventueel saldo betalen of terugbetaling opvolgen', 'betaling'),
    ])
  }
  // 8. Voorafbetalingen personenbelasting zelfstandige.
  const vaDag = (d: string) => isWeekend(d) || isFeestdag(d)
  for (let j = 2027; j <= totJaar; j++) {
    const momenten: [number, string, string][] = [[1, dagVan(j, 4, 10), dagVan(j, 1, 1)], [2, dagVan(j, 7, 10), dagVan(j, 4, 11)], [3, dagVan(j, 10, 10), dagVan(j, 7, 11)], [4, dagVan(j, 12, 20), dagVan(j, 10, 11)]]
    for (const [n, wet, start] of momenten) groepen.push([sj({
      sleutel: `va:ez:${j}:${n}`, serie: 'va:ez', soort: 'betaling', onderneming: 'eenmanszaak', categorie: 'Voorafbetalingen',
      titel: `Voorafbetaling personenbelasting zelfstandige VA${n} ${j}`, aangifteperiode: `VA${n} ${j}`, herhaling: 'kwartaal',
      startdatum: start, wettelijke_deadline: wet, deadline_te_bevestigen: vaDag(wet), checklist: CHECK_VA, platform_link: LINKS.myminfin,
      uitleg: vaDag(wet) ? 'Deze datum valt op een weekend of feestdag: kijk de officiële datum na.' : `Rond ${datumLang(wet).replace(/ \d{4}$/, '')}.`,
    })])
    groepen.push([sj({
      sleutel: `vac:beide:${j}`, serie: 'vac:beide', soort: 'controle', onderneming: 'beide', categorie: 'Voorafbetalingen',
      titel: `Officiële data voorafbetalingen controleren (${j})`, aangifteperiode: String(j), herhaling: 'jaar',
      startdatum: dagVan(j, 1, 1), wettelijke_deadline: null, platform_link: LINKS.myminfin,
    })])
  }
  // 18. Jaarlijkse fiscale afsluiting eenmanszaak.
  for (let j = 2026; j <= totJaar; j++) groepen.push([sj({
    sleutel: `afs:ez:${j}`, serie: 'afs:ez', soort: 'intern', onderneming: 'eenmanszaak', categorie: 'Overige fiscale verplichtingen',
    titel: `Jaarlijkse fiscale afsluiting eenmanszaak ${j}`, aangifteperiode: String(j), herhaling: 'jaar',
    startdatum: dagVan(j, 12, 31), wettelijke_deadline: null, checklist: CHECK_AFSLUITING_EZ,
  })])

  // ── NextGen Agency BV ──
  const bv = inst.bv
  const oprJaar = Number(BV_OPRICHTING.slice(0, 4))
  // 5. Vennootschapsbijdrage (bijdragejaar j). Eerste jaren: vrijstelling als startende vennootschap aangevraagd.
  for (let j = oprJaar; j <= totJaar; j++) {
    const opr = Number(BV_OPRICHTING.slice(5, 7))
    const eerste = j === oprJaar && opr >= 10
    const wet = vennootschapsbijdrageDag(j)
    const vrij = vennootschapsbijdrageVrijAangevraagd(j)
    groepen.push([sj({
      sleutel: `vbijdr:bv:${j}`, serie: 'vbijdr:bv', soort: vrij ? 'controle' : 'betaling', onderneming: 'bv', categorie: 'Vennootschapsbijdrage',
      titel: vrij ? 'Vrijstelling vennootschapsbijdrage controleren en bevestiging bewaren' : `Jaarlijkse vennootschapsbijdrage ${j}`,
      aangifteperiode: `Bijdragejaar ${j}`, herhaling: 'jaar', startdatum: eerste ? dagVan(j, 12, 1) : dagVan(j, 1, 1), wettelijke_deadline: wet,
      deadline_te_bevestigen: true, checklist: CHECK_VBIJDRAGE,
      uitleg: eerste
        ? 'Bij oprichting in oktober, november of december geldt voor de eerste bijdrage de laatste dag van de derde maand na de maand van oprichting. Kijk de datum na op het vervaldagbericht.'
        : 'Uiterste betaaldatum volgens de sociale verzekeringsfondsen: 30 juni van het bijdragejaar. Kijk de datum na op het vervaldagbericht.',
      begin: vrij ? { notities: 'NextGen Agency BV heeft een vrijstelling aangevraagd. Bewaar de bevestiging van Liantis bij deze taak.' } : undefined,
    })])
  }
  // 7, 9, 10, 19. Vennootschapsbelasting, jaarrekening, algemene vergadering en afsluiting per boekjaar.
  for (const c of afsluitdata(inst, totJaar)) {
    const aj = aanslagjaarVan(c)
    const p = `Boekjaar tot ${datumKort(c)} (aanslagjaar ${aj})`
    const av = avDeadline(inst, c)
    const neer = neerleggingDeadline(inst, c, o.goedkeuring?.[c] ?? null)
    const biztax = plusMaanden(c, 7)
    const vb = (stap: string, titel: string, soort: Soort, extra: Partial<Sjabloon> = {}) => sj({
      sleutel: `vb:bv:${c}:${stap}`, serie: 'vb:bv', soort, onderneming: 'bv', categorie: 'Vennootschapsbelasting', titel, aangifteperiode: p,
      herhaling: 'jaar', startdatum: plusDagen(c, 1), wettelijke_deadline: null, platform_link: LINKS.myminfin, ...extra,
    })
    const jr = (stap: string, titel: string, soort: Soort, extra: Partial<Sjabloon> = {}) => sj({
      sleutel: `jr:bv:${c}:${stap}`, serie: 'jr:bv', soort, onderneming: 'bv', categorie: 'Jaarrekening', titel, aangifteperiode: p,
      herhaling: 'jaar', startdatum: c, wettelijke_deadline: null, ...extra,
    })
    groepen.push([
      sj({
        sleutel: `afs:bv:${c}`, serie: 'afs:bv', soort: 'intern', onderneming: 'bv', categorie: 'Jaarrekening',
        titel: 'Jaarlijkse fiscale afsluiting BV', aangifteperiode: p, herhaling: 'jaar', startdatum: c, wettelijke_deadline: null, checklist: CHECK_AFSLUITING_BV,
      }),
      vb('afsluiting', 'Fiscale afsluiting voorbereiden', 'intern', { startdatum: c }),
      vb('voorbereiden', 'Aangifte vennootschapsbelasting voorbereiden', 'intern'),
      vb('controleren', 'Aangifte vennootschapsbelasting controleren', 'intern'),
      vb('indienen', 'Aangifte indienen via Biztax', 'aangifte', { wettelijke_deadline: biztax, deadline_te_bevestigen: true, uitleg: BIZTAX_REGEL }),
      vb('aanslag', 'Aanslagbiljet controleren', 'controle', { startdatum: biztax }),
      vb('betalen', 'Vennootschapsbelasting betalen', 'betaling', { startdatum: biztax, uitleg: 'De betaaltermijn staat op het aanslagbiljet.' }),
      jr('afsluiten', 'Boekjaar afsluiten', 'intern'),
      jr('ontwerp', 'Ontwerpjaarrekening opmaken', 'intern'),
      jr('bespreken', 'Jaarrekening bespreken met boekhouder', 'intern'),
      jr('voorleggen', 'Jaarrekening voorleggen aan algemene vergadering', 'intern', { wettelijke_deadline: av, uitleg: 'Algemene vergadering uiterlijk binnen zes maanden na afsluiting van het boekjaar.' }),
      jr('goedkeuren', 'Jaarrekening goedkeuren', 'intern', { wettelijke_deadline: av, uitleg: 'Vul bij Indieningsdatum de dag van de goedkeuring in: de neerlegging rekent daarmee.' }),
      jr('neerleggen', 'Jaarrekening neerleggen bij de Nationale Bank', 'aangifte', { wettelijke_deadline: neer, platform_link: LINKS.nbb, uitleg: 'Binnen 30 dagen na goedkeuring, en absoluut uiterlijk zeven maanden na afsluiting van het boekjaar.' }),
      jr('bewijs', 'Neerleggingsbewijs bewaren', 'intern', { wettelijke_deadline: neer }),
      sj({
        sleutel: `av:bv:${c}`, serie: 'av:bv', soort: 'intern', onderneming: 'bv', categorie: 'Jaarrekening',
        titel: 'Jaarlijkse algemene vergadering', aangifteperiode: p, herhaling: 'jaar', startdatum: c, wettelijke_deadline: av, checklist: CHECK_AV,
        uitleg: 'Binnen zes maanden na afsluiting van het boekjaar, rekening houdend met de datum in de statuten.',
      }),
    ])
    groepen.push([sj({
      sleutel: `vb:bv:${aj}:biztaxdeadline`, serie: 'vbc:bv', soort: 'controle', onderneming: 'bv', categorie: 'Vennootschapsbelasting',
      titel: `Officiële Biztax-deadline controleren (aanslagjaar ${aj})`, aangifteperiode: `Aanslagjaar ${aj}`, herhaling: 'jaar',
      startdatum: dagVan(aj, 5, 1), wettelijke_deadline: null, uitleg: BIZTAX_REGEL, platform_link: LINKS.myminfin,
    })])
  }
  // 8. Voorafbetalingen vennootschapsbelasting: per volledig boekjaar na het eerste.
  const afs = afsluitdata(inst, totJaar)
  for (let i = 1; i < afs.length; i++) {
    const begin = plusDagen(afs[i - 1], 1)
    const [bj, bm] = begin.split('-').map(Number)
    const dagIn = (maand: number, dag: number) => naPeriode(bj, bm, maand - 1, dag)
    const momenten: [number, string, string][] = [[1, dagIn(4, 10), begin], [2, dagIn(7, 10), dagIn(4, 11)], [3, dagIn(10, 10), dagIn(7, 11)], [4, dagIn(12, 20), dagIn(10, 11)]]
    for (const [n, wet, start] of momenten) groepen.push([sj({
      sleutel: `va:bv:${afs[i]}:${n}`, serie: 'va:bv', soort: 'betaling', onderneming: 'bv', categorie: 'Voorafbetalingen',
      titel: `Voorafbetaling vennootschapsbelasting VA${n} (boekjaar tot ${datumKort(afs[i])})`, aangifteperiode: `VA${n}, boekjaar tot ${datumKort(afs[i])}`, herhaling: 'kwartaal',
      startdatum: start, wettelijke_deadline: wet, deadline_te_bevestigen: vaDag(wet), checklist: CHECK_VA, platform_link: LINKS.myminfin,
      uitleg: vaDag(wet) ? 'Deze datum valt op een weekend of feestdag: kijk de officiële datum na.' : null,
    })])
  }
  // 11. UBO-register: jaarlijkse bevestiging (op de datum van de laatste bevestiging) en de registratie na de oprichting.
  altijd.push(sj({
    sleutel: `ubo:bv:jaarlijks:${bv.ubo_laatste ?? 'onbekend'}`, serie: 'ubo:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'UBO-register',
    titel: 'Jaarlijkse bevestiging UBO-register', aangifteperiode: bv.ubo_laatste ? `Laatste bevestiging ${datumKort(bv.ubo_laatste)}` : null, herhaling: 'jaar',
    startdatum: bv.ubo_laatste ? plusMaanden(plusJaar(bv.ubo_laatste), -1) : null, wettelijke_deadline: bv.ubo_laatste ? plusJaar(bv.ubo_laatste) : null,
    deadline_te_bevestigen: !bv.ubo_laatste, checklist: CHECK_UBO, platform_link: LINKS.myminfin,
    uitleg: bv.ubo_laatste ? 'Eén maand vooraf krijg je een herinnering.' : 'Vul bij Instellingen de datum van de laatste UBO-bevestiging in.',
    herinneringen: [...new Set([...her, 30])].sort((a, b) => b - a),
  }))
  altijd.push(sj({
    sleutel: 'ubow:bv:oprichting', serie: 'ubow:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'UBO-register',
    titel: 'UBO-registratie na oprichting', aangifteperiode: `Oprichting ${datumKort(BV_OPRICHTING)}`, herhaling: 'gebeurtenis',
    startdatum: BV_OPRICHTING, wettelijke_deadline: plusMaanden(BV_OPRICHTING, 1), checklist: CHECK_UBO, platform_link: LINKS.myminfin,
    uitleg: 'Binnen één maand na oprichting of wijziging.', bron: 'generator',
  }))
  // 12. Fiscale fiches en Belcotax (inkomstenjaar j).
  for (let j = oprJaar; j <= totJaar; j++) {
    const richt = dagVan(j + 1, 2, laatsteDag(j + 1, 2))
    const f = (stap: string, titel: string, extra: Partial<Sjabloon> = {}) => sj({
      sleutel: `fiche:bv:${j}:${stap}`, serie: 'fiche:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'Fiscale fiches', titel,
      aangifteperiode: `Inkomsten ${j}`, herhaling: 'jaar', startdatum: dagVan(j + 1, 1, 1), wettelijke_deadline: null, deadline_te_bevestigen: true,
      platform_link: LINKS.myminfin, ...extra,
    })
    groepen.push([
      f('28120', 'Fiche 281.20 voor bedrijfsleiders', { wettelijke_deadline: richt, uitleg: 'Richtdatum: vóór 1 maart van het volgende jaar. Kijk de officiële deadline jaarlijks na.' }),
      f('28110', 'Fiche 281.10 voor werknemers', { actief: bv.personeel, uitleg: bv.personeel ? null : 'Niet actief zolang de BV geen personeel heeft (Instellingen).' }),
      f('28150', 'Fiche 281.50 voor commissies, erelonen en bepaalde vergoedingen', { actief: false, uitleg: 'Deadline jaarlijks controleren volgens de officiële Belcotax-kalender. Alleen activeren wanneer de onderneming zulke vergoedingen heeft toegekend.' }),
      f('samenvattend', 'Samenvattende opgaven controleren', { soort: 'controle' }),
      f('indienen', 'Indienen via Belcotax-on-web'),
      f('afschriften', 'Afschriften bezorgen aan betrokken personen', { soort: 'intern' }),
    ])
  }
  // 13. Bedrijfsvoorheffing (enkel als er lonen of bedrijfsleidersbezoldigingen worden uitbetaald).
  if (bv.bv_regime === 'geen') {
    placeholder('plh:bvh:bv', 'bv', 'Bedrijfsvoorheffing', 'Bedrijfsvoorheffing', 'Kies het aangifteregime bij Instellingen zodra er lonen of bedrijfsleidersbezoldigingen worden uitbetaald.', 'maand')
  } else {
    for (let j = 2027; j <= totJaar; j++) {
      groepen.push([sj({
        sleutel: `bvhc:bv:${j}`, serie: 'bvhc:bv', soort: 'controle', onderneming: 'bv', categorie: 'Bedrijfsvoorheffing',
        titel: `Officiële deadlines bedrijfsvoorheffing controleren (${j})`, aangifteperiode: String(j), herhaling: 'jaar', startdatum: dagVan(j, 1, 1), wettelijke_deadline: null,
        platform_link: LINKS.myminfin,
      })])
      const perioden = bv.bv_regime === 'maand'
        ? Array.from({ length: 12 }, (_, i) => ({ code: `${j}-M${pad(i + 1)}`, label: maandLabel(j, i + 1), eind: i + 1 }))
        : [1, 2, 3, 4].map((q) => ({ code: `${j}-Q${q}`, label: kwartaalLabel(j, q), eind: q * 3 }))
      for (const p of perioden) groepen.push([sj({
        sleutel: `bvh:bv:${p.code}`, serie: 'bvh:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'Bedrijfsvoorheffing',
        titel: `Bedrijfsvoorheffing ${p.label}`, aangifteperiode: p.label, herhaling: bv.bv_regime === 'maand' ? 'maand' : 'kwartaal',
        startdatum: naPeriode(j, p.eind, 1, 1), wettelijke_deadline: naPeriode(j, p.eind, 1, 15), checklist: CHECK_BVH, platform_link: LINKS.myminfin,
        uitleg: 'Aangifte en betaling uiterlijk de 15de van de maand na de periode. Jaarlijks na te kijken.',
      })])
    }
  }
  // 14. Lonen en RSZ (enkel met personeel).
  if (!bv.personeel) {
    placeholder('plh:lonen:bv', 'bv', 'Lonen en personeel', 'Lonen en RSZ', 'Zet "Heeft personeel" aan bij Instellingen, dan komen loonverwerking, DmfA, vakantiegeld en eindejaarspremie erbij.', 'maand')
  } else {
    for (let j = 2027; j <= totJaar; j++) {
      for (let m = 1; m <= 12; m++) groepen.push([sj({
        sleutel: `lonen:bv:${j}-M${pad(m)}`, serie: 'lonen:bv', soort: 'intern', onderneming: 'bv', categorie: 'Lonen en personeel',
        titel: `Lonen ${maandLabel(j, m)}`, aangifteperiode: maandLabel(j, m), herhaling: 'maand',
        startdatum: dagVan(j, m, laatsteDag(j, m)), wettelijke_deadline: null, checklist: CHECK_LONEN,
      })])
      for (let q = 1; q <= 4; q++) groepen.push([sj({
        sleutel: `dmfa:bv:${j}-Q${q}`, serie: 'dmfa:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'Lonen en personeel',
        titel: `DmfA-aangifte ${kwartaalLabel(j, q)}`, aangifteperiode: kwartaalLabel(j, q), herhaling: 'kwartaal',
        startdatum: naPeriode(j, q * 3, 1, 1), wettelijke_deadline: naPeriode(j, q * 3, 1, 'laatste'), platform_link: LINKS.socialsecurity,
      })])
      groepen.push([sj({
        sleutel: `vakantiegeld:bv:${j}`, serie: 'vakantiegeld:bv', soort: 'controle', onderneming: 'bv', categorie: 'Lonen en personeel',
        titel: `Vakantiegeld controleren ${j}`, aangifteperiode: String(j), herhaling: 'jaar', startdatum: dagVan(j, 5, 1), wettelijke_deadline: null,
      })])
      groepen.push([sj({
        sleutel: `ejp:bv:${j}`, serie: 'ejp:bv', soort: 'controle', onderneming: 'bv', categorie: 'Lonen en personeel',
        titel: `Eindejaarspremie controleren ${j}`, aangifteperiode: String(j), herhaling: 'jaar', startdatum: dagVan(j, 12, 1), wettelijke_deadline: null,
      })])
    }
  }
  // 15. Dividenden: enkel als er een dividend wordt toegekend (knop Dividend registreren).
  placeholder('plh:div:bv', 'bv', 'Dividenden', 'Dividenden en roerende voorheffing', 'Registreer een dividend met de knop "Dividend registreren": dan komen de taken erbij, met de roerende voorheffing binnen 15 kalenderdagen.', 'gebeurtenis')
  // 20. Conditionele verplichtingen: standaard niet actief.
  for (const c of CONDITIONELE) placeholder(`cond:${c.key}`, 'beide', c.categorie, c.titel, 'Standaard niet actief. Activeer deze taak zodra ze relevant is en vul dan de deadline in.', 'eenmalig')

  // Enkel groepen die in het venster vallen; gestopte series nooit.
  const uit: Sjabloon[] = []
  const gestopt = new Set(inst.series_uit)
  for (const g of groepen) {
    const ankers = g.map(anker).filter((x): x is string => !!x)
    if (!ankers.length) continue
    const min = ankers.reduce((a, b) => (a < b ? a : b)), max = ankers.reduce((a, b) => (a > b ? a : b))
    if (max < v.van || min > v.tot) continue
    for (const s of g) if (!gestopt.has(s.serie)) uit.push(s)
  }
  for (const s of altijd) if (!gestopt.has(s.serie)) uit.push(s)
  return uit
}

// ── Gebeurtenissen (op een klik) ─────────────────────────────────────────────

export function uboWijziging(id: string, datum: string, wat: string, inst: Instellingen): Sjabloon {
  return {
    sleutel: `ubow:bv:${id}`, serie: 'ubow:bv', soort: 'aangifte', onderneming: 'bv', categorie: 'UBO-register',
    titel: `UBO-wijziging registreren: ${wat}`.slice(0, 200), aangifteperiode: `Wijziging ${datumKort(datum)}`, herhaling: 'gebeurtenis',
    startdatum: datum, wettelijke_deadline: plusMaanden(datum, 1), interne_deadline: null, deadline_te_bevestigen: false, actief: true,
    checklist: CHECK_UBO, uitleg: 'Binnen één maand na oprichting of wijziging.', platform_link: LINKS.myminfin,
    boekhouder: inst.bv.boekhouder || null, herinneringen: inst.herinneringen, bron: 'gebeurtenis',
  }
}

export function dimona(id: string, soort: 'in' | 'uit', datum: string, wie: string, inst: Instellingen): Sjabloon {
  const naam = wie.trim().slice(0, 120)
  return {
    sleutel: `dimona-${soort}:bv:${id}`, serie: `dimona${soort}:bv`, soort: 'aangifte', onderneming: 'bv', categorie: 'Lonen en personeel',
    titel: soort === 'in' ? `Dimona vóór indiensttreding${naam ? `: ${naam}` : ''}` : `Dimona uit dienst bij uitdiensttreding${naam ? `: ${naam}` : ''}`,
    aangifteperiode: `${soort === 'in' ? 'Start' : 'Uit dienst'} ${datumKort(datum)}`, herhaling: 'gebeurtenis',
    startdatum: soort === 'in' ? plusDagen(datum, -14) : datum,
    wettelijke_deadline: soort === 'in' ? plusDagen(datum, -1) : datum, interne_deadline: null,
    deadline_te_bevestigen: soort === 'uit', actief: true, checklist: [], platform_link: LINKS.socialsecurity,
    uitleg: soort === 'in' ? 'Moet uitgevoerd zijn vóór de effectieve start van de werknemer.' : 'Kijk de officiële termijn voor de Dimona uit dienst na.',
    boekhouder: inst.bv.boekhouder || null, herinneringen: inst.herinneringen, bron: 'gebeurtenis',
  }
}

export function dividend(id: string, datum: string, labels: string[], inst: Instellingen): Sjabloon[] {
  const rv = plusDagen(datum, 15)
  const lab = labels.filter((l) => (VVPR_LABELS as readonly string[]).includes(l))
  const stap = (k: string, titel: string, soort: Soort, wet: string, extra: Partial<Sjabloon> = {}): Sjabloon => ({
    sleutel: `div:bv:${id}:${k}`, serie: 'div:bv', soort, onderneming: 'bv', categorie: 'Dividenden', titel,
    aangifteperiode: `Dividend toegekend op ${datumKort(datum)}`, herhaling: 'gebeurtenis', startdatum: datum, wettelijke_deadline: wet,
    interne_deadline: null, deadline_te_bevestigen: false, actief: true, checklist: [], platform_link: LINKS.myminfin,
    uitleg: 'Laat het correcte tarief van de roerende voorheffing altijd door de boekhouder bevestigen.',
    boekhouder: inst.bv.boekhouder || null, herinneringen: inst.herinneringen, bron: 'gebeurtenis', begin: { labels: lab }, ...extra,
  })
  return [
    stap('uitkeringstest', 'Uitkeringstest uitvoeren', 'intern', datum),
    stap('nettoactief', 'Netto-actieftest uitvoeren', 'intern', datum),
    stap('besluit', 'Besluit algemene vergadering/bestuur opstellen', 'intern', datum),
    stap('berekenen', 'Roerende voorheffing berekenen', 'intern', rv),
    stap('aangifte', 'Aangifte roerende voorheffing indienen', 'aangifte', rv, { uitleg: 'Binnen 15 kalenderdagen na toekenning of betaalbaarstelling van het dividend. Laat het correcte tarief altijd door de boekhouder bevestigen.' }),
    stap('betalen', 'Roerende voorheffing betalen', 'betaling', rv, { uitleg: 'Binnen 15 kalenderdagen na toekenning of betaalbaarstelling van het dividend.' }),
    stap('bewijs', 'Betalingsbewijs bewaren', 'intern', rv),
  ]
}

// ── Betalingstermijn van verkoopfacturen ─────────────────────────────────────

/** Opvolgmomenten na de vervaldag: op de dag zelf, 7, 14 en 30 dagen te laat. */
export const OPVOLG_DAGEN = [0, 7, 14, 30]

/** Het eerstvolgende opvolgmoment (vanaf vandaag), anders het laatste. */
export function volgendOpvolgmoment(vervaldag: string, vandaag: string): string {
  for (const n of OPVOLG_DAGEN) { const d = plusDagen(vervaldag, n); if (d >= vandaag) return d }
  return plusDagen(vervaldag, OPVOLG_DAGEN[OPVOLG_DAGEN.length - 1])
}

/** `reeks` = een maand van een reeks zonder eigen factuur: dan is `id` geen factuur (`reeks:<reeks>:<maand>`). */
export const isReeksOpvolging = (sleutel: string) => sleutel.startsWith('factuur:reeks:')
export type FactuurVoorOpvolging = { id: string; reeks?: boolean; nummer: string | null; klant: string | null; vervaldag: string; factuurdatum: string | null; bedrag_incl: number | null }

export function factuurOpvolging(f: FactuurVoorOpvolging, vandaag: string, inst: Instellingen): Sjabloon {
  const ond: Onderneming = (f.factuurdatum ?? f.vervaldag) >= BV_OPRICHTING ? 'bv' : 'eenmanszaak'
  const bedrag = f.bedrag_incl != null ? ` Openstaand bedrag: ${f.bedrag_incl.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })} incl. btw.` : ''
  return {
    sleutel: `factuur:${f.id}`, serie: serieVan('factuur', ond), soort: 'opvolging', onderneming: ond, categorie: 'Facturatie',
    titel: `Betaling opvolgen: ${[f.klant, f.nummer].filter(Boolean).join(' · ') || 'verkoopfactuur'}`.slice(0, 200),
    aangifteperiode: `Vervallen op ${datumKort(f.vervaldag)}`, herhaling: 'gebeurtenis',
    startdatum: f.vervaldag, wettelijke_deadline: null, interne_deadline: volgendOpvolgmoment(f.vervaldag, vandaag),
    deadline_te_bevestigen: false, actief: true, checklist: [], platform_link: null,
    uitleg: `Opvolgen op de vervaldag en 7, 14 en 30 dagen te laat.${bedrag}`,
    boekhouder: inst[ond].boekhouder || null, herinneringen: [0], bron: 'factuur', factuur_id: f.reeks ? null : f.id, begin: { status: 'openstaand' },
  }
}

// ── Stand van een taak ───────────────────────────────────────────────────────

export type FiscaleTaak = {
  id: string; sleutel: string; serie: string; soort: Soort; onderneming: Onderneming; categorie: string; titel: string
  aangifteperiode: string | null; herhaling: string; startdatum: string | null; wettelijke_deadline: string | null; interne_deadline: string | null
  deadline_te_bevestigen: boolean; deadline_varianten: DeadlineVarianten | null; status: Status; actief: boolean
  verantwoordelijke: string | null; boekhouder: string | null; bedrag_te_betalen: number | null; bedrag_terug: number | null
  betaaldatum: string | null; indieningsdatum: string | null; notities: string | null; uitleg: string | null; platform_link: string | null
  terugbetaling_aangevraagd: boolean; bevestigd_door_boekhouder: boolean; betaling_uitgevoerd: boolean
  checklist: { tekst: string; af: boolean }[]; herinneringen: number[]; labels: string[]; aangepast: string[]
  bron: 'generator' | 'gebeurtenis' | 'factuur'; factuur_id: string | null; ag_item_id: string | null; agenda_afdruk: string | null
  bijgewerkt_door: string | null; created_at: string; updated_at: string
}

const getal = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)

/** Moet er nog iets betaald worden? */
export function moetNogBetalen(t: Pick<FiscaleTaak, 'soort' | 'status' | 'bedrag_te_betalen' | 'betaling_uitgevoerd'>): boolean {
  if (t.soort === 'opvolging' || t.status === 'betaald' || t.status === 'niet_van_toepassing' || t.betaling_uitgevoerd) return false
  return t.soort === 'betaling' || getal(t.bedrag_te_betalen) > 0
}

/** Afgewerkt: betaald, niet van toepassing, of ingediend zonder iets dat nog betaald moet worden. */
export function isAfgewerkt(t: Pick<FiscaleTaak, 'soort' | 'status' | 'bedrag_te_betalen' | 'betaling_uitgevoerd'>): boolean {
  if (t.status === 'niet_van_toepassing') return true
  if (t.soort === 'opvolging') return t.status === 'betaald' || t.status === 'oninbaar'
  if (t.status === 'betaald') return true
  if (t.status === 'ingediend') return t.soort === 'betaling' ? !!t.betaling_uitgevoerd : getal(t.bedrag_te_betalen) <= 0 || t.betaling_uitgevoerd
  return false
}

/** De status die een taak krijgt als iemand ze in de agenda afvinkt. */
export const eindstatus = (soort: Soort): Status => (soort === 'betaling' || soort === 'opvolging' ? 'betaald' : 'ingediend')

/** De deadline waar het om draait: de wettelijke, anders de interne. */
export const deadlineVanTaak = (t: Pick<FiscaleTaak, 'wettelijke_deadline' | 'interne_deadline'>, modus: 'wettelijk' | 'intern' = 'wettelijk') =>
  modus === 'intern' ? t.interne_deadline ?? t.wettelijke_deadline : t.wettelijke_deadline ?? t.interne_deadline

export type Kleur = 'rood' | 'oranje' | 'geel' | 'groen' | 'blauw' | 'grijs' | 'geen'

export function kleurVan(t: FiscaleTaak, vandaag: string): Kleur {
  if (!t.actief || t.status === 'niet_van_toepassing') return 'grijs'
  if (t.status === 'ingediend' && getal(t.bedrag_terug) > 0) return 'blauw'
  if (isAfgewerkt(t)) return 'groen'
  const d = deadlineVanTaak(t)
  if (!d) return 'geen'
  const n = dagenTussen(vandaag, d)
  return n < 0 ? 'rood' : n <= 7 ? 'oranje' : n <= 30 ? 'geel' : 'geen'
}

/** Rode waarschuwing: wettelijke deadline binnen zeven dagen (of voorbij) en nog niet ingediend of betaald. */
export function rodeWaarschuwing(t: FiscaleTaak, vandaag: string): boolean {
  if (!t.actief || t.soort === 'opvolging' || !t.wettelijke_deadline) return false
  if (t.status === 'ingediend' || t.status === 'betaald' || t.status === 'niet_van_toepassing') return false
  return dagenTussen(vandaag, t.wettelijke_deadline) <= 7
}

/** Nog x dagen ("vandaag", "3 dagen te laat"). */
export function resterend(d: string | null, vandaag: string): string {
  if (!d) return 'Geen deadline'
  const n = dagenTussen(vandaag, d)
  if (n === 0) return 'Vandaag'
  if (n === 1) return 'Morgen'
  if (n > 0) return `Nog ${n} dagen`
  return n === -1 ? '1 dag te laat' : `${-n} dagen te laat`
}

/** De herinnering die nu loopt: de kleinste drempel die bereikt is (30, 14, 7 …), of -1 als het te laat is. */
export function herinneringVoor(t: FiscaleTaak, vandaag: string): { drempel: number; dagen: number; deadline: string } | null {
  if (!t.actief || isAfgewerkt(t)) return null
  const d = deadlineVanTaak(t)
  if (!d) return null
  const n = dagenTussen(vandaag, d)
  if (n < 0) return { drempel: -1, dagen: n, deadline: d }
  const bereikt = t.herinneringen.filter((h) => h >= n)
  if (!bereikt.length) return null
  return { drempel: Math.min(...bereikt), dagen: n, deadline: d }
}

// ── Cijfers bovenaan ─────────────────────────────────────────────────────────

export type Dashboard = {
  eerstvolgende: FiscaleTaak | null
  openAangiften: FiscaleTaak[]
  openBetalingen: FiscaleTaak[]
  verwachteBetalingen: number
  verwachteTeruggaven: { totaal: number; taken: FiscaleTaak[] }
  achterstallig: FiscaleTaak[]
  bijBoekhouder: FiscaleTaak[]
  bevestiging: FiscaleTaak[]
  waarschuwing: FiscaleTaak[]
}

export function dashboard(taken: FiscaleTaak[], vandaag: string): Dashboard {
  const actief = taken.filter((t) => t.actief && t.status !== 'niet_van_toepassing')
  const fiscaal = actief.filter((t) => t.soort !== 'opvolging')
  const open = fiscaal.filter((t) => !isAfgewerkt(t))
  const opDeadline = (a: FiscaleTaak, b: FiscaleTaak) => (deadlineVanTaak(a) ?? '9999').localeCompare(deadlineVanTaak(b) ?? '9999')
  const komend = open.filter((t) => t.wettelijke_deadline && t.wettelijke_deadline >= vandaag).sort((a, b) => a.wettelijke_deadline!.localeCompare(b.wettelijke_deadline!))
  const openBetalingen = fiscaal.filter(moetNogBetalen).sort(opDeadline)
  const terug = fiscaal.filter((t) => t.categorie === 'Btw' && getal(t.bedrag_terug) > 0 && t.status !== 'betaald')
  return {
    eerstvolgende: komend[0] ?? null,
    openAangiften: open.filter((t) => t.soort === 'aangifte' && t.status !== 'ingediend' && t.status !== 'betaald').sort(opDeadline),
    openBetalingen,
    verwachteBetalingen: Math.round(openBetalingen.reduce((s, t) => s + getal(t.bedrag_te_betalen), 0) * 100) / 100,
    verwachteTeruggaven: { totaal: Math.round(terug.reduce((s, t) => s + getal(t.bedrag_terug), 0) * 100) / 100, taken: terug },
    achterstallig: actief.filter((t) => !isAfgewerkt(t)).filter((t) => { const d = deadlineVanTaak(t); return !!d && d < vandaag }).sort(opDeadline),
    bijBoekhouder: open.filter((t) => t.status === 'klaar_voor_controle').sort(opDeadline),
    bevestiging: open.filter((t) => t.deadline_te_bevestigen).sort(opDeadline),
    waarschuwing: fiscaal.filter((t) => rodeWaarschuwing(t, vandaag)).sort(opDeadline),
  }
}

// ── Bijwerken door de generator ──────────────────────────────────────────────

/** Velden die de generator mag bijwerken zolang de gebruiker ze niet zelf aanpaste. */
export const GENERATOR_VELDEN = ['titel', 'aangifteperiode', 'herhaling', 'startdatum', 'wettelijke_deadline', 'interne_deadline', 'deadline_te_bevestigen', 'uitleg', 'platform_link', 'boekhouder', 'herinneringen', 'serie', 'soort', 'categorie', 'onderneming'] as const

/** Heeft iemand deze taak al aangeraakt? Dan zet de generator ze nooit vanzelf op niet actief. */
export function aangeraakt(t: FiscaleTaak): boolean {
  return t.status !== 'nog_te_doen' && t.status !== 'openstaand'
    || t.aangepast.length > 0 || t.bedrag_te_betalen != null || t.betaaldatum != null || t.indieningsdatum != null
    || t.checklist.some((c) => c.af) || t.terugbetaling_aangevraagd || t.bevestigd_door_boekhouder || t.betaling_uitgevoerd
}

const gelijk = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Wat de generator aan een bestaande taak verandert (null = niets). Een afgewerkte
 * taak verandert nooit; wat de gebruiker zelf aanpaste (`aangepast`) ook niet.
 */
export function bijwerking(t: FiscaleTaak, s: Sjabloon): Partial<FiscaleTaak> | null {
  if (isAfgewerkt(t)) return null
  const patch: Record<string, unknown> = {}
  for (const v of GENERATOR_VELDEN) {
    if (t.aangepast.includes(v)) continue
    const nieuw = (s as Record<string, unknown>)[v] ?? null
    if (!gelijk((t as Record<string, unknown>)[v], nieuw)) patch[v] = nieuw
  }
  // De wettelijke deadline van de personenbelasting komt uit de varianten zodra die ingevuld zijn.
  if (t.deadline_varianten && deadlineUitVarianten(t.deadline_varianten)) { delete patch.wettelijke_deadline; delete patch.deadline_te_bevestigen }
  // Actief: vanzelf aan als de generator het weer maakt, vanzelf uit enkel als niemand de taak aanraakte.
  if (!t.aangepast.includes('actief') && s.actief !== t.actief && (s.actief || !aangeraakt(t))) patch.actief = s.actief
  // Nieuwe checklistpunten komen erbij; wat al afgevinkt was blijft.
  if (!t.aangepast.includes('checklist')) {
    const bestaand = new Set(t.checklist.map((c) => c.tekst))
    const erbij = s.checklist.filter((c) => !bestaand.has(c))
    if (erbij.length) patch.checklist = [...t.checklist, ...erbij.map((tekst) => ({ tekst, af: false }))]
  }
  return Object.keys(patch).length ? (patch as Partial<FiscaleTaak>) : null
}

/** De rij voor een nieuwe taak. */
export function nieuweRij(s: Sjabloon, verantwoordelijke: string | null): Record<string, unknown> {
  return {
    sleutel: s.sleutel, serie: s.serie, soort: s.soort, onderneming: s.onderneming, categorie: s.categorie, titel: s.titel,
    aangifteperiode: s.aangifteperiode, herhaling: s.herhaling, startdatum: s.startdatum, wettelijke_deadline: s.wettelijke_deadline,
    interne_deadline: s.interne_deadline, deadline_te_bevestigen: s.deadline_te_bevestigen, deadline_varianten: s.deadline_varianten ?? null,
    status: s.begin?.status ?? 'nog_te_doen', actief: s.actief, verantwoordelijke, boekhouder: s.boekhouder,
    bedrag_terug: s.begin?.bedrag_terug ?? null, notities: s.begin?.notities ?? null, uitleg: s.uitleg, platform_link: s.platform_link,
    checklist: s.checklist.map((tekst) => ({ tekst, af: false })), herinneringen: s.herinneringen, labels: s.begin?.labels ?? [],
    bron: s.bron ?? 'generator', factuur_id: s.factuur_id ?? null, bijgewerkt_door: 'Boekhouding & Fiscaal',
  }
}

// ── UBO: de laatste bevestiging ──────────────────────────────────────────────

/** Bepaalt deze taak de datum van de laatste UBO-bevestiging? De jaarlijkse bevestiging en de registratie na de oprichting. */
export const isUboBevestiging = (t: Pick<FiscaleTaak, 'serie' | 'sleutel'>): boolean => t.serie === 'ubo:bv' || t.sleutel === 'ubow:bv:oprichting'

/** De nieuwe "laatste bevestiging" nu deze taak ingediend is, of null = ze blijft zoals ze is. */
export function uboNaIndienen(t: Pick<FiscaleTaak, 'serie' | 'sleutel' | 'indieningsdatum'>, laatste: string | null, vandaag: string): string | null {
  if (!isUboBevestiging(t)) return null
  const dag = t.indieningsdatum ?? vandaag
  if (!laatste) return dag
  return t.serie === 'ubo:bv' && dag > laatste ? dag : null
}

/**
 * Een ingediende UBO-taak staat weer open (Ongedaan maken in de agenda): de laatste bevestiging
 * van daarvoor. `undefined` = niets veranderen: de datum kwam niet van deze taak, of ook van een
 * andere die nog ingediend is. De datum van daarvoor staat in de sleutel van de jaarlijkse taak.
 */
export function uboNaHeropenen(t: Pick<FiscaleTaak, 'serie' | 'sleutel' | 'indieningsdatum'>, laatste: string | null, anderen: Pick<FiscaleTaak, 'serie' | 'sleutel' | 'indieningsdatum'>[]): string | null | undefined {
  if (!isUboBevestiging(t) || !laatste || t.indieningsdatum !== laatste) return undefined
  if (anderen.some((a) => isUboBevestiging(a) && a.indieningsdatum === laatste)) return undefined
  const vorige = t.sleutel.split(':').pop()
  return isDag(vorige) ? vorige : null
}

/** Een taak van de generator die er niet meer bij hoort (instelling veranderd): enkel als ze nog moet komen en niemand ze aanraakte. */
export function isVervallen(t: FiscaleTaak, gemaakt: Set<string>, vandaag: string): boolean {
  if (t.bron !== 'generator' || !t.actief || gemaakt.has(t.sleutel) || t.aangepast.includes('actief')) return false
  // Zonder datum (bv. de UBO-bevestiging zonder laatste datum) of nog te komen; nooit iets uit het verleden.
  const a = anker(t)
  return (!a || a >= vandaag) && !aangeraakt(t)
}

/**
 * "Betaling opvolgen" voor een factuur die niet (meer) vervallen is: de termijn of datum werd aangepast, ze staat terug op
 * te factureren of is geannuleerd. Enkel als niemand de taak aanraakte; vervalt ze later toch, dan staat de taak weer aan.
 */
export const isNietMeerVervallen = (t: FiscaleTaak, gemaakt: Set<string>): boolean => t.bron === 'factuur' && t.actief && !gemaakt.has(t.sleutel) && !aangeraakt(t)

// ── De taak in de agenda (spiegel) ───────────────────────────────────────────

export type Spiegel = { titel: string; deadline: string | null; dag: string | null; beschrijving: string; klaar: boolean; wie: string | null }

/** De vaste laatste regel van de beschrijving: alles daaronder typte iemand zelf (metEigenTekst). */
export const spiegelSlot = (taakId: string) => `Openen in Boekhouding & Fiscaal: /admin/fiscaal?taak=${taakId}`

export function spiegelVan(t: FiscaleTaak): Spiegel {
  const wet = t.wettelijke_deadline
  const regels = [
    `Boekhouding & Fiscaal · ${t.categorie}${t.aangifteperiode ? ` · ${t.aangifteperiode}` : ''}`,
    `Onderneming: ${ondernemingLabel(t.onderneming)}`,
    t.soort === 'opvolging'
      ? `Vervaldag: ${t.startdatum ? datumLang(t.startdatum) : 'onbekend'}`
      : `Wettelijke deadline: ${wet ? `${datumLang(wet)}${t.deadline_te_bevestigen ? ' (nog te bevestigen)' : ''}` : 'nog te bevestigen'}`,
    t.interne_deadline ? `${t.soort === 'opvolging' ? 'Volgende opvolging' : 'Interne deadline'}: ${datumLang(t.interne_deadline)}` : null,
  ].filter((r): r is string => !!r)
  regels.push('', spiegelSlot(t.id))
  const deadline = t.interne_deadline ?? wet
  return {
    titel: `${t.titel} · ${ondernemingKort(t.onderneming)}`.slice(0, 300),
    deadline, dag: deadline ? null : t.startdatum,
    beschrijving: regels.join('\n'),
    klaar: isAfgewerkt(t), wie: t.verantwoordelijke,
  }
}
export const afdrukVan = (s: Spiegel) => JSON.stringify(s)

// ── Invoer van de gebruiker ──────────────────────────────────────────────────

const BEDRAG = /^-?\d{1,10}([.,]\d{1,2})?$/
export function leesBedrag(v: unknown): number | null | undefined {
  if (v === null || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) < 1e10 ? Math.round(v * 100) / 100 : undefined
  if (typeof v !== 'string') return undefined
  const kaal = v.replace(/[€\s]/g, '')
  // Een punt voor drie cijfers scheidt duizendtallen, behalve na een 0 ("0.125").
  const s = /^-?0+\./.test(kaal) ? kaal : kaal.replace(/\.(?=\d{3}(\D|$))/g, '')
  if (!BEDRAG.test(s)) return undefined
  return Math.round(Number(s.replace(',', '.')) * 100) / 100
}

export type Wijziging = Partial<Pick<FiscaleTaak,
  'titel' | 'onderneming' | 'categorie' | 'aangifteperiode' | 'startdatum' | 'wettelijke_deadline' | 'interne_deadline' | 'herhaling' | 'status'
  | 'verantwoordelijke' | 'boekhouder' | 'bedrag_te_betalen' | 'bedrag_terug' | 'betaaldatum' | 'indieningsdatum' | 'notities' | 'platform_link'
  | 'terugbetaling_aangevraagd' | 'bevestigd_door_boekhouder' | 'betaling_uitgevoerd' | 'checklist' | 'herinneringen' | 'labels'
  | 'deadline_te_bevestigen' | 'deadline_varianten' | 'actief'>>

/** Kijkt de invoer van het taakvenster na. Geeft de velden die veranderen, of een fout. */
export function controleerWijziging(t: FiscaleTaak, b: Record<string, unknown>): { patch: Record<string, unknown>; fout: string | null } {
  const patch: Record<string, unknown> = {}
  const fout = (f: string) => ({ patch: {}, fout: f })
  const tekstVeld = (k: string, max: number, verplicht = false) => {
    if (!(k in b)) return null
    const v = typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : b[k] == null ? '' : null
    if (v === null) return `Ongeldige waarde voor ${k}.`
    if (verplicht && !v) return 'Geef een titel.'
    patch[k] = v || null
    return null
  }
  const dagVeld = (k: string) => {
    if (!(k in b)) return null
    if (b[k] === null || b[k] === '') { patch[k] = null; return null }
    if (!isDag(b[k])) return 'Ongeldige datum.'
    patch[k] = b[k]
    return null
  }
  for (const [k, max, verplicht] of [['titel', 200, true], ['aangifteperiode', 120, false], ['verantwoordelijke', 120, false], ['boekhouder', 200, false], ['notities', 10000, false]] as const) {
    const f = tekstVeld(k, max, verplicht); if (f) return fout(f)
  }
  if ('platform_link' in b) {
    const v = typeof b.platform_link === 'string' ? b.platform_link.trim() : ''
    if (v && !/^https:\/\/[^\s]+$/i.test(v)) return fout('De link moet met https:// beginnen.')
    patch.platform_link = v || null
  }
  for (const k of ['startdatum', 'wettelijke_deadline', 'interne_deadline', 'betaaldatum', 'indieningsdatum']) { const f = dagVeld(k); if (f) return fout(f) }
  if ('onderneming' in b) { if (!ONDERNEMINGEN.some((o) => o.key === b.onderneming)) return fout('Kies een onderneming.'); patch.onderneming = b.onderneming }
  if ('categorie' in b) { if (!(CATEGORIEEN as readonly string[]).includes(String(b.categorie))) return fout('Kies een categorie.'); patch.categorie = b.categorie }
  if ('herhaling' in b) { if (!HERHALINGEN.some((h) => h.key === b.herhaling)) return fout('Kies een herhaling.'); patch.herhaling = b.herhaling }
  if ('status' in b) {
    if (!statussenVoor(t.soort).some((s) => s.key === b.status)) return fout('Kies een status.')
    patch.status = b.status
  }
  for (const k of ['bedrag_te_betalen', 'bedrag_terug']) if (k in b) {
    const v = leesBedrag(b[k]); if (v === undefined) return fout('Ongeldig bedrag.')
    patch[k] = v
  }
  for (const k of ['terugbetaling_aangevraagd', 'bevestigd_door_boekhouder', 'betaling_uitgevoerd', 'deadline_te_bevestigen', 'actief']) if (k in b) {
    if (typeof b[k] !== 'boolean') return fout('Ongeldige keuze.')
    patch[k] = b[k]
  }
  if ('checklist' in b) {
    if (!Array.isArray(b.checklist) || b.checklist.length > 60) return fout('Ongeldige checklist.')
    const lijst = (b.checklist as unknown[]).map((c) => (c && typeof c === 'object' ? c as Record<string, unknown> : null))
      .filter((c): c is Record<string, unknown> => !!c && typeof c.tekst === 'string' && !!(c.tekst as string).trim())
      .map((c) => ({ tekst: (c.tekst as string).trim().slice(0, 300), af: c.af === true }))
    patch.checklist = lijst
  }
  if ('herinneringen' in b) { const h = leesHerinneringen(b.herinneringen); if (!h) return fout('Ongeldige herinneringen.'); patch.herinneringen = h }
  if ('labels' in b) {
    if (!Array.isArray(b.labels)) return fout('Ongeldige labels.')
    patch.labels = [...new Set((b.labels as unknown[]).filter((l): l is string => typeof l === 'string' && (VVPR_LABELS as readonly string[]).includes(l)))]
  }
  if ('deadline_varianten' in b) {
    const v = leesVarianten(b.deadline_varianten)
    patch.deadline_varianten = v
    const d = deadlineUitVarianten(v)
    if (d) { patch.wettelijke_deadline = d; if (!('deadline_te_bevestigen' in b)) patch.deadline_te_bevestigen = false }
  }
  // Een zelf ingevulde wettelijke deadline is geen "nog te bevestigen" meer, tenzij je dat zelf aanvinkt.
  if ('wettelijke_deadline' in patch && patch.wettelijke_deadline && !('deadline_te_bevestigen' in b) && !('deadline_varianten' in b)) patch.deadline_te_bevestigen = false
  // Welke velden de gebruiker zelf koos: die zet de generator nooit meer terug.
  const eigen = Object.keys(patch).filter((k) => (GENERATOR_VELDEN as readonly string[]).includes(k) || k === 'actief' || k === 'checklist')
  if (eigen.length) patch.aangepast = [...new Set([...t.aangepast, ...eigen])]
  return { patch, fout: null }
}
