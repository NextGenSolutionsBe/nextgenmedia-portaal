/**
 * Een offerte inspreken (2 dec 2026). Wie de offerte opmaakt, vertelt wat erin
 * moet ("contentshoot op 15 januari, drie reels voor € 700"), de AI zet het in
 * de velden van de offerte-editor. Hier enkel de opdracht aan de AI en het
 * nakijken van wat terugkomt, tegen het echte model (lib/offerte-fiche.ts):
 * onbekende diensten en velden vallen weg, getallen moeten kloppen, datums
 * binnen bereik, en een bedrag komt enkel mee als het gezegd werd of in onze
 * prijslijst staat (Instellingen → Werking). Er wordt niets bewaard: het
 * formulier toont het voorstel, een mens bewaart.
 * Pure module, getest in tests/offerte-inspreken.test.ts. Het invullen zelf
 * staat in lib/offerte-invullen.ts (ook in de browser).
 */
import { ALGEMEEN, DIENST_FICHES, PRIJS, bedragVan, ficheVan, isVerantwoordelijke, type DienstFicheKey, type Veld, type Verantwoordelijke, type Waarden } from './offerte-fiche'
import { zoekKlant } from './werkopdrachten/inspreken'
import type { MailMerk } from './merk-mail'
import type { MediaInstellingen } from './werking/instellingen'
import { BRANDING_KEYS, presetPrijsTekst, type BrandingKey, type PresetInstellingen } from './werking/presets'

export type InspraakPrijzen = {
  media: Pick<MediaInstellingen, 'pakketten' | 'losse_items' | 'community_management' | 'looptijd_eerste_maanden' | 'verlenging_maanden'> | null
  presets: PresetInstellingen | null
  /** NextGenSolutions: Care per maand, migratie vanaf, de audit (basis + per proces). */
  care: { naam: string; prijs: number }[]
  migratie_vanaf: number | null
  audit: { basis: number; per_proces: number; max: number } | null
}

export type OfferteInspraakContext = InspraakPrijzen & {
  vandaag: string
  klanten: { id: string; naam: string }[]
  /** Voornaam van wie inspreekt ("ik maak de offerte"). */
  spreker: string | null
}

export type FicheVoorstel = { key: DienstFicheKey; velden: Waarden }
export type ExtraVoorstel = { omschrijving: string; bedrag: string; per_maand?: boolean; maanden?: string }

export type OfferteVoorstel = {
  klant: { id: string; naam: string } | null
  /** De klant zoals gehoord, als we ze niet zeker vonden. */
  klantGehoord: string | null
  merk: MailMerk | null
  verantwoordelijke: Verantwoordelijke | null
  /** Algemene gegevens (nooit offertenummer of datum van de offerte). */
  algemeen: Waarden
  diensten: FicheVoorstel[]
  /** Pakket social media (NextGenMedia). `community` null = niet gezegd. */
  pakket: { key: string; community: boolean | null; verlenging: boolean } | null
  /** Presets uit Instellingen → Werking; `bedrag` enkel als er een andere prijs gezegd werd. */
  presets: { key: string; bedrag: string | null }[]
  branding: BrandingKey | null
  /** Losse foto of video: hoeveel uur of halve dagen. */
  losse: { key: string; aantal: number }[]
  prijs: Waarden
  extra: ExtraVoorstel[]
  /** Wat de AI voorstelde maar niet overgenomen werd (bv. een bedrag dat niet gezegd werd). */
  weggelaten: string[]
  opmerking: string | null
}

