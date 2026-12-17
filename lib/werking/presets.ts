/**
 * Presets voor de offerte-editor van NextGenMedia en de brandingpakketten
 * (werking versie 3, fase 6a, 28 nov 2026). Eén sleutel in Instellingen →
 * Werking: `presets`. Elke prijs is een instelling met een status (bevestigd
 * of voorstel), elk pakket heeft een fiche: wat inbegrepen is en wat niet.
 * "Op maat" heeft geen prijs. Bewust zonder imports uit instellingen.ts (die
 * importeert dit bestand), zodat er geen kringverwijzing is.
 * Pure regels (client-safe), getest in tests/werking-v3-fase6a.test.ts.
 */

export type PresetPer = 'eenmalig' | 'maand'
export type PresetFiche = 'website' | 'ads' | 'consultancy'

/** Eén preset in de offerte-editor. `prijs` null = op maat (geen prijs, die vul je zelf in). */
export type Preset = {
  key: string
  naam: string
  fiche: PresetFiche
  groep: 'website' | 'hosting' | 'onderhoud' | 'ads' | 'strategie'
  prijs: number | null
  /** "vanaf": de prijs is een ondergrens. */
  vanaf: boolean
  per: PresetPer
  bevestigd: boolean
  inbegrepen: string[]
  niet: string[]
}

export const BRANDING_KEYS = ['autoriteit', 'compleet', 'basis'] as const
export type BrandingKey = (typeof BRANDING_KEYS)[number]
export const isBrandingKey = (v: unknown): v is BrandingKey => BRANDING_KEYS.includes(v as BrandingKey)

/** Wanneer een deel van de brandingprijs gefactureerd wordt. */
export const BRANDING_MOMENTEN = [
  { key: 'start', label: 'bij de start' },
  { key: 'concept', label: 'na het concept' },
  { key: 'oplevering', label: 'bij oplevering' },
] as const
export type BrandingMoment = (typeof BRANDING_MOMENTEN)[number]['key']
export type SchemaStap = { moment: BrandingMoment; pct: number }

export type BrandingPakket = {
  key: BrandingKey
  naam: string
  prijs: number
  /** Doorlooptijd in weken: van en tot (gelijk = één getal). */
  weken_van: number
  weken_tot: number
  revisies_logo: number
  schema: SchemaStap[]
  /** Wat het pakket inhoudt (één per regel op de offerte). Leeg tot jullie het invullen. */
  inbegrepen: string[]
  niet: string[]
}

export type BrandingInstellingen = {
  pakketten: BrandingPakket[]
  /** Prijs van een extra revisieronde (excl. btw). */
  extra_ronde: number
  /** Upgradegarantie: binnen zoveel dagen een pakket hoger = enkel het verschil. */
  upgrade_dagen: number
  /** Feedback later dan zoveel werkdagen schuift de planning evenveel werkdagen op. */
  feedback_werkdagen: number
  /** De zaakvoerders keurden prijzen, schema's, doorlooptijden en de extra ronde goed. */
  bevestigd: boolean
}

export type PresetInstellingen = { items: Preset[]; branding: BrandingInstellingen }

const website = (key: string, naam: string, prijs: number | null, inbegrepen: string[], extra: Partial<Preset> = {}): Preset => ({
  key, naam, fiche: 'website', groep: 'website', prijs, vanaf: false, per: 'eenmalig', bevestigd: true,
  inbegrepen, niet: ['Hosting en domein (apart)', 'Onderhoud (apart)'], ...extra,
})
const maand = (key: string, naam: string, groep: Preset['groep'], fiche: PresetFiche, prijs: number, inbegrepen: string[], niet: string[] = []): Preset => ({
  key, naam, fiche, groep, prijs, vanaf: false, per: 'maand', bevestigd: true, inbegrepen, niet,
})

