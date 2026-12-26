// Opdrachten als kanbanbord — pure module, ook bruikbaar in clientcomponenten.
//
// Eén kaart per project, ook meerdere per klant (een vaste klant die een
// camionette laat bestickeren krijgt gewoon een nieuwe kaart). De kolom volgt
// uit de bestaande status van de opdracht: zo blijven pipeline, verslag en
// statistieken op dezelfde gegevens draaien. Slepen zet de status die bij de
// kolom hoort; binnen een kolom blijft de fijnere stap (bv. "Wacht op klant")
// bewaard.
//
// Automatisch schuift een kaart enkel naar Offerte geaccepteerd (de klant
// bevestigde de offerte), Contract (gekoppeld contract verstuurd), Getekend
// contract (ondertekend) en Afgerond (de volledige contractwaarde
// gefactureerd, voorschotten en maandfacturen samen). In uitvoering zetten
// gebeurt altijd met de hand.

import { BRONNEN_LIJST, isBronKey, bronNaam } from '@/lib/sales/bronnen'
import { statusInfo, type OpdrachtStatus, type Koppelingen, type FactuurKoppeling } from '@/lib/opdrachten'
import { canonicalStatus } from '@/lib/contract-status'
import { normalizeBtw } from '@/lib/btw'

export type KolomKey = 'potentieel' | 'offerte' | 'geaccepteerd' | 'contract' | 'getekend' | 'uitvoering' | 'afgerond' | 'stopgezet'

export type Kolom = {
  key: KolomKey
  label: string
  /** Korte uitleg onder de kolomkop. */
  uitleg: string
  /** De statussen die in deze kolom vallen, in volgorde. */
  stappen: OpdrachtStatus[]
  /** Status die een kaart krijgt als je ze naar deze kolom sleept. */
  standaard: OpdrachtStatus
  /** Faselabel bovenaan de kaart en in de kolomkop (Tailwind, staat letterlijk hier voor de build). */
  label_kleur: string
  /** Dunne balk bovenaan de kolom. */
  balk: string
}

export const KOLOMMEN: Kolom[] = [
  { key: 'potentieel', label: 'Afspraak', uitleg: 'Een afspraak of eerste gesprek dat je opvolgt. Naam, dienst en notities volstaan.',
    stappen: ['open', 'voorstel_gevraagd', 'voorstel_bezig'], standaard: 'open',
    label_kleur: 'bg-slate-700 text-white', balk: 'bg-slate-500' },
  { key: 'offerte', label: 'Voorstel gestuurd', uitleg: 'Voorstel of offerte gedeeld met de klant.',
    stappen: ['voorstel_klaar', 'voorstel_voorgelegd'], standaard: 'voorstel_voorgelegd',
    label_kleur: 'bg-violet-600 text-white', balk: 'bg-violet-500' },
  { key: 'geaccepteerd', label: 'Voorstel aanvaard', uitleg: 'Vanzelf zodra de klant het voorstel bevestigt. Maak het contract op of zet het project in gang.',
    stappen: ['interesse'], standaard: 'interesse',
    label_kleur: 'bg-lime-600 text-white', balk: 'bg-lime-500' },
  { key: 'contract', label: 'Contract verstuurd', uitleg: 'Komt hier vanzelf zodra er een contract voor de klant gemaakt wordt.',
    stappen: ['contract_verstuurd'], standaard: 'contract_verstuurd',
    label_kleur: 'bg-blue-600 text-white', balk: 'bg-blue-500' },
  { key: 'getekend', label: 'Contract getekend', uitleg: 'Vanzelf zodra het contract getekend is. Wacht om in uitvoering te gaan.',
    stappen: ['getekend'], standaard: 'getekend',
    label_kleur: 'bg-teal-700 text-white', balk: 'bg-teal-600' },
  { key: 'uitvoering', label: 'In uitvoering', uitleg: 'Het project loopt en staat op Projecten. Hier zet je het zelf.',
    stappen: ['bezig', 'wacht', 'opgeleverd', 'te_factureren', 'factuur_verstuurd'], standaard: 'bezig',
    label_kleur: 'bg-orange-500 text-white', balk: 'bg-orange-400' },
  { key: 'afgerond', label: 'Afgerond', uitleg: 'Vanzelf zodra de volledige waarde gefactureerd is.',
    stappen: ['afgerond', 'betaald'], standaard: 'afgerond',
    label_kleur: 'bg-green-600 text-white', balk: 'bg-green-500' },
  { key: 'stopgezet', label: 'Verloren', uitleg: 'Geen akkoord, gaat niet door of vroegtijdig gestopt.',
    stappen: ['geen_interesse', 'geannuleerd'], standaard: 'geen_interesse',
    label_kleur: 'bg-red-600 text-white', balk: 'bg-red-500' },
]