const DATUM = /^\d{4}-\d{2}-\d{2}$/
const DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag']
const MERKEN: MailMerk[] = ['nextgenmedia', 'nextgensolutions']
/** Wat de AI in de algemene gegevens mag invullen (offertenummer en datum van de offerte niet). */
export const ALGEMEEN_INSPRAAK = ['projectnaam', 'contactpersoon', 'email', 'telefoon', 'geldig_tot', 'doel', 'startdatum', 'looptijd', 'feedback_contact'] as const
/** Velden die enkel een preset of pakket invult. */
const NIET_VIA_AI = new Set(['pakketten_overzicht'])
const BEDRAG_PRIJS = ['setup', 'maandelijks', 'advertentiebudget', 'verplaatsing', 'huur', 'licenties', 'extern'] as const
const BTW_OK = [0, 6, 12, 21]

const plusDagen = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const rond = (n: number) => Math.round(n * 100) / 100
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
function tekst(v: unknown, max: number): string | null {
  const s = Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).join('\n') : typeof v === 'string' || typeof v === 'number' ? String(v) : ''
  const t = s.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
  return t || null
}
const eur = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

/** Een getal zoals de AI het geeft (7, "7", "1,5") of null. */
function getal(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.trim().replace(',', '.')) : NaN
  return Number.isFinite(n) && n >= min && n <= max ? rond(n) : null
}
/** Zoals een getal in het formulier staat: 3, 1,5. */
const getalTekst = (n: number) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','))
/** Zoals een bedrag in het formulier staat: 700, 1250,50. */
export const bedragTekst = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','))

function datum(v: unknown, vandaag: string, vanaf = -7): string | null {
  if (typeof v !== 'string' || !DATUM.test(v) || !Number.isFinite(Date.parse(`${v}T12:00:00Z`))) return null
  if (v < plusDagen(vandaag, vanaf) || v > plusDagen(vandaag, 400)) return null
  return v
}

// ── Bedragen die gezegd werden ──────────────────────────────────────────────

const EENHEDEN: Record<string, number> = {
  nul: 0, een: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9, tien: 10, elf: 11, twaalf: 12,
  dertien: 13, veertien: 14, vijftien: 15, zestien: 16, zeventien: 17, achttien: 18, negentien: 19,
}
const TIENTALLEN: Record<string, number> = { twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70, tachtig: 80, negentig: 90 }
const SAMEN = /^(een|twee|drie|vier|vijf|zes|zeven|acht|negen)(?:en|ën)(twintig|dertig|veertig|vijftig|zestig|zeventig|tachtig|negentig)$/

function onder100(w: string): number | null {
  if (w in EENHEDEN) return EENHEDEN[w]
  if (w in TIENTALLEN) return TIENTALLEN[w]
  const m = SAMEN.exec(w)
  return m ? EENHEDEN[m[1]] + TIENTALLEN[m[2]] : null
}
function onder1000(w: string): number | null {
  const i = w.indexOf('honderd')
  if (i < 0) return onder100(w)
  const l = i ? onder100(w.slice(0, i)) : 1
  const r = w.slice(i + 7) ? onder100(w.slice(i + 7)) : 0
  return l === null || r === null || l === 0 ? null : l * 100 + r
}
/** Een getal in woorden: "zevenhonderd" → 700, "tweeduizendvijfhonderd" → 2500, "drieëntwintig" → 23. */
export function getalUitWoord(woord: string): number | null {
  const w = woord.toLowerCase().replace(/é/g, 'e').trim()
  if (!w) return null
  const i = w.indexOf('duizend')
  if (i < 0) return onder1000(w)
  const l = i ? onder1000(w.slice(0, i)) : 1
  const r = w.slice(i + 7) ? onder1000(w.slice(i + 7)) : 0
  return l === null || r === null || l === 0 ? null : l * 1000 + r
}

/** "1.250,50" → 1250.5, "1 250" → 1250, "700" → 700, "1250.50" → 1250.5. */
function cijfers(ruw: string): number | null {
  let s = ruw.replace(/[\s\u00a0]/g, '')
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^[1-9]\d{0,2}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '')
  else s = s.replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) ? rond(n) : null
}

/**
 * Alle getallen die in de tekst staan, in cijfers ("€ 1.250", "2,5k") of in
 * woorden ("zevenhonderd euro", "twaalfhonderd vijftig"). Een bedrag dat de AI
 * voorstelt, moet hierin staan of in onze prijslijst.
 */