/** De tabel uit de opdracht van 28 nov 2026 (versie 3, fase 6). Alles excl. btw. */
export const STANDAARD_PRESETS: PresetInstellingen = {
  items: [
    website('website_onepager', 'Website onepager, SEO en GEO', 995, ['Onepager', 'SEO en GEO']),
    website('website_5', "Website tot 5 pagina's", 1995, ["Tot 5 pagina's"]),
    website('website_10', "Website tot 10 pagina's", 2995, ["Tot 10 pagina's"]),
    website('website_maat', "Website meer dan 10 pagina's", null, ["Meer dan 10 pagina's, op maat"]),
    website('cms', 'CMS met database (bv. vacatures of projecten)', 750, ['CMS met database'], { vanaf: true, niet: [] }),
    website('online_betalen', 'Online betalen', 750, ['Online betalen'], { vanaf: true, niet: [] }),
    // Prijslijst van 30 nov 2026: hosting € 30 / € 65, onderhoud = hosting en domeinnaam plus de inbegrepen tijd.
    maand('hosting', 'Hosting en domeinnaam', 'hosting', 'website', 30, ['Hosting en domeinnaam'], ['Database']),
    maand('hosting_db', 'Hosting en domeinnaam met database', 'hosting', 'website', 65, ['Hosting en domeinnaam', 'Database op een eigen server: tot 2 GB database, 10 GB bestanden en 20 GB dataverkeer per maand'], ['Meer nodig? Dan eerst een prijs']),
    maand('onderhoud_1', 'Onderhoud onepager, hosting en tot een kwartier', 'onderhoud', 'website', 65, ['Onderhoud van een onepager', 'Hosting en domeinnaam', 'Tot een kwartier aanpassingen per maand']),
    maand('onderhoud_5', "Onderhoud tot 5 pagina's, hosting en 1 uur", 'onderhoud', 'website', 105, ["Onderhoud tot 5 pagina's", 'Hosting en domeinnaam', '1 uur aanpassingen per maand']),
    maand('onderhoud_10', "Onderhoud tot 10 pagina's, hosting en 1,5 uur", 'onderhoud', 'website', 145, ["Onderhoud tot 10 pagina's", 'Hosting en domeinnaam', '1,5 uur aanpassingen per maand']),
    maand('onderhoud_db', 'Database bij onderhoud', 'onderhoud', 'website', 35, ['Database bij het onderhoud']),
    maand('ads_een', 'Ads, één kanaal (Meta of Google)', 'ads', 'ads', 495, ['Beheer van één kanaal: Meta of Google', 'Geen opstartkost'], ['Advertentiebudget: dat betaal je rechtstreeks aan het platform']),
    maand('ads_beide', 'Ads, Meta en Google samen', 'ads', 'ads', 895, ['Beheer van Meta en Google samen', 'Geen opstartkost'], ['Advertentiebudget: dat betaal je rechtstreeks aan het platform']),
    { key: 'strategie', naam: 'Strategietraject marketing', fiche: 'consultancy', groep: 'strategie', prijs: 2950, vanaf: false, per: 'eenmalig', bevestigd: true, inbegrepen: ['Scan', 'Workshop van een halve dag', 'Plan', 'Presentatie', 'Klaar in 2 tot 3 weken'], niet: ['Uitvoering van het plan'] },
    maand('sparren', 'Maandelijks sparren', 'strategie', 'consultancy', 395, ['Eén uur sparren per maand', 'Daarna een rapport in pdf'], ['Uitvoering van de volgende stappen']),
  ],
  // Branding: prijslijst van 30 nov 2026 (prijzen, weken, concepten, rondes en betaalschema).
  branding: {
    pakketten: [
      // Prijslijst van 30 nov 2026 (bevestigd).
      { key: 'autoriteit', naam: 'Autoriteit', prijs: 6950, weken_van: 8, weken_tot: 12, revisies_logo: 3, schema: [{ moment: 'start', pct: 30 }, { moment: 'concept', pct: 30 }, { moment: 'oplevering', pct: 40 }], inbegrepen: ['4 logoconcepten', '3 revisierondes', 'Een volledig brandboek met tone of voice', 'Voor een team dat zijn merk sterk wil neerzetten'], niet: [] },
      { key: 'compleet', naam: 'Compleet', prijs: 3950, weken_van: 6, weken_tot: 8, revisies_logo: 2, schema: [{ moment: 'start', pct: 40 }, { moment: 'concept', pct: 30 }, { moment: 'oplevering', pct: 30 }], inbegrepen: ['3 logoconcepten', '2 revisierondes', "Een brandboek van 15 tot 25 pagina's", 'Voor een groeiende kmo van 5 tot 25 mensen'], niet: [] },
      { key: 'basis', naam: 'Basis', prijs: 1950, weken_van: 4, weken_tot: 4, revisies_logo: 2, schema: [{ moment: 'start', pct: 50 }, { moment: 'oplevering', pct: 50 }], inbegrepen: ['3 logoconcepten', '2 revisierondes', 'Een mini-stijlgids', 'Voor een starter of een kleine zaak'], niet: [] },
    ],
    extra_ronde: 120, upgrade_dagen: 30, feedback_werkdagen: 3, bevestigd: true,
  },
}

// ── Nakijken ────────────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const getal = (v: unknown, std: number, min: number, max: number): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return v !== null && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : std
}
const tekst = (v: unknown, std: string, max: number) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : std)
const regels = (v: unknown, std: string[]) => (Array.isArray(v) ? (v as unknown[]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)).filter(Boolean).slice(0, 15) : std)