export const kolomInfo = (key: KolomKey): Kolom => KOLOMMEN.find((k) => k.key === key) ?? KOLOMMEN[0]
export const isKolom = (v: unknown): v is KolomKey => KOLOMMEN.some((k) => k.key === v)

/** In welke kolom staat een opdracht met deze status? */
export function kolomVan(status: string | null | undefined): KolomKey {
  return KOLOMMEN.find((k) => (k.stappen as string[]).includes(String(status)))?.key ?? 'potentieel'
}

/** Positie van een kolom op het bord (stopgezet telt als zijspoor, achteraan). */
export const kolomRang = (key: KolomKey): number => KOLOMMEN.findIndex((k) => k.key === key)

/** Namen van de stappen zoals ze op het bord heten (een paar lezen anders dan in de lijst). */
const STAP_LABEL: Partial<Record<OpdrachtStatus, string>> = {
  open: 'Nieuw',
  voorstel_klaar: 'Projectvoorstel klaar',
  voorstel_voorgelegd: 'Voorstel gedeeld',
  interesse: 'Voorstel aanvaard',
  geen_interesse: 'Geen akkoord',
  geannuleerd: 'Vroegtijdig stopgezet',
}
export const stapLabel = (s: OpdrachtStatus | string): string => STAP_LABEL[s as OpdrachtStatus] ?? statusInfo(s).label

/**
 * Welke status krijgt een kaart als je ze naar `doel` sleept? Blijft ze in
 * dezelfde kolom, dan verandert er niets. Naar Stopgezet: wie nooit een
 * contract had, is "geen akkoord"; wie al getekend of bezig was, is
 * "vroegtijdig stopgezet".
 */
export function statusVoorKolom(huidig: OpdrachtStatus, doel: KolomKey): OpdrachtStatus {
  if (kolomVan(huidig) === doel) return huidig
  if (doel === 'stopgezet') return kolomRang(kolomVan(huidig)) >= kolomRang('getekend') ? 'geannuleerd' : 'geen_interesse'
  return kolomInfo(doel).standaard
}

// ── Diensten en hun kleur ────────────────────────────────────────────────────

export type DienstKey = 'social_media' | 'grafisch' | 'webdesign' | 'foto_video' | 'consultancy' | 'advertising' | 'ngs' | 'founders'

/**
 * Samengevoegde diensten (4 nov 2026): branding valt onder Grafisch ontwerp,
 * Meta ads en Google ads samen onder Advertising. Oude sleutels op bestaande
 * kaarten tellen gewoon als de nieuwe.
 */
export const DIENST_ALIAS: Record<string, DienstKey> = { branding: 'grafisch', meta_ads: 'advertising', google_ads: 'advertising' }

export type DienstInfo = {
  key: DienstKey | null
  label: string
  /** Kaartkleur (hele kaart), rand en tekst. */
  achtergrond: string
  rand: string
  tekst: string
  /** Donkere kaart: labels en knoppen in wit. */
  donker: boolean
  /** Andere schrijfwijzen die we als deze dienst herkennen. */
  ook?: string[]
  /** Kort, voor tussen haakjes naast de klant: "Bakkerij Peeters (sociale media)". */
  kort?: string
}