export function getallenInTekst(zin: string): Set<number> {
  const uit = new Set<number>()
  for (const m of zin.matchAll(/(\d{1,3}(?:[.\u00a0 ]\d{3})+(?:,\d{1,2})?(?!\d)|\d+(?:[.,]\d+)?)(\s*(?:k|duizend)\b)?/gi)) {
    const n = cijfers(m[1])
    if (n === null) continue
    uit.add(n)
    if (m[2]) uit.add(rond(n * 1000))
  }
  // Losse groepen ook, voor het geval twee getallen naast elkaar staan ("2 300").
  for (const m of zin.matchAll(/\d+(?:,\d{1,2})?/g)) { const n = cijfers(m[0]); if (n !== null) uit.add(n) }
  // In woorden, ook verspreid over twee woorden ("duizend tweehonderd", "vijf duizend").
  const woorden = [...zin.toLowerCase().matchAll(/[a-zà-ÿ]+/g)]
  let vorige: { n: number; eind: number } | null = null
  for (const m of woorden) {
    const n = getalUitWoord(m[0])
    const start = m.index ?? 0
    if (n === null) { vorige = null; continue }
    uit.add(n)
    if (vorige && /^\s+$/.test(zin.slice(vorige.eind, start))) {
      const a: number = vorige.n
      let samen: number | null = null
      if ((n === 100 || n === 1000) && a > 0 && a < n) samen = a * n
      else if (a >= 1000 && a % 1000 === 0 && n < 1000) samen = a + n
      else if (a >= 100 && a % 100 === 0 && n < 100) samen = a + n
      if (samen !== null) { uit.add(samen); vorige = { n: samen, eind: start + m[0].length }; continue }
    }
    vorige = { n, eind: start + m[0].length }
  }
  return uit
}

/** Elke prijs uit onze prijslijst (die mag de AI gebruiken als de spreker dat pakket of die dienst noemt). */
export function prijzenUitLijst(c: InspraakPrijzen): Set<number> {
  const uit = new Set<number>()
  for (const p of c.media?.pakketten ?? []) { uit.add(p.prijs); uit.add(p.community) }
  for (const x of c.media?.losse_items ?? []) uit.add(x.prijs)
  for (const p of c.presets?.items ?? []) if (p.prijs !== null) uit.add(p.prijs)
  for (const p of c.presets?.branding.pakketten ?? []) uit.add(p.prijs)
  if (c.presets) uit.add(c.presets.branding.extra_ronde)
  for (const p of c.care) uit.add(p.prijs)
  if (c.migratie_vanaf !== null) uit.add(c.migratie_vanaf)
  if (c.audit) {
    uit.add(c.audit.basis); uit.add(c.audit.per_proces)
    for (let n = 1; n <= c.audit.max; n++) uit.add(rond(c.audit.basis + c.audit.per_proces * n))
  }
  return uit
}

// ── De opdracht aan de AI ───────────────────────────────────────────────────

function veldTekst(v: Veld): string {
  const soort = v.soort === 'keuzes' ? `keuzes: ${(v.opties ?? []).join(' | ')}` : v.soort === 'keuze' ? `één van: ${(v.opties ?? []).join(' | ')}` : v.soort === 'janee' ? 'ja of nee' : v.soort
  const extra = v.soort === 'janee' && v.bijJa ? `; bij ja ook "${v.bijJa.key}" (${v.bijJa.label}, ${v.bijJa.soort})` : ''
  return `"${v.key}" (${v.label}; ${soort}${v.eenheid ? `, ${v.eenheid}` : ''}${extra})`
}

