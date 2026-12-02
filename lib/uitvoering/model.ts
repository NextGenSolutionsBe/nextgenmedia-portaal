/**
 * Projecten (30 nov 2026): het werk ná de Pipeline. Zodra een kaart in de Pipeline
 * naar In uitvoering gaat, komt er een kaart op het bord Projecten van dat bedrijf,
 * in de eerste fase. NextGenSolutions werkt per soort traject (audit of
 * implementatie, uit het contract), NextGenMedia per dienst (sociale media,
 * website …), elk met eigen fases. De Pipeline zelf verandert niet.
 *
 * Pure regels, getest in tests/uitvoering.test.ts.
 */
import { dienstInfo, kolomVan, bedrijfVanKaart, type DienstKey } from '@/lib/opdrachten-kanban'

export type UitvoeringBedrijf = 'nextgenmedia' | 'nextgensolutions'
export const isUitvoeringBedrijf = (v: unknown): v is UitvoeringBedrijf => v === 'nextgenmedia' || v === 'nextgensolutions'
export const BEDRIJF_NAAM: Record<UitvoeringBedrijf, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions' }
/** In het adres: /admin/projecten/media en /admin/projecten/solutions. */
export const BEDRIJF_VAN_PAD: Record<string, UitvoeringBedrijf> = { media: 'nextgenmedia', solutions: 'nextgensolutions' }
export const PAD_VAN_BEDRIJF: Record<UitvoeringBedrijf, 'media' | 'solutions'> = { nextgenmedia: 'media', nextgensolutions: 'solutions' }

// ── Soort traject bij NextGenSolutions (staat op het contract) ───────────────

export type NgsSoort = 'audit' | 'implementatie' | 'anders'
export const NGS_SOORTEN: { key: NgsSoort; label: string; uitleg: string }[] = [
  { key: 'audit', label: 'Audit', uitleg: 'Audit en rapport' },
  { key: 'implementatie', label: 'Implementatie', uitleg: 'Bouwen na de audit' },
  { key: 'anders', label: 'Anders', uitleg: 'Bv. een opleiding, geen apart traject' },
]
export const isNgsSoort = (v: unknown): v is NgsSoort => v === 'audit' || v === 'implementatie' || v === 'anders'
export const ngsSoortLabel = (v: string | null | undefined) => NGS_SOORTEN.find((s) => s.key === v)?.label ?? null

/**
 * De wachtrij van Solutions (2 dec 2026): elk project dat In uitvoering gaat, komt
 * hier eerst. Van daar naar Audit of meteen naar Implementatie (bv. een opleiding).
 * De sleutel bleef `kiezen`, zodat bestaande kaarten gewoon in de wachtrij staan.
 */
export const KIEZEN = 'kiezen'
export const WACHTRIJ_LABEL = 'Wachtrij'

// ── Soorten en hun fases ─────────────────────────────────────────────────────

export type Fase = { key: string; label: string }
export type Soort = { key: string; label: string; bedrijf: UitvoeringBedrijf }

const f = (...labels: string[]): Fase[] => labels.map((l) => ({ key: faseSleutel(l), label: l }))

/** Een vaste sleutel uit een naam: "Logins en gegevens" → "logins_en_gegevens". */
export function faseSleutel(label: string): string {
  return label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'fase'
}

/** Media: één soort per dienst (zelfde sleutels als de diensten op de Pipeline), plus Algemeen zonder dienst. */
const MEDIA_DIENSTEN: DienstKey[] = ['social_media', 'webdesign', 'grafisch', 'foto_video', 'advertising', 'consultancy']

export const SOORTEN: Soort[] = [
  { key: 'audit', label: 'Audit', bedrijf: 'nextgensolutions' },
  { key: 'implementatie', label: 'Implementatie', bedrijf: 'nextgensolutions' },
  ...MEDIA_DIENSTEN.map((d) => ({ key: d, label: dienstInfo(d).label, bedrijf: 'nextgenmedia' as const })),
  { key: 'algemeen', label: 'Algemeen', bedrijf: 'nextgenmedia' },
]