export const DIENSTEN: DienstInfo[] = [
  { key: 'social_media', label: 'Sociale media',         achtergrond: '#FFF5C2', rand: '#EBD670', tekst: '#2B2600', donker: false, ook: ['Social media', 'Socials', 'Social media management'] , kort: 'sociale media' },
  { key: 'grafisch',     label: 'Grafisch ontwerp',      achtergrond: '#FDE0DE', rand: '#F1ACA6', tekst: '#3A1210', donker: false, ook: ['Branding', 'Huisstijl', 'Grafisch ontwerp & branding', 'Grafisch ontwerp en branding'] , kort: 'grafisch ontwerp' },
  { key: 'webdesign',    label: 'Webdesign',             achtergrond: '#ECE2FB', rand: '#C7AEF0', tekst: '#241446', donker: false, kort: 'website' },
  { key: 'foto_video',   label: 'Foto & videografie',    achtergrond: '#DCF3E2', rand: '#9CD5AB', tekst: '#0F2E18', donker: false, kort: 'foto & video' },
  { key: 'consultancy',  label: 'Marketing consultancy', achtergrond: '#F0E4D6', rand: '#D2B694', tekst: '#33240F', donker: false, ook: ['Consultancy'] , kort: 'consultancy' },
  { key: 'advertising',  label: 'Advertising',           achtergrond: '#D6F4EF', rand: '#8FD4C8', tekst: '#0D302B', donker: false, ook: ['Meta ads', 'Google ads', 'Facebook ads', 'Instagram ads', 'Meta advertenties', 'Google advertenties', 'SEA', 'Advertenties', 'Ads', 'Meta & Google ads'] , kort: 'advertising' },
  { key: 'ngs',          label: 'NextGenSolutions (AI)', achtergrond: '#DDEBFC', rand: '#9FC2EE', tekst: '#0E2440', donker: false, ook: ['NextGenSolutions', 'AI'] , kort: 'AI-automatisatie' },
  { key: 'founders',     label: 'Founders of Flanders',  achtergrond: '#8A5A3B', rand: '#6B4329', tekst: '#FFFFFF', donker: true, kort: 'founder video' },
]

/** Kaart zonder dienst: wit. */
export const GEEN_DIENST: DienstInfo = { key: null, label: 'Geen dienst', achtergrond: '#FFFFFF', rand: '#E5E7EB', tekst: '#111827', donker: false }

const sleutelVan = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/** Info van een opgeslagen dienst: een vaste sleutel, een vast label, of eigen tekst (dan zonder kleur). */
export function dienstInfo(v: string): DienstInfo {
  const s = sleutelVan(v)
  const k = DIENST_ALIAS[v] ?? v
  const vast = DIENSTEN.find((d) => d.key === k || sleutelVan(d.label) === s || (d.ook ?? []).some((o) => sleutelVan(o) === s))
  return vast ?? { ...GEEN_DIENST, label: v }
}

/**
 * Waar gaat het project over, kort, voor tussen haakjes naast de klant:
 * de diensten ("sociale media", "website + advertising"), anders de titel.
 * Leeg als er niets is.
 */