function prijslijst(c: InspraakPrijzen): string {
  const r: string[] = []
  if (c.media) {
    r.push('NextGenMedia, social media beheer (pakket, per maand):')
    for (const p of c.media.pakketten) r.push(`- pakket "${p.key}" ${p.naam}: ${eur(p.prijs)} per maand (${p.posts} posts, ${p.reels} reels, ${p.stories} stories per maand); ${c.media.community_management.naam} + ${eur(p.community)} per maand`)
    r.push(`  Eerste contract ${c.media.looptijd_eerste_maanden} maanden, verlenging ${c.media.verlenging_maanden} maanden.`)
    r.push('NextGenMedia, losse foto en video (losse_items, aantal = uren of halve dagen):')
    for (const x of c.media.losse_items) r.push(`- "${x.key}" ${x.naam}: ${eur(x.prijs)} per ${x.eenheid}`)
  }
  if (c.presets) {
    r.push('NextGenMedia, presets (website, hosting, onderhoud, ads, strategie):')
    for (const p of c.presets.items) r.push(`- "${p.key}" ${p.naam}: ${presetPrijsTekst(p)}`)
    r.push('NextGenMedia, branding (pakket):')
    for (const p of c.presets.branding.pakketten) r.push(`- "${p.key}" ${p.naam}: ${eur(p.prijs)}`)
  }
  if (c.audit || c.care.length || c.migratie_vanaf !== null) {
    r.push('NextGenSolutions (als post in "extra"):')
    if (c.audit) r.push(`- Audit: ${eur(c.audit.basis)} plus ${eur(c.audit.per_proces)} per proces (hoogstens ${c.audit.max} processen)`)
    for (const p of c.care) r.push(`- Care ${p.naam}: ${eur(p.prijs)} per maand`)
    if (c.migratie_vanaf !== null) r.push(`- Migratie naar een ander platform: vanaf ${eur(c.migratie_vanaf)}`)
  }
  return r.join('\n')
}

