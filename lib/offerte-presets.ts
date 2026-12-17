/**
 * Presets in de offerte-editor van NextGenMedia (werking versie 3, fase 6a).
 * Eén klik zet een dienst met haar fiche (wat inbegrepen is en wat niet) en
 * haar prijs op de offerte. Alles komt uit Instellingen → Werking → Presets;
 * niets staat vast in de code. Enkel een voorstel in het formulier: wie de
 * offerte opmaakt, kan alles nog aanpassen.
 * Pure regels, getest in tests/werking-v3-fase6a.test.ts.
 */
import { bedragVan, type DienstFicheKey, type ExtraLijn, type OfferteInhoud, type Waarden } from './offerte-fiche'
import { losItemLijn } from './offerte-pakket'
import type { LosItem } from './werking/instellingen'
import {
  brandingInVolgorde, brandingRang, doorlooptijdTekst, eur, isBrandingKey, schemaTekst,
  type BrandingInstellingen, type BrandingKey, type BrandingPakket, type Preset, type SchemaStap,
} from './werking/presets'

const regelsVan = (v: unknown): string[] => String(Array.isArray(v) ? v.join('\n') : v ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
const zetRegels = (fiche: Waarden, key: string, regels: string[]) => { if (regels.length) fiche[key] = regels.join('\n'); else delete fiche[key] }
/** Regels toevoegen zonder dubbels. */
function erbij(fiche: Waarden, key: string, nieuw: string[]) {
  const nu = regelsVan(fiche[key])
  zetRegels(fiche, key, [...nu, ...nieuw.filter((r) => !nu.includes(r))])
}
/** Regels van een preset weer weghalen (enkel als ze er nog letterlijk staan). */
function eraf(fiche: Waarden, key: string, weg: string[]) {
  zetRegels(fiche, key, regelsVan(fiche[key]).filter((r) => !weg.includes(r)))
}

/** Komt er een preset Ads op de offerte? Dan geen opstartkost en het advertentiebudget nooit via ons. */
export const heeftAds = (i: Pick<OfferteInhoud, 'extra'>) => i.extra.some((e) => /^ads_/.test(e.preset ?? ''))
export const heeftPreset = (i: Pick<OfferteInhoud, 'extra'>, key: string) => i.extra.some((e) => e.preset === key)

/** Een preset op de offerte zetten: de dienst, de fiche en één prijslijn (eenmalig of per maand). */
export function presetInOfferte(i: OfferteInhoud, p: Preset, o: { maanden?: number | null } = {}): OfferteInhoud {
  const k = p.fiche as DienstFicheKey
  const fiche: Waarden = { ...(i.fiches[k] ?? {}) }
  erbij(fiche, 'inbegrepen', p.inbegrepen)
  erbij(fiche, 'niet_inbegrepen', p.niet)
  const prijs: Waarden = { ...i.prijs }
  if (p.groep === 'ads') {
    // Ads: geen opstartkost; het advertentiebudget betaalt de klant rechtstreeks, nooit in ons honorarium.
    if (p.prijs !== null) fiche.vergoeding = String(p.prijs)
    fiche.budget_wie = 'De klant, rechtstreeks aan het platform'
    if (p.key === 'ads_beide') fiche.platform = [...new Set([...(Array.isArray(fiche.platform) ? fiche.platform : []), 'Meta', 'Google'])]
    delete prijs.setup
    prijs.budget_via_ons = 'nee'
  }
  const lijn: ExtraLijn = {
    omschrijving: `${p.naam}${p.vanaf ? ' (vanaf)' : ''}`,
    bedrag: p.prijs === null ? '' : String(p.prijs),
    preset: p.key,
    ...(p.per === 'maand' ? { per_maand: true, ...(o.maanden ? { maanden: String(o.maanden) } : {}) } : {}),
  }
  return {
    ...i,
    diensten: i.diensten.includes(k) ? i.diensten : [...i.diensten, k],
    fiches: { ...i.fiches, [k]: fiche },
    prijs,
    extra: [...i.extra.filter((e) => e.preset !== p.key), lijn],
  }
}

/** Een preset weer weg: de prijslijn en de regels die ze in de fiche zette. */
export function presetUitOfferte(i: OfferteInhoud, p: Preset, alle: Preset[] = []): OfferteInhoud {
  const k = p.fiche as DienstFicheKey
  const fiche: Waarden = { ...(i.fiches[k] ?? {}) }
  // Regels die een andere preset op deze offerte nog nodig heeft, blijven staan.
  const anderen = alle.filter((x) => x.key !== p.key && heeftPreset(i, x.key))
  const blijft = (r: string) => anderen.some((x) => x.inbegrepen.includes(r) || x.niet.includes(r))
  eraf(fiche, 'inbegrepen', p.inbegrepen.filter((r) => !blijft(r)))
  eraf(fiche, 'niet_inbegrepen', p.niet.filter((r) => !blijft(r)))
  return { ...i, fiches: { ...i.fiches, [k]: fiche }, extra: i.extra.filter((e) => e.preset !== p.key) }
}

/** Een losse foto of video (per uur of halve dag) met haar fiche: wat inbegrepen is. */
export function losItemInOfferte(i: OfferteInhoud, x: LosItem): OfferteInhoud {
  const fiche: Waarden = { ...(i.fiches.video_foto ?? {}) }
  erbij(fiche, 'inbegrepen', [x.naam])
  return {
    ...i,
    diensten: i.diensten.includes('video_foto') ? i.diensten : [...i.diensten, 'video_foto'],
    fiches: { ...i.fiches, video_foto: fiche },
    extra: [...i.extra, { ...losItemLijn(x), preset: `los_${x.key}` }],
  }
}

// ── Branding ────────────────────────────────────────────────────────────────

export const brandingPreset = (k: BrandingKey) => `branding_${k}`
const BRANDING_PRESET = /^branding_(autoriteit|compleet|basis)$/

/** De brandinglijn van een offerte: welk pakket, het bedrag en het betaalschema. */
export function brandingUitInhoud(inhoud: Pick<OfferteInhoud, 'extra'> | null | undefined): { key: BrandingKey; lijn: ExtraLijn; bedrag: number; schema: SchemaStap[] | null; upgradeVan: string | null } | null {
  const lijn = (inhoud?.extra ?? []).find((e) => BRANDING_PRESET.test(e.preset ?? ''))
  if (!lijn) return null
  const key = (lijn.preset ?? '').replace('branding_', '')
  if (!isBrandingKey(key)) return null
  return { key, lijn, bedrag: bedragVan(lijn.bedrag), schema: lijn.schema ?? null, upgradeVan: lijn.upgrade_van ?? null }
}

/** De vorige brandingofferte van de klant (aanvaard), voor de upgradegarantie. */
export type VorigeBranding = { offerteId: string; nummer: string | null; key: BrandingKey; naam: string; waarde: number; aanvaardOp: string }

/** Dagen tussen twee datums (JJJJ-MM-DD of ISO), op kalenderdagen in Brussel. */
const dagenTussen = (van: string, tot: string) => Math.round((Date.parse(`${tot.slice(0, 10)}T12:00:00Z`) - Date.parse(`${van.slice(0, 10)}T12:00:00Z`)) / 86_400_000)

/**
 * Upgradegarantie: gaat de klant binnen `upgrade_dagen` na het akkoord op zijn
 * vorige brandingofferte een pakket hoger, dan rekent de offerte enkel het
 * verschil aan. Lager of hetzelfde pakket, of te laat: geen upgrade.
 */
export function upgradeVoorstel(vorige: VorigeBranding | null, nieuw: BrandingPakket, b: Pick<BrandingInstellingen, 'upgrade_dagen'>, vandaag: string): { kan: boolean; verschil: number; reden: string } {
  if (!vorige) return { kan: false, verschil: nieuw.prijs, reden: 'Geen eerdere brandingofferte van deze klant.' }
  if (brandingRang(nieuw.key) <= brandingRang(vorige.key)) return { kan: false, verschil: nieuw.prijs, reden: `${nieuw.naam} is geen pakket hoger dan ${vorige.naam}.` }
  const dagen = dagenTussen(vorige.aanvaardOp, vandaag)
  if (dagen > b.upgrade_dagen) return { kan: false, verschil: nieuw.prijs, reden: `Het akkoord op ${vorige.naam} is ${dagen} dagen oud (de garantie geldt ${b.upgrade_dagen} dagen).` }
  const verschil = Math.max(0, Math.round((nieuw.prijs - vorige.waarde) * 100) / 100)
  return { kan: true, verschil, reden: `Upgrade van ${vorige.naam}${vorige.nummer ? ` (${vorige.nummer})` : ''}: enkel het verschil.` }
}

/**
 * Een brandingpakket op de offerte: de fiche met het gekozen pakket, de
 * doorlooptijd, de revisierondes logo, de drie pakketten in de volgorde
 * Autoriteit, Compleet, Basis, en één prijslijn met het betaalschema.
 * Met `upgrade` (zie upgradeVoorstel) staat enkel het verschil op de lijn.
 */
export function brandingInOfferte(i: OfferteInhoud, key: BrandingKey, b: BrandingInstellingen, upgrade: { vorige: VorigeBranding; verschil: number } | null = null): OfferteInhoud {
  const p = b.pakketten.find((x) => x.key === key)
  if (!p) return i
  const fiche: Waarden = { ...(i.fiches.branding ?? {}) }
  // Wat een ander pakket eerder in de fiche zette, eerst weg.
  const extraRonde = `Extra revisieronde logo: ${eur(b.extra_ronde)} per ronde`
  for (const x of b.pakketten) { eraf(fiche, 'inbegrepen', x.inbegrepen); eraf(fiche, 'niet_inbegrepen', x.niet) }
  eraf(fiche, 'niet_inbegrepen', regelsVan(fiche.niet_inbegrepen).filter((r) => r.startsWith('Extra revisieronde logo:')))
  fiche.pakket = p.naam
  fiche.doorlooptijd = doorlooptijdTekst(p)
  fiche.revisies = String(p.revisies_logo)
  fiche.pakketten_overzicht = brandingInVolgorde(b.pakketten)
    .map((x) => `${x.naam}: ${eur(x.prijs)}, ${doorlooptijdTekst(x)}, ${x.revisies_logo} revisierondes logo${x.key === key ? ' (gekozen)' : ''}`).join('\n')
  erbij(fiche, 'inbegrepen', p.inbegrepen)
  erbij(fiche, 'niet_inbegrepen', [...p.niet, extraRonde])
  const lijn: ExtraLijn = {
    omschrijving: upgrade ? `Branding ${p.naam} (upgrade van ${upgrade.vorige.naam}${upgrade.vorige.nummer ? `, ${upgrade.vorige.nummer}` : ''}: enkel het verschil)` : `Branding ${p.naam}`,
    bedrag: String(upgrade ? upgrade.verschil : p.prijs),
    preset: brandingPreset(key), schema: p.schema,
    ...(upgrade ? { upgrade_van: upgrade.vorige.offerteId } : {}),
  }
  return {
    ...i,
    diensten: i.diensten.includes('branding') ? i.diensten : [...i.diensten, 'branding'],
    fiches: { ...i.fiches, branding: fiche },
    prijs: { ...i.prijs, betaling: schemaTekst(p.schema) },
    extra: [...i.extra.filter((e) => !BRANDING_PRESET.test(e.preset ?? '')), lijn],
  }
}