export function projectOnderwerp(diensten: string[] | null | undefined, titel?: string | null): string {
  const korte = [...new Set((diensten ?? []).map((d) => { const i = dienstInfo(d); return i.kort ?? i.label.toLowerCase() }))]
  if (korte.length) return korte.length > 2 ? `${korte.slice(0, 2).join(' + ')} +${korte.length - 2}` : korte.join(' + ')
  return String(titel ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
}

/** "Bakkerij Peeters (sociale media)": klant met tussen haakjes waarover het gaat. */
export function projectNaam(klant: string | null | undefined, diensten: string[] | null | undefined, titel?: string | null): string {
  const k = String(klant ?? '').trim()
  const o = projectOnderwerp(diensten, titel)
  if (!k) return String(titel ?? '').trim() || 'Geen klant'
  return o && o.toLowerCase() !== k.toLowerCase() ? `${k} (${o})` : k
}

/** De kleur van de kaart: die van de eerste dienst met een vaste kleur. */
export function kaartKleur(diensten: string[] | null | undefined): DienstInfo {
  for (const d of diensten ?? []) {
    const i = dienstInfo(d)
    if (i.key) return i
  }
  return GEEN_DIENST
}

/**
 * Wat er binnenkomt nakijken: vaste diensten worden hun sleutel, eigen tekst
 * blijft (max. 40 tekens). Geen dubbels, hoogstens 6.
 */
export function normaliseerDiensten(v: unknown): string[] {
  const lijst = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  const uit: string[] = []
  for (const ruw of lijst) {
    const s = String(ruw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!s) continue
    const i = dienstInfo(s)
    const waarde = i.key ?? s
    if (!uit.some((x) => sleutelVan(x) === sleutelVan(waarde))) uit.push(waarde)
    if (uit.length >= 6) break
  }
  return uit
}

/**
 * Een voorstel van diensten op basis van de titel, voor kaarten die er nog
 * geen hebben. Enkel een voorstel: de mens bevestigt.
 */
export function raadDiensten(titel: string | null | undefined): DienstKey[] {
  const t = sleutelVan(String(titel ?? ''))
  const uit: DienstKey[] = []
  const als = (re: RegExp, k: DienstKey) => { if (re.test(t) && !uit.includes(k)) uit.push(k) }
  als(/founders/, 'founders')
  als(/google ads|google advert|adwords|\bsea\b|meta ads|facebook ads|instagram ads|meta advert|advertising|advertenties|campagne|\bads\b/, 'advertising')
  als(/social|\bsmm\b|instagram(?! ads)|linkedin|facebook(?! ads)|tiktok|community|content(?!shoot)/, 'social_media')
  als(/website|webshop|webdesign|landingspagina|wordpress|\bsite\b|\bweb\b/, 'webdesign')
  als(/huisstijl|branding|logo|merk|identiteit|grafisch|flyer|drukwerk|bestickering|sticker|belettering|brochure|affiche|visitekaart|ontwerp/, 'grafisch')
  als(/foto|video|reel|shoot|film|opname|drone/, 'foto_video')
  als(/consultancy|advies|strategie|marketingpartner|marketing partner|business partner|workshop|coaching/, 'consultancy')
  als(/\bai\b|chatbot|automatisatie|automatisering|solutions|\bcrm\b|software|programma|\bapp\b/, 'ngs')
  return uit.slice(0, 3)
}

// ── Verantwoordelijke ───────────────────────────────────────────────────────

/** Elk project heeft een verantwoordelijke: Marco, Bram, Chiara of Marco en Bram samen. */
export const PROJECT_VERANTWOORDELIJKEN = ['Marco', 'Bram', 'Chiara', 'Gezamenlijke lead'] as const
export type ProjectVerantwoordelijke = (typeof PROJECT_VERANTWOORDELIJKEN)[number]

/** Een vrije naam naar een van de keuzes ("Bram Reinquin" → Bram, "samen" → Gezamenlijke lead); anders null. */
export function projectVerantwoordelijke(v: unknown): ProjectVerantwoordelijke | null {
  const s = String(v ?? '').trim().toLowerCase()
  if (!s) return null
  if (s.startsWith('marco')) return 'Marco'
  if (s.startsWith('bram')) return 'Bram'
  if (s.startsWith('chiara')) return 'Chiara'
  if (/gezamen|samen|beide|bram.*marco|marco.*bram/.test(s)) return 'Gezamenlijke lead'
  return null
}

// ── Bron en offertekanaal ───────────────────────────────────────────────────

/** Eén bronnenlijst voor de hele app (fase 6, lib/sales/bronnen.ts). "inbound" van vroeger blijft geldig. */
export type Bron = string
export const BRONNEN: { key: Bron; label: string; uitleg: string }[] = BRONNEN_LIJST.map((b) => ({ key: b.key, label: b.label, uitleg: b.uitleg }))
export const isBron = (v: unknown): v is Bron => isBronKey(v)
export const bronLabel = (v: string | null | undefined): string | null => (v ? bronNaam(v) : null)

/** Voorstel voor de bron uit de leadbron van de pipeline (website = inbound, outbound = outbound; de rest weten we niet). */
export function bronUitLead(leadbron: string | null | undefined): Bron | null {
  if (leadbron === 'website') return 'inbound'
  if (leadbron === 'outbound' || leadbron === 'harrie') return 'outbound'
  return null
}

export const OFFERTE_VIA: { key: string; label: string }[] = [
  { key: 'mail', label: 'Per mail' },
  { key: 'telefonisch', label: 'Telefonisch' },
  { key: 'meeting', label: 'In een meeting' },
  { key: 'whatsapp', label: 'Via WhatsApp' },
  { key: 'projectvoorstel', label: 'Projectvoorstel (pdf)' },
]
/** Label van het kanaal: een vaste keuze of wat je zelf typte. */
export const offerteViaLabel = (v: string | null | undefined): string | null =>
  !v ? null : OFFERTE_VIA.find((o) => o.key === v)?.label ?? v

/** Vaste sleutel of eigen tekst (max. 60 tekens); leeg = null. */
export function normaliseerVia(v: unknown): string | null {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!s) return null
  return OFFERTE_VIA.find((o) => o.key === s || o.label.toLowerCase() === s.toLowerCase())?.key ?? s
}