/** Wat de AI moet doen. Enkel de tekst, de klantnamen, de velden en onze prijslijst gaan mee. */
export function offerteInspraakPrompt(zin: string, c: OfferteInspraakContext): string {
  const dag = DAGEN[new Date(`${c.vandaag}T12:00:00Z`).getUTCDay()]
  const fiches = DIENST_FICHES.map((f) => {
    const velden = f.velden.flatMap((v) => (NIET_VIA_AI.has(v.key) ? [] : [veldTekst(v)]))
    return `- "${f.key}" ${f.titel}: ${velden.join(', ')}`
  }).join('\n')
  const algemeen = ALGEMEEN.filter((v) => (ALGEMEEN_INSPRAAK as readonly string[]).includes(v.key)).map(veldTekst).join(', ')
  const prijs = PRIJS.map(veldTekst).join(', ')
  return `Je zet een ingesproken offerte om naar de velden van onze offerte-editor. Wij zijn NextGen Agency: NextGenMedia (content, social media, video en foto, websites, advertenties, branding) en NextGenSolutions (AI-automatisatie en software op maat).${c.spreker ? ` ${c.spreker} spreekt.` : ''}

Vandaag is ${dag} ${c.vandaag}. Reken "volgende donderdag", "15 januari", "binnen twee weken" uit vanaf vandaag (de eerstvolgende zulke dag; een maand zonder jaar is de eerstvolgende).

Klanten (enkel kiezen als de spreker er duidelijk een noemt):
${c.klanten.slice(0, 1000).map((k) => `- ${k.naam}`).join('\n') || '- (geen)'}

Algemene velden: ${algemeen}

Dienstfiches (sleutel, titel en velden):
${fiches}

Prijsblok: ${prijs}

Onze prijslijst (excl. btw):
${prijslijst(c) || '- (geen)'}

Geef UITSLUITEND geldige JSON:
{
  "klant": "naam zoals in de lijst, of zoals gehoord, of null",
  "merk": "nextgenmedia | nextgensolutions | null",
  "verantwoordelijke": "marco | bram | chiara | null",
  "algemeen": { "projectnaam": "korte naam van het project, bv. Contentshoot reels januari", "...": "andere algemene velden enkel als ze gezegd zijn" },
  "diensten": [{ "fiche": "sleutel van de fiche", "velden": { "veldsleutel": "waarde" } }],
  "pakket": { "key": "sleutel van het pakket social media", "community": true | false | null, "verlenging": false } of null,
  "presets": [{ "key": "sleutel van de preset", "bedrag": null of een ander gezegd bedrag }],
  "branding": "sleutel van het brandingpakket of null",
  "losse_items": [{ "key": "sleutel", "aantal": 2 }],
  "prijs": { "veldsleutel": "waarde" },
  "extra": [{ "omschrijving": "korte omschrijving van de post", "bedrag": 700, "per_maand": false, "maanden": null }],
  "opmerking": "wat onduidelijk was of nog ontbreekt (één zin), of null"
}

Regels:
- Verzin niets. Wat niet gezegd is, laat je weg of null. Geen klanten, datums, aantallen, namen of e-mailadressen die niet gezegd zijn.
- Bedragen: enkel een bedrag dat letterlijk gezegd is, of de prijs uit onze prijslijst van een pakket, preset of item dat de spreker noemt. Nooit zelf rekenen: geen totalen, geen kortingen, geen prijs per stuk uitrekenen.
- Een prijs voor een concreet onderdeel ("drie reels voor 700 euro") is een post in "extra" met die omschrijving en dat bedrag (eenmalig). "prijs.setup" enkel voor een opstart- of setupkost, "prijs.maandelijks" enkel voor een maandbedrag dat niet uit een pakket of preset komt, met "prijs.maanden" als de looptijd gezegd is.
- Noemt de spreker een pakket, preset of brandingpakket uit de prijslijst, gebruik dan "pakket", "presets" of "branding" en zet die prijs niet nog eens in "extra" of "prijs". Noemt hij er een andere prijs bij, zet die in "bedrag" van de preset.
- Losse foto of video per uur of halve dag: "losse_items" met het aantal uren of halve dagen.
- Diensten: enkel fiches uit de lijst en enkel hun veldsleutels. Keuzes zoveel mogelijk uit de opties; ja/nee als "ja" of "nee". "inbegrepen" en "niet_inbegrepen": een lijst met korte regels, enkel wat gezegd is.
- Een shootdatum of gewenste start: "algemeen.startdatum" als leesbare tekst, bv. "Shoot op donderdag 15 januari 2027".
- "geldig_tot" enkel als de spreker zegt hoe lang de offerte geldt (YYYY-MM-DD).
- "merk" enkel als de spreker NextGenMedia of NextGenSolutions (of Media of Solutions) noemt. "verantwoordelijke" enkel als Marco, Bram of Chiara genoemd wordt als wie de offerte maakt of opvolgt${c.spreker ? `, of als de spreker zegt dat hij dat zelf is (dan ${c.spreker.toLowerCase()})` : ''}.
- "contactpersoon" is iemand bij de klant. Schrijf kort en zakelijk, in gewone taal, zonder marketingtaal.

Ingesproken tekst:
"""
${zin}
"""`
}

// ── Wat de AI teruggaf nakijken ─────────────────────────────────────────────

/** Een keuze uit de vaste opties, los van hoofdletters ("reels" = "Reels"). */
function optie(v: Veld, s: string): string | null {
  const k = s.trim().toLowerCase()
  return (v.opties ?? []).find((o) => o.toLowerCase() === k) ?? null
}

type Bedragen = { toegestaan: (n: number) => boolean; weg: (wat: string) => void }