/** Een betaalschema klopt als de stappen in volgorde staan (start, concept, oplevering), elk één keer, en samen 100% zijn. */
export function geldigSchema(v: unknown): SchemaStap[] | null {
  if (!Array.isArray(v) || !v.length || v.length > 3) return null
  const volgorde = BRANDING_MOMENTEN.map((m) => m.key as string)
  const stappen = (v as unknown[]).map((x) => { const o = obj(x); return { moment: String(o.moment ?? '') as BrandingMoment, pct: Number(o.pct) } })
  let vorige = -1
  for (const s of stappen) {
    const i = volgorde.indexOf(s.moment)
    if (i <= vorige || !Number.isFinite(s.pct) || s.pct <= 0 || s.pct > 100) return null
    vorige = i
  }
  if (Math.round(stappen.reduce((t, s) => t + s.pct, 0) * 100) !== 10_000) return null
  return stappen.map((s) => ({ moment: s.moment, pct: Math.round(s.pct * 100) / 100 }))
}

export function leesPresets(ruw: unknown): PresetInstellingen {
  const r = obj(ruw), S = STANDAARD_PRESETS
  const ri = Array.isArray(r.items) ? (r.items as unknown[]) : []
  const br = obj(r.branding), rp = Array.isArray(br.pakketten) ? (br.pakketten as unknown[]) : []
  return {
    items: S.items.map((std) => {
      const x = obj(ri.find((p) => obj(p).key === std.key))
      return {
        ...std,
        naam: tekst(x.naam, std.naam, 90),
        // Op maat blijft op maat: daar hoort geen prijs bij.
        prijs: std.prijs === null ? null : getal(x.prijs, std.prijs, 0, 1_000_000),
        vanaf: typeof x.vanaf === 'boolean' ? x.vanaf : std.vanaf,
        bevestigd: typeof x.bevestigd === 'boolean' ? x.bevestigd : std.bevestigd,
        inbegrepen: regels(x.inbegrepen, std.inbegrepen),
        niet: regels(x.niet, std.niet),
      }
    }),
    branding: {
      pakketten: S.branding.pakketten.map((std) => {
        const x = obj(rp.find((p) => obj(p).key === std.key))
        const van = Math.round(getal(x.weken_van, std.weken_van, 1, 104))
        const tot = Math.round(getal(x.weken_tot, std.weken_tot, 1, 104))
        return {
          key: std.key, naam: tekst(x.naam, std.naam, 30), prijs: getal(x.prijs, std.prijs, 0, 1_000_000),
          weken_van: tot >= van ? van : std.weken_van, weken_tot: tot >= van ? tot : std.weken_tot,
          revisies_logo: Math.round(getal(x.revisies_logo, std.revisies_logo, 0, 10)),
          schema: geldigSchema(x.schema) ?? std.schema,
          inbegrepen: regels(x.inbegrepen, std.inbegrepen), niet: regels(x.niet, std.niet),
        }
      }),
      extra_ronde: getal(br.extra_ronde, S.branding.extra_ronde, 0, 100_000),
      upgrade_dagen: Math.round(getal(br.upgrade_dagen, S.branding.upgrade_dagen, 0, 365)),
      feedback_werkdagen: Math.round(getal(br.feedback_werkdagen, S.branding.feedback_werkdagen, 0, 60)),
      bevestigd: typeof br.bevestigd === 'boolean' ? br.bevestigd : S.branding.bevestigd,
    },
  }
}

// ── Teksten ─────────────────────────────────────────────────────────────────

export const eur = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`

/** "€ 750" / "vanaf € 750" / "€ 95 per maand" / "op maat". */
export function presetPrijsTekst(p: Pick<Preset, 'prijs' | 'vanaf' | 'per'>): string {
  if (p.prijs === null) return 'op maat'
  return `${p.vanaf ? 'vanaf ' : ''}${eur(p.prijs)}${p.per === 'maand' ? ' per maand' : ''}`
}

/** "4 weken" of "6 tot 8 weken". */
export const doorlooptijdTekst = (p: Pick<BrandingPakket, 'weken_van' | 'weken_tot'>) => (p.weken_van === p.weken_tot ? `${p.weken_tot} weken` : `${p.weken_van} tot ${p.weken_tot} weken`)

/** "40% bij de start, 30% na het concept, 30% bij oplevering". */
export function schemaTekst(schema: SchemaStap[]): string {
  return schema.map((s) => `${String(s.pct).replace('.', ',')}% ${BRANDING_MOMENTEN.find((m) => m.key === s.moment)?.label ?? s.moment}`).join(', ')
}

/** De pakketten in de volgorde van de offerte: Autoriteit, Compleet, Basis. */
export function brandingInVolgorde(pakketten: BrandingPakket[]): BrandingPakket[] {
  return [...pakketten].sort((a, b) => BRANDING_KEYS.indexOf(a.key) - BRANDING_KEYS.indexOf(b.key))
}

/** Hoe hoog staat een pakket? Basis = 0, Compleet = 1, Autoriteit = 2. */
export const brandingRang = (k: BrandingKey) => BRANDING_KEYS.length - 1 - BRANDING_KEYS.indexOf(k)