// ── Facturatie: is de volledige waarde gefactureerd? ─────────────────────────

const VERSTUURD = new Set(['verstuurd', 'gefactureerd', 'betaald'])

export type Facturatie = {
  /** Al gefactureerd (verstuurd of betaald), excl. btw. */
  gefactureerd: number
  /** Waarop we afletteren: de contractwaarde (na verminderingen) of het bedrag van de opdracht. Null = onbekend. */
  totaal: number | null
  volledig: boolean
  bron: 'contract' | 'facturen' | null
}

/**
 * Hoeveel van de opdracht is gefactureerd?
 *
 * Met een gekoppeld contract telt de aflettering van dat contract (alle
 * facturen en maandfacturen samen, enkel het deel binnen de contractwaarde).
 * Zonder contract tellen de gekoppelde facturen tegenover het bedrag van de
 * opdracht; zonder bedrag is één verstuurde factuur genoeg als alle gekoppelde
 * facturen de deur uit zijn.
 */
export function facturatieVan(input: {
  contractId?: string | null
  /** Aflettering van het gekoppelde contract in centen (effectief = na verminderingen). */
  aflettering?: { effectiefCent: number | null; gefactureerdCent: number } | null
  facturen?: FactuurKoppeling[]
  bedragExcl?: number | null
}): Facturatie {
  if (input.contractId) {
    const a = input.aflettering
    if (!a) return { gefactureerd: 0, totaal: null, volledig: false, bron: 'contract' }
    const totaal = a.effectiefCent === null ? null : a.effectiefCent / 100
    const volledig = a.effectiefCent !== null && a.effectiefCent > 0 && a.gefactureerdCent >= a.effectiefCent
    return { gefactureerd: a.gefactureerdCent / 100, totaal, volledig, bron: 'contract' }
  }
  const facturen = (input.facturen ?? []).filter((f) => f.status !== 'geannuleerd')
  if (!facturen.length) return { gefactureerd: 0, totaal: input.bedragExcl ?? null, volledig: false, bron: null }
  const verstuurd = facturen.filter((f) => VERSTUURD.has(f.status))
  const somCent = verstuurd.reduce((t, f) => t + Math.round((Number(f.amount_excl) || 0) * 100), 0)
  const bedrag = input.bedragExcl !== null && input.bedragExcl !== undefined && Number(input.bedragExcl) > 0 ? Math.round(Number(input.bedragExcl) * 100) : null
  const volledig = bedrag !== null ? somCent >= bedrag : verstuurd.length > 0 && verstuurd.length === facturen.length
  return { gefactureerd: somCent / 100, totaal: bedrag !== null ? bedrag / 100 : null, volledig, bron: 'facturen' }
}