/** Eén veld nakijken volgens zijn soort; `uit` krijgt enkel wat klopt. */
function veldNakijken(v: Veld, w: unknown, uit: Waarden, c: { vandaag: string; b: Bedragen; label: string }) {
  if (w === null || w === undefined || w === '') return
  switch (v.soort) {
    case 'keuzes':
    case 'keuze': {
      const lijst = (Array.isArray(w) ? w : String(w).split(/[,;]/)).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 20)
      const gekend = [...new Set(lijst.map((x) => optie(v, x)).filter((x): x is string => !!x))]
      const andere = lijst.filter((x) => !optie(v, x)).map((x) => x.slice(0, 80))
      if (v.soort === 'keuze') {
        if (gekend[0]) uit[v.key] = gekend[0]
        else if (andere[0]) uit[`${v.key}_andere`] = andere[0]
      } else {
        if (gekend.length) uit[v.key] = gekend
        if (andere.length) uit[`${v.key}_andere`] = andere.join(', ').slice(0, 200)
      }
      return
    }
    case 'janee': {
      const j = w === true || /^(ja|yes|true|inbegrepen)$/i.test(String(w)) ? 'ja' : w === false || /^(nee|no|false|niet)$/i.test(String(w)) ? 'nee' : null
      if (j) uit[v.key] = j
      return
    }
    case 'getal': {
      const n = getal(w, 0, 100_000)
      if (n !== null) uit[v.key] = getalTekst(n)
      return
    }
    case 'bedrag': {
      const n = getal(typeof w === 'string' ? String(bedragVan(w) || w) : w, 0, 1_000_000)
      if (n === null) return
      if (c.b.toegestaan(n)) uit[v.key] = bedragTekst(n)
      else c.b.weg(`${eur(n)} bij ${c.label}`)
      return
    }
    case 'datum': {
      const d = datum(w, c.vandaag)
      if (d) uit[v.key] = d
      return
    }
    default: {
      const t = tekst(w, v.soort === 'lang' ? 3000 : 300)
      if (t) uit[v.key] = v.soort === 'lang' ? t : t.replace(/\n+/g, ' ')
    }
  }
}

/** De velden van één fiche nakijken: onbekende sleutels weg, ja/nee-detail enkel bij ja. */
function ficheNakijken(key: DienstFicheKey, ruw: unknown, c: { vandaag: string; b: Bedragen }): Waarden {
  const f = ficheVan(key)!
  const r = obj(ruw)
  const uit: Waarden = {}
  for (const v of f.velden) {
    if (NIET_VIA_AI.has(v.key)) continue
    const label = `${f.titel}: ${v.label}`
    veldNakijken(v, r[v.key], uit, { ...c, label })
    if (v.soort === 'keuzes' || v.soort === 'keuze') {
      // Een eigen keuze kan ook apart komen ("type_andere").
      const andere = tekst(r[`${v.key}_andere`], 200)
      if (andere && !uit[`${v.key}_andere`]) uit[`${v.key}_andere`] = andere.replace(/\n+/g, ', ')
    }
    if (v.soort === 'janee' && v.bijJa) {
      const detail: Waarden = {}
      veldNakijken(v.bijJa, r[v.bijJa.key], detail, { ...c, label: `${f.titel}: ${v.bijJa.label}` })
      // Een detail zonder ja/nee betekent ja ("rapportering maandelijks").
      if (detail[v.bijJa.key] !== undefined && uit[v.key] !== 'nee') { uit[v.key] = 'ja'; Object.assign(uit, detail) }
    }
  }
  return uit
}

/** Alles in kleine letters zonder spaties, om te kijken of iets letterlijk gezegd werd. */
const plat = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/**
 * Wat de AI teruggaf nakijken tegen het model van de offerte. Geen enkel
 * bruikbaar veld = geen voorstel (null).
 */