/** Beginwaarden; de zaakvoerders passen ze aan op het bord (Fases aanpassen). */
export const STANDAARD_FASES: Record<string, Fase[]> = {
  // "Audit inplannen" is weg (2 dec 2026): een kaart die daar stond, staat nu in Audit (de eerste fase).
  audit: f('Audit', 'Rapport maken', 'Rapport opgeleverd'),
  implementatie: f('Briefing', 'User stories', 'In bouw', 'Review klant', 'Oplevering', 'Nazorg', 'Klaar'),
  social_media: f('Intakegesprek', 'Logins en gegevens', 'Wireframe Instagram', 'Shoot en scripts', 'Loopt'),
  webdesign: f('Intakegesprek', 'Eerste versie', 'Feedback', 'Tweede oplevering', 'Online'),
  grafisch: f('Intakegesprek', 'Eerste ontwerp', 'Feedback', 'Finale versie', 'Opgeleverd'),
  foto_video: f('Intakegesprek', 'Shoot inplannen', 'Shoot', 'Montage', 'Feedback', 'Opgeleverd'),
  advertising: f('Intakegesprek', 'Toegangen', 'Campagnes opzetten', 'Loopt'),
  consultancy: f('Intakegesprek', 'Analyse', 'Rapport', 'Opvolging'),
  algemeen: f('Intakegesprek', 'In uitvoering', 'Feedback', 'Opgeleverd'),
}

/** Wat bewaard is in app_settings (sleutel uitvoering_fases): enkel de soorten die iemand aanpaste. */
export type FaseInstellingen = Record<string, Fase[]>
export const FASES_SLEUTEL = 'uitvoering_fases'

export const soortInfo = (key: string | null | undefined): Soort | null => SOORTEN.find((s) => s.key === key) ?? null
export const soortLabel = (key: string | null | undefined): string => key === KIEZEN ? WACHTRIJ_LABEL : soortInfo(key)?.label ?? 'Algemeen'
export const soortenVoor = (b: UitvoeringBedrijf): Soort[] => SOORTEN.filter((s) => s.bedrijf === b)

/** De fases van een soort: wat bewaard is, anders de beginwaarde. */
export function fasesVan(inst: FaseInstellingen | null | undefined, soort: string): Fase[] {
  const eigen = inst?.[soort]
  if (Array.isArray(eigen) && eigen.length) return eigen
  return STANDAARD_FASES[soort] ?? STANDAARD_FASES.algemeen
}

/** Nakijken wat het scherm stuurt: 1 tot 12 fases, elk een naam, geen dubbele sleutels. */
export function controleerFases(invoer: unknown): { ok: true; fases: Fase[] } | { ok: false; fout: string } {
  if (!Array.isArray(invoer)) return { ok: false, fout: 'Geen fases ontvangen.' }
  const fases: Fase[] = []
  for (const x of invoer) {
    const label = typeof x === 'string' ? x : (x && typeof x === 'object' ? String((x as { label?: unknown }).label ?? '') : '')
    const l = label.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!l) continue
    const ruweKey = x && typeof x === 'object' && typeof (x as { key?: unknown }).key === 'string' ? String((x as { key: string }).key).trim() : ''
    // Een bestaande fase houdt haar sleutel (ook als de naam verandert), zodat de kaarten erin blijven staan.
    const gegeven = ruweKey ? faseSleutel(ruweKey) : ''
    let key = gegeven || faseSleutel(l)
    let i = 2
    while (fases.some((y) => y.key === key)) key = `${faseSleutel(l)}_${i++}`
    fases.push({ key, label: l })
  }
  if (!fases.length) return { ok: false, fout: 'Geef minstens één fase.' }
  if (fases.length > 12) return { ok: false, fout: 'Hoogstens 12 fases.' }
  return { ok: true, fases }
}

/** Staat de fase van een kaart (nog) in de lijst? Anders telt ze als de eerste fase. */
export function faseVanKaart(fases: Fase[], fase: string | null | undefined): Fase {
  return fases.find((x) => x.key === fase) ?? fases[0]
}

export function volgendeFase(fases: Fase[], fase: string | null | undefined): Fase | null {
  const i = fases.findIndex((x) => x.key === fase)
  return i >= 0 && i < fases.length - 1 ? fases[i + 1] : i < 0 && fases.length > 1 ? fases[1] : null
}

export const isLaatsteFase = (fases: Fase[], fase: string | null | undefined) => fases.length > 0 && fases[fases.length - 1].key === fase

// ── Wanneer en welke kaarten ─────────────────────────────────────────────────

/**
 * Komt er een kaart op Projecten? Enkel als de kaart in de Pipeline naar In
 * uitvoering gaat van een fase ervoor (niet terug uit Afgerond, niet binnen In uitvoering).
 */
export function gaatInUitvoering(oudStatus: string | null | undefined, nieuwStatus: string | null | undefined): boolean {
  if (!nieuwStatus || kolomVan(nieuwStatus) !== 'uitvoering') return false
  const oud = oudStatus ? kolomVan(oudStatus) : null
  return oud !== 'uitvoering' && oud !== 'afgerond'
}