/**
 * Naar welke status mag een kaart vanzelf? Enkel de drie automatische
 * stappen: contract verstuurd, getekend, en afgerond als alles gefactureerd
 * is. Te factureren of factuur verstuurd zet het bord nooit zelf: In
 * uitvoering is een handmatige stap.
 */
export function automatischeStatus(
  k: Koppelingen | null | undefined, facturatie: Facturatie | null | undefined, offerteStatus?: string | null,
): OpdrachtStatus | null {
  if (facturatie?.volledig) return 'afgerond'
  const c = k?.contract?.status
  if (c === 'getekend') return 'getekend'
  if (c === 'verzonden' || c === 'geopend' || c === 'ingevuld') return 'contract_verstuurd'
  // De klant bevestigde de offerte van deze kaart.
  if (offerteStatus === 'geaccepteerd') return 'interesse'
  return null
}

/** Systeemnotitie bij een verplaatsing, bv. "Naar Offerte gestuurd (per mail)". */
export function verplaatsTekst(van: OpdrachtStatus, naar: OpdrachtStatus, extra?: { via?: string | null; reden?: string | null; automatisch?: string | null }): string | null {
  const a = kolomVan(van), b = kolomVan(naar)
  if (a === b) return van === naar ? null : `Stap: ${stapLabel(van)} → ${stapLabel(naar)}`
  let t = `${extra?.automatisch ? 'Automatisch naar' : 'Naar'} ${kolomInfo(b).label}`
  if (b === 'stopgezet') t = `${stapLabel(naar)}${extra?.reden ? `: ${extra.reden}` : ''}`
  if (b === 'offerte' && extra?.via) t += ` (${offerteViaLabel(extra.via)?.toLowerCase()})`
  if (extra?.automatisch) t += `: ${extra.automatisch}`
  return t
}

/** Volgorde binnen een kolom: wat het langst stilstaat onderaan, recent verplaatst bovenaan. */
export function sorteerInKolom<T extends { status_gewijzigd_op?: string | null; created_at: string }>(a: T, b: T): number {
  return (b.status_gewijzigd_op ?? b.created_at ?? '').localeCompare(a.status_gewijzigd_op ?? a.created_at ?? '')
}

/** Hele dagen sinds een tijdstip (voor "12 d in deze fase"). */
export function dagenSinds(iso: string | null | undefined, nu: Date = new Date()): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  return Math.max(0, Math.floor((nu.getTime() - t) / 86_400_000))
}



// ── Bedrijf: voor welk van onze bedrijven is het project? ────────────────────

export type Bedrijf = 'nextgenmedia' | 'nextgensolutions' | 'foundersofflanders'
export const BEDRIJVEN: { key: Bedrijf; label: string; kort: string }[] = [
  { key: 'nextgenmedia', label: 'NextGenMedia', kort: 'NGM' },
  { key: 'nextgensolutions', label: 'NextGenSolutions', kort: 'NGS' },
  { key: 'foundersofflanders', label: 'Founders of Flanders', kort: 'FoF' },
]
export const isBedrijf = (v: unknown): v is Bedrijf => BEDRIJVEN.some((b) => b.key === v)
export const bedrijfLabel = (v: string | null | undefined): string => BEDRIJVEN.find((b) => b.key === v)?.label ?? 'NextGenMedia'