export function leesOfferteVoorstel(ruw: unknown, c: OfferteInspraakContext, zin: string): OfferteVoorstel | null {
  if (!ruw || typeof ruw !== 'object' || Array.isArray(ruw)) return null
  const r = ruw as Record<string, unknown>
  const gezegd = getallenInTekst(zin)
  const lijst = prijzenUitLijst(c)
  const weggelaten: string[] = []
  const b: Bedragen = { toegestaan: (n) => gezegd.has(rond(n)) || lijst.has(rond(n)), weg: (wat) => { if (!weggelaten.includes(wat)) weggelaten.push(wat) } }

  // Klant: enkel als we ze zeker vinden in de lijst.
  const klantNaam = tekst(r.klant, 120)?.replace(/\n+/g, ' ') ?? null
  const klantId = klantNaam ? zoekKlant(klantNaam, c.klanten) : null
  const klant = klantId ? { id: klantId, naam: c.klanten.find((k) => k.id === klantId)!.naam } : null

  const merk = MERKEN.find((m) => m === String(r.merk ?? '').toLowerCase().replace(/\s+/g, '')) ?? null
  const wieRuw = String(r.verantwoordelijke ?? '').trim().toLowerCase().split(/\s+/)[0]
  const verantwoordelijke = isVerantwoordelijke(wieRuw) ? wieRuw : null

  // Algemene gegevens.
  const algemeen: Waarden = {}
  const ra = obj(r.algemeen)
  for (const key of ALGEMEEN_INSPRAAK) {
    const v = ALGEMEEN.find((x) => x.key === key)!
    const w = ra[key]
    if (key === 'geldig_tot') { const d = datum(w, c.vandaag, 0); if (d) algemeen.geldig_tot = d; continue }
    if (key === 'email') {
      const e = tekst(w, 120)?.toLowerCase().replace(/\s+/g, '') ?? ''
      if (!e) continue
      if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) && plat(zin).includes(e)) algemeen.email = e
      else b.weg(`E-mailadres ${e}`)
      continue
    }
    if (key === 'telefoon') {
      const t = tekst(w, 40)?.replace(/\n+/g, ' ') ?? ''
      const cijfersT = t.replace(/\D/g, '')
      if (!t) continue
      if (cijfersT.length >= 8 && zin.replace(/\D/g, '').includes(cijfersT.replace(/^32/, '').replace(/^0/, ''))) algemeen.telefoon = t
      else b.weg(`Telefoonnummer ${t}`)
      continue
    }
    veldNakijken(v, w, algemeen, { vandaag: c.vandaag, b, label: v.label })
  }

  // Diensten: enkel gekende fiches, elk één keer, in de volgorde van de tekst.
  const diensten: FicheVoorstel[] = []
  for (const d of Array.isArray(r.diensten) ? r.diensten : []) {
    const o = obj(d)
    const key = String(o.fiche ?? o.key ?? '').trim()
    if (!ficheVan(key) || diensten.some((x) => x.key === key)) continue
    diensten.push({ key: key as DienstFicheKey, velden: ficheNakijken(key as DienstFicheKey, o.velden, { vandaag: c.vandaag, b }) })
  }

  // Pakket social media, presets, branding en losse items: enkel wat in onze instellingen staat.
  const rp = obj(r.pakket)
  const pKey = String(rp.key ?? '').trim().toLowerCase()
  const pakket = c.media?.pakketten.some((p) => p.key === pKey)
    ? { key: pKey, community: typeof rp.community === 'boolean' ? rp.community : null, verlenging: rp.verlenging === true }
    : null

  const presets: OfferteVoorstel['presets'] = []
  for (const p of Array.isArray(r.presets) ? r.presets : []) {
    const o = typeof p === 'string' ? { key: p } : obj(p)
    const preset = c.presets?.items.find((x) => x.key === String(o.key ?? '').trim())
    if (!preset || presets.some((x) => x.key === preset.key)) continue
    const n = getal(o.bedrag, 0, 1_000_000)
    let bedrag: string | null = null
    if (n !== null && n !== preset.prijs) {
      if (b.toegestaan(n)) bedrag = bedragTekst(n)
      else b.weg(`${eur(n)} bij ${preset.naam}`)
    }
    // Op maat zonder gezegde prijs: de prijs vul je zelf in.
    presets.push({ key: preset.key, bedrag })
  }

  const bKey = String(r.branding ?? '').trim().toLowerCase()
  const branding = c.presets && (BRANDING_KEYS as readonly string[]).includes(bKey) && c.presets.branding.pakketten.some((p) => p.key === bKey) ? bKey as BrandingKey : null

  const losse: OfferteVoorstel['losse'] = []
  for (const x of Array.isArray(r.losse_items) ? r.losse_items : []) {
    const o = obj(x)
    const item = c.media?.losse_items.find((y) => y.key === String(o.key ?? '').trim())
    const n = getal(o.aantal ?? 1, 0.5, 100)
    if (!item || n === null || losse.some((y) => y.key === item.key)) continue
    losse.push({ key: item.key, aantal: Math.round(n * 2) / 2 })
  }

  // Prijsblok.
  const prijs: Waarden = {}
  const rpr = obj(r.prijs)
  for (const v of PRIJS) {
    const w = rpr[v.key]
    if (w === null || w === undefined || w === '') continue
    if (v.key === 'btw') { const n = getal(w, 0, 100); if (n !== null && BTW_OK.includes(n)) prijs.btw = String(n); continue }
    if (v.key === 'maanden') { const n = getal(w, 1, 120); if (n !== null) prijs.maanden = String(Math.round(n)); continue }
    veldNakijken(v, w, prijs, { vandaag: c.vandaag, b, label: `Prijs: ${v.label}` })
  }
  for (const k of BEDRAG_PRIJS) if (prijs[k] === '0') delete prijs[k]

  // Eigen posten: een omschrijving is nodig; een bedrag enkel als het gezegd werd.
  const extra: ExtraVoorstel[] = []
  for (const e of Array.isArray(r.extra) ? r.extra : []) {
    const o = obj(e)
    const omschrijving = tekst(o.omschrijving, 200)?.replace(/\n+/g, ' ')
    if (!omschrijving || omschrijving.length < 2 || extra.some((x) => x.omschrijving.toLowerCase() === omschrijving.toLowerCase())) continue
    const n = getal(typeof o.bedrag === 'string' ? (bedragVan(o.bedrag) || o.bedrag) : o.bedrag, 0, 1_000_000)
    let bedrag = ''
    if (n !== null && n > 0) {
      if (b.toegestaan(n)) bedrag = bedragTekst(n)
      else b.weg(`${eur(n)} bij ${omschrijving}`)
    }
    const lijn: ExtraVoorstel = { omschrijving, bedrag }
    if (o.per_maand === true) {
      lijn.per_maand = true
      const m = getal(o.maanden, 1, 120)
      if (m !== null) lijn.maanden = String(Math.round(m))
    }
    extra.push(lijn)
    if (extra.length >= 20) break
  }

  const voorstel: OfferteVoorstel = {
    klant, klantGehoord: klantNaam && !klant ? klantNaam : null,
    merk, verantwoordelijke, algemeen, diensten, pakket, presets, branding, losse, prijs, extra,
    weggelaten, opmerking: tekst(r.opmerking, 300)?.replace(/\n+/g, ' ') ?? null,
  }
  return heeftInhoud(voorstel) ? voorstel : null
}

/** Staat er iets in het voorstel dat het formulier kan invullen? */
export function heeftInhoud(v: OfferteVoorstel): boolean {
  return !!(v.klant || v.klantGehoord || v.merk || v.verantwoordelijke || Object.keys(v.algemeen).length || v.diensten.length || v.pakket
    || v.presets.length || v.branding || v.losse.length || Object.keys(v.prijs).length || v.extra.length)
}

/** Het antwoord van de AI: het JSON-blok uit de tekst. */
export function jsonUitAntwoord(tekstAntwoord: string): unknown {
  const a = tekstAntwoord.indexOf('{'), e = tekstAntwoord.lastIndexOf('}')
  if (a < 0 || e <= a) return null
  try { return JSON.parse(tekstAntwoord.slice(a, e + 1)) } catch { return null }
}