/**
 * Welke kaarten bij een project uit de Pipeline horen.
 * Solutions: altijd één kaart in de wachtrij (2 dec 2026); van daar gaat ze naar
 * Audit of Implementatie. De soort op het contract is enkel nog een hint.
 * Media: één kaart per dienst; zonder dienst één kaart Algemeen.
 * Het bedrijf: gekozen merk, dan het bedrijfsveld, dan de diensten (bedrijfVanKaart).
 */
export function kaartenVoorProject(p: { merk: string | null | undefined; bedrijf?: string | null; diensten: string[] | null | undefined; ngsSoort?: string | null | undefined }): { bedrijf: UitvoeringBedrijf; soorten: string[] } {
  const b = bedrijfVanKaart({ merk: p.merk, bedrijf: p.bedrijf, diensten: p.diensten })
  if (b === 'nextgensolutions') return { bedrijf: 'nextgensolutions', soorten: [KIEZEN] }
  const diensten = [...new Set((p.diensten ?? []).map((d) => dienstInfo(d).key).filter((k): k is DienstKey => !!k && MEDIA_DIENSTEN.includes(k)))]
  return { bedrijf: 'nextgenmedia', soorten: diensten.length ? diensten : ['algemeen'] }
}

/**
 * Naar welk traject mag een kaart van Solutions? Uit de wachtrij naar Audit of
 * Implementatie (audit overslaan), en een audit naar Implementatie (na het rapport,
 * of eerder als de klant meteen wil bouwen). Null = mag, anders de reden.
 */
export function waaromNietNaarSoort(van: string, naar: string): string | null {
  if (naar !== 'audit' && naar !== 'implementatie') return 'Kies audit of implementatie.'
  if (van === naar) return `Deze kaart staat al bij ${soortLabel(naar)}.`
  if (van === KIEZEN) return null
  if (van === 'audit' && naar === 'implementatie') return null
  return 'Een implementatie gaat niet terug naar de audit.'
}

/** De eerste fase van een soort (een kaart in de wachtrij krijgt de fase "kiezen"). */
export function beginFase(inst: FaseInstellingen | null | undefined, soort: string): string {
  return soort === KIEZEN ? KIEZEN : fasesVan(inst, soort)[0].key
}

// ── Deadline ─────────────────────────────────────────────────────────────────

const DAG = 86_400_000
const dagen = (van: string, tot: string) => Math.round((Date.parse(`${tot}T12:00:00Z`) - Date.parse(`${van}T12:00:00Z`)) / DAG)

/** "Deadline vandaag", "2 dagen te laat", "Deadline do 4 dec". `vandaag` = yyyy-mm-dd in Belgische tijd. */
export function deadlineLabel(deadline: string | null | undefined, vandaag: string): { tekst: string; telaat: boolean; vandaag: boolean } | null {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return null
  const d = dagen(vandaag, deadline)
  if (d < 0) return { tekst: `${-d} ${d === -1 ? 'dag' : 'dagen'} te laat`, telaat: true, vandaag: false }
  if (d === 0) return { tekst: 'Deadline vandaag', telaat: false, vandaag: true }
  if (d === 1) return { tekst: 'Deadline morgen', telaat: false, vandaag: false }
  const datum = new Date(`${deadline}T12:00:00Z`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  return { tekst: `Deadline ${datum.replace('.', '')}`, telaat: false, vandaag: false }
}

/** Nakijken: een datum yyyy-mm-dd of leeg. */
export function leesDeadline(v: unknown): string | null | undefined {
  if (v === null || v === '') return null
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T12:00:00Z`))) return undefined
  return v
}

/** Wie werkt eraan: namen uit Personeel, zonder dubbels, hoogstens 6. */
export function leesWie(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean))].slice(0, 6)
}

/** De regel op de kaart in de Pipeline als er kaarten op Projecten bijkomen. */
export function pipelineRegel(bedrijf: UitvoeringBedrijf, kaarten: { soort: string; fase: string }[], inst: FaseInstellingen | null | undefined): string {
  if (!kaarten.length) return ''
  const delen = kaarten.map((k) => k.soort === KIEZEN ? 'in de wachtrij (daarna audit of implementatie)' : `${soortLabel(k.soort)} (${fasesVan(inst, k.soort)[0].label})`)
  return `Staat nu ook op Projecten van ${BEDRIJF_NAAM[bedrijf]}: ${delen.join(', ')}.`
}