/**
 * Nieuwe werking (28 nov 2026): Solutions staat enkel in de Pipeline. Een nieuwe
 * kaart kan geen NextGenSolutions of AI-automatisatie zijn, en een bestaande
 * kaart wordt het niet. Kaarten die het al waren blijven zoals ze zijn.
 */
export const SOLUTIONS_NIET_OP_PROJECTEN = 'Solutions staat enkel in de Pipeline van NextGenSolutions. Maak daar een deal.'
export function wordtSolutions(voor: { merk?: string | null; diensten?: string[] | null } | null, na: { merk?: string | null; diensten?: string[] | null }): boolean {
  const nu = bedrijfVan(na.merk ?? voor?.merk ?? null, na.diensten ?? voor?.diensten ?? []) === 'nextgensolutions'
  const was = !!voor && bedrijfVan(voor.merk ?? null, voor.diensten ?? []) === 'nextgensolutions'
  return nu && !was
}

/** Het bedrijf van een kaart: zoals ingesteld, anders afgeleid uit de diensten (NGS-dienst → NGS, Founders → FoF, anders NGM). */
export function bedrijfVan(merk: string | null | undefined, diensten: string[] | null | undefined): Bedrijf {
  if (isBedrijf(merk)) return merk
  const keys = (diensten ?? []).map((d) => dienstInfo(d).key)
  if (keys.includes('ngs')) return 'nextgensolutions'
  if (keys.includes('founders')) return 'foundersofflanders'
  return 'nextgenmedia'
}

/**
 * Het bedrijf van een kaart, één regel voor de hele app (2 dec 2026): een
 * gekozen merk gaat voor, dan het bedrijfsveld (`opdrachten.bedrijf`, uit de
 * classificatie), pas dan de diensten. Zo staat een Media-project met een
 * extra Solutions-dienst (bv. AI-video's) bij Media.
 */
export function bedrijfVanKaart(o: { merk?: string | null; bedrijf?: string | null; diensten?: string[] | null }): Bedrijf {
  if (isBedrijf(o.merk)) return o.merk
  if (o.bedrijf === 'nextgenmedia' || o.bedrijf === 'nextgensolutions') return o.bedrijf
  return bedrijfVan(null, o.diensten)
}

/**
 * Mag een lopende kaart van de klant een nieuw contract vanzelf krijgen? Een
 * contract van NextGenMedia komt nooit op een kaart van NextGenSolutions en
 * omgekeerd (7 dec 2026: het Media-contract van een klant belandde op zijn
 * Solutions-kaart). Weten we het bedrijf van het contract of de kaart niet, dan mag het.
 */
export function kaartPastBijContract(
  kaart: { merk?: string | null; bedrijf?: string | null; diensten?: string[] | null },
  contract: { bedrijf?: string | null; ngs_deal_id?: string | null },
): boolean {
  const vanContract = contract.ngs_deal_id ? 'nextgensolutions' : contract.bedrijf
  if (vanContract !== 'nextgenmedia' && vanContract !== 'nextgensolutions') return true
  const gekend = isBedrijf(kaart.merk) || kaart.bedrijf === 'nextgenmedia' || kaart.bedrijf === 'nextgensolutions' || (kaart.diensten ?? []).length > 0
  if (!gekend) return true
  const vanKaart = bedrijfVanKaart(kaart)
  if (vanKaart !== 'nextgenmedia' && vanKaart !== 'nextgensolutions') return true
  return vanKaart === vanContract
}

// ── Verplichte velden vanaf Offerte gestuurd ─────────────────────────────────

/** Btw-nummer zoals we het bewaren: hoofdletters, zonder spaties, punten of streepjes. */
export function normaliseerBtw(v: unknown): string | null {
  const s = normalizeBtw(String(v ?? ''))
  return s.length >= 8 && /^[A-Z]{0,2}[0-9A-Z]+$/.test(s) ? s.slice(0, 20) : null
}

/**
 * Wat is er nog aan te vullen op een kaart in `doel`? Vanaf Offerte gestuurd
 * (en verder, behalve Verloren) horen naam, btw-nummer en dienst er te staan.
 * Enkel een hint ("Nog aan te vullen"), nooit verplicht: verplaatsen en een
 * offerte versturen lukken altijd (2 dec 2026). Leeg = in orde.
 */
export function ontbreektVoorFase(doel: KolomKey, k: { naam: string | null | undefined; btw: string | null | undefined; diensten: string[] | null | undefined }): string[] {
  if (doel === 'stopgezet' || kolomRang(doel) < kolomRang('offerte')) return []
  const mist: string[] = []
  if (!String(k.naam ?? '').trim()) mist.push('naam')
  if (!normaliseerBtw(k.btw)) mist.push('btw-nummer')
  if (!(k.diensten ?? []).length) mist.push('dienst')
  return mist
}

// ── Filters: periode en waarde ───────────────────────────────────────────────

export type Periode = { soort: 'alles' } | { soort: 'jaar'; jaar: number } | { soort: 'kwartaal'; jaar: number; kwartaal: 1 | 2 | 3 | 4 } | { soort: 'maand'; jaar: number; maand: number }

/** Valt een datum (JJJJ-MM-DD of ISO) in de gekozen periode? */
export function inPeriode(datum: string | null | undefined, p: Periode): boolean {
  if (p.soort === 'alles') return true
  const d = String(datum ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false
  const jaar = Number(d.slice(0, 4)), maand = Number(d.slice(5, 7))
  if (jaar !== p.jaar) return false
  if (p.soort === 'jaar') return true
  if (p.soort === 'maand') return maand === p.maand
  return Math.ceil(maand / 3) === p.kwartaal
}

export const WAARDE_SCHIJVEN: { key: string; label: string; min: number; max: number | null }[] = [
  { key: 'alle', label: 'Elke waarde', min: 0, max: null },
  { key: 'tot1k', label: 'Tot € 1.000', min: 0, max: 1000 },
  { key: '1k5k', label: '€ 1.000 – 5.000', min: 1000, max: 5000 },
  { key: '5k10k', label: '€ 5.000 – 10.000', min: 5000, max: 10000 },
  { key: '10k', label: 'Meer dan € 10.000', min: 10000, max: null },
  { key: 'geen', label: 'Nog geen waarde', min: 0, max: null },
]

export function inWaardeSchijf(waarde: number | null | undefined, key: string): boolean {
  if (key === 'alle' || !key) return true
  const heeft = waarde !== null && waarde !== undefined && Number.isFinite(Number(waarde)) && Number(waarde) > 0
  if (key === 'geen') return !heeft
  if (!heeft) return false
  const s = WAARDE_SCHIJVEN.find((x) => x.key === key)
  if (!s) return true
  const w = Number(waarde)
  return w >= s.min && (s.max === null || w < s.max)
}

// ── Contract → kaart ─────────────────────────────────────────────────────────

/**
 * In welke fase hoort de kaart van een contract? Zodra een contract opgemaakt
 * is: Contract verstuurd. Getekend: Contract getekend. Geannuleerd, niet
 * aanvaard, vervangen of verlopen zonder handtekening: Verloren.
 */
export function statusUitContract(c: { status: string | null; expires_at?: string | null }, vandaag: string): OpdrachtStatus {
  const k = canonicalStatus(c.status)
  if (k === 'getekend') return 'getekend'
  if (k === 'geannuleerd' || k === 'niet_geaccepteerd' || k === 'vervangen' || k === 'verlopen') return 'geen_interesse'
  if (c.expires_at && String(c.expires_at).slice(0, 10) < vandaag) return 'geen_interesse'
  return 'contract_verstuurd'
}
