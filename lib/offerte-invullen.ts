/**
 * Een ingesproken offerte in het formulier zetten (2 dec 2026). Het voorstel
 * (lib/offerte-inspreken.ts) vult standaard enkel wat nog leeg is; met
 * `overschrijven` ook wat al ingevuld was. Pakketten, presets, branding en
 * losse items lopen via dezelfde functies als de knoppen in de editor, dus
 * met de prijzen uit Instellingen → Werking. Er wordt niets bewaard: dit
 * verandert enkel het formulier, en de editor houdt de vorige stand bij om
 * ongedaan te maken. Pure module (ook in de browser), getest in
 * tests/offerte-inspreken.test.ts.
 */
import { ALGEMEEN, PRIJS, ficheVan, type ExtraLijn, type OfferteInhoud, type Veld, type Verantwoordelijke, type Waarden } from './offerte-fiche'
import { pakketInOfferte, pakketUitFiche } from './offerte-pakket'
import { brandingInOfferte, brandingUitInhoud, heeftAds, heeftPreset, losItemInOfferte, presetInOfferte } from './offerte-presets'
import type { OfferteVoorstel } from './offerte-inspreken'
import { vulOndertekenaar, type MetContact } from './clients/snel'
import type { MailMerk } from './merk-mail'
import type { MediaInstellingen } from './werking/instellingen'
import type { PresetInstellingen } from './werking/presets'

export type InvulOpties = {
  overschrijven: boolean
  /** Het merk na het voorstel (zie kopInvullen): pakketten en presets zijn van NextGenMedia. */
  merk: MailMerk
  media: MediaInstellingen | null
  presets: PresetInstellingen | null
  /** De standaard "geldig tot" van een nieuwe offerte: telt als leeg. */
  standaardGeldigTot?: string | null
}

export type InvulUitkomst = {
  inhoud: OfferteInhoud
  /** Wat ingevuld werd, leesbaar ("Video en foto: Aantal video's"). */
  gevuld: string[]
  /** Wat al ingevuld was en bleef staan (met "Toch overschrijven" alsnog). */
  behouden: string[]
  notities: string[]
}

const leeg = (w: unknown) => w === undefined || w === null || (typeof w === 'string' && !w.trim()) || (Array.isArray(w) && !w.length)
const regels = (v: unknown): string[] => String(Array.isArray(v) ? v.join('\n') : v ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
const zelfde = (a: unknown, b: unknown) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '')
const euroKort = (n: number) => `€ ${n.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}`

/** Het label van een veld, ook voor een vervolgvraag ("community_detail") of een eigen keuze ("type_andere"). */
function labelVan(velden: Veld[], key: string): string {
  for (const v of velden) {
    if (v.key === key) return v.label
    if (v.bijJa?.key === key) return v.bijJa.label
    if (`${v.key}_andere` === key) return `${v.label} (andere)`
  }
  return key
}

/** Klant, merk en verantwoordelijke: die staan niet in de inhoud maar bovenaan de editor. */
export function kopInvullen(
  huidig: { klantId: string | null; merk: MailMerk; wie: Verantwoordelijke | null },
  v: Pick<OfferteVoorstel, 'klant' | 'merk' | 'verantwoordelijke'>,
  overschrijven: boolean,
): { klantId: string | null; merk: MailMerk; wie: Verantwoordelijke | null; gevuld: string[]; behouden: string[] } {
  const gevuld: string[] = [], behouden: string[] = []
  let { klantId, merk, wie } = huidig
  if (v.klant && v.klant.id !== klantId) {
    if (!klantId || overschrijven) { klantId = v.klant.id; gevuld.push(`Klant: ${v.klant.naam}`) } else behouden.push('Klant')
  }
  // Het merk staat standaard op NextGenMedia; een bewust gekozen NextGenSolutions blijft staan.
  if (v.merk && v.merk !== merk) {
    if (merk === 'nextgenmedia' || overschrijven) { merk = v.merk; gevuld.push(`Van: ${v.merk === 'nextgensolutions' ? 'NextGenSolutions' : 'NextGenMedia'}`) } else behouden.push('Van')
  }
  if (v.verantwoordelijke && v.verantwoordelijke !== wie) {
    if (!wie || overschrijven) { wie = v.verantwoordelijke; gevuld.push(`Verantwoordelijke: ${v.verantwoordelijke.charAt(0).toUpperCase()}${v.verantwoordelijke.slice(1)}`) } else behouden.push('Verantwoordelijke')
  }
  return { klantId, merk, wie, gevuld, behouden }
}

/** Het voorstel in de inhoud van de offerte zetten. De oorspronkelijke inhoud blijft onaangeroerd. */
export function vulOfferteIn(oud: OfferteInhoud, v: OfferteVoorstel, o: InvulOpties): InvulUitkomst {
  let i: OfferteInhoud = { ...oud, algemeen: { ...oud.algemeen }, diensten: [...oud.diensten], fiches: { ...oud.fiches }, prijs: { ...oud.prijs }, extra: [...oud.extra] }
  const gevuld: string[] = [], behouden: string[] = [], notities: string[] = []
  const media = o.merk === 'nextgenmedia' ? o.media : null
  const presets = o.merk === 'nextgenmedia' ? o.presets : null
  const enkelMedia = (wat: string) => notities.push(`${wat} hoort bij NextGenMedia en is niet ingevuld. Kies bovenaan NextGenMedia en probeer opnieuw.`)

  // 1. Pakket social media: vult de fiche en het maandbedrag.
  let pakketGezet = false
  if (v.pakket) {
    const p = o.media?.pakketten.find((x) => x.key === v.pakket!.key)
    if (!p) { /* niet in de instellingen: niets */ } else if (!media) enkelMedia(`Pakket ${p.naam}`)
    else {
      const nu = pakketUitFiche(oud.fiches.social_media, media.pakketten)
      if ((!nu.pakket && leeg(oud.prijs.maandelijks)) || o.overschrijven) {
        const sm = v.diensten.find((d) => d.key === 'social_media')?.velden
        const cm = v.pakket.community ?? (sm?.community === 'ja' ? true : sm?.community === 'nee' ? false : nu.community)
        i = pakketInOfferte(i, p.key, cm, media, { verlenging: v.pakket.verlenging })
        pakketGezet = true
        gevuld.push(`Pakket ${p.naam}${cm ? ` met ${media.community_management.naam}` : ''}`)
      } else behouden.push('Pakket social media')
    }
  }

  // 2. Presets (website, hosting, onderhoud, ads, strategie): dienst, fiche en prijslijn.
  for (const x of v.presets) {
    const p = o.presets?.items.find((y) => y.key === x.key)
    if (!p) continue
    if (!presets) { enkelMedia(p.naam); continue }
    const bedrag = x.bedrag
    if (heeftPreset(i, p.key)) {
      if (bedrag && o.overschrijven) { i = { ...i, extra: i.extra.map((e) => (e.preset === p.key ? { ...e, bedrag } : e)) }; gevuld.push(`${p.naam}: ${bedrag}`) }
      else if (bedrag) behouden.push(p.naam)
      continue
    }
    i = presetInOfferte(i, p, { maanden: Number(String(i.prijs.maanden ?? '')) || null })
    if (bedrag) i = { ...i, extra: i.extra.map((e) => (e.preset === p.key ? { ...e, bedrag } : e)) }
    gevuld.push(bedrag ? `${p.naam} (${euroKort(Number(bedrag.replace(',', '.')))})` : p.prijs === null ? `${p.naam} (prijs zelf invullen)` : p.naam)
  }

  // 3. Brandingpakket.
  if (v.branding) {
    const b = o.presets?.branding.pakketten.find((x) => x.key === v.branding)
    if (b && !presets) enkelMedia(`Branding ${b.naam}`)
    else if (b && presets) {
      const nu = brandingUitInhoud(i)
      if (nu?.key === b.key) { /* staat er al */ } else if (!nu || o.overschrijven) { i = brandingInOfferte(i, b.key, presets.branding); gevuld.push(`Branding ${b.naam}`) } else behouden.push('Brandingpakket')
    }
  }

  // 4. Losse foto of video: één lijn met het aantal uren of halve dagen.
  for (const x of v.losse) {
    const item = o.media?.losse_items.find((y) => y.key === x.key)
    if (!item) continue
    if (!media) { enkelMedia(item.naam); continue }
    const sleutel = `los_${item.key}`
    if (i.extra.some((e) => e.preset === sleutel)) {
      if (!o.overschrijven) { behouden.push(item.naam); continue }
      i = { ...i, extra: i.extra.filter((e) => e.preset !== sleutel) }
    }
    i = losItemInOfferte(i, item)
    if (x.aantal !== 1) {
      const aantal = String(x.aantal).replace('.', ',')
      const lijn: ExtraLijn = { omschrijving: `${item.naam} (${aantal} × ${euroKort(item.prijs)} per ${item.eenheid})`, bedrag: String(Math.round(item.prijs * x.aantal * 100) / 100).replace('.', ','), preset: sleutel }
      i = { ...i, extra: i.extra.map((e) => (e.preset === sleutel ? lijn : e)) }
    }
    gevuld.push(`${item.naam}${x.aantal !== 1 ? ` (${String(x.aantal).replace('.', ',')} ${item.eenheid})` : ''}`)
  }

  // 5. De velden van de diensten. Wat gezegd werd, gaat voor op wat een pakket invulde.
  for (const d of v.diensten) {
    const f = ficheVan(d.key)
    if (!f) continue
    if (!i.diensten.includes(d.key)) { i.diensten = [...i.diensten, d.key]; gevuld.push(f.titel) }
    const fiche: Waarden = { ...(i.fiches[d.key] ?? {}) }
    const voor = oud.fiches[d.key] ?? {}
    for (const [k, w] of Object.entries(d.velden)) {
      if (pakketGezet && d.key === 'social_media' && (k === 'pakket' || k === 'community' || k === 'community_detail')) continue
      const label = `${f.titel}: ${labelVan(f.velden, k)}`
      if (k === 'inbegrepen' || k === 'niet_inbegrepen') {
        const nu = regels(fiche[k])
        const erbij = regels(w).filter((r) => !nu.some((x) => x.toLowerCase() === r.toLowerCase()))
        if (erbij.length) { fiche[k] = [...nu, ...erbij].join('\n'); gevuld.push(label) }
        continue
      }
      if (zelfde(fiche[k], w)) continue
      if (leeg(voor[k]) || o.overschrijven) { fiche[k] = w; gevuld.push(label) } else behouden.push(label)
    }
    i = { ...i, fiches: { ...i.fiches, [d.key]: fiche } }
  }

  // 6. Het prijsblok. Btw 21% is de standaard en telt als leeg.
  const ads = heeftAds(i)
  for (const [k, w] of Object.entries(v.prijs)) {
    const veld = PRIJS.find((x) => x.key === k)
    if (!veld || zelfde(i.prijs[k], w)) continue
    if (ads && k === 'setup') { notities.push('Ads hebben geen opstartkost: de opstart is niet ingevuld.'); continue }
    if (ads && k === 'budget_via_ons') continue
    const label = `Prijs: ${veld.label}`
    const was = oud.prijs[k]
    if (leeg(was) || (k === 'btw' && was === '21') || o.overschrijven) { i.prijs = { ...i.prijs, [k]: w }; gevuld.push(label) } else behouden.push(label)
  }

  // 7. Eigen posten: nooit dubbel; een lege post die al klaarstond, wordt gebruikt.
  for (const e of v.extra) {
    if (i.extra.some((x) => x.omschrijving.trim().toLowerCase() === e.omschrijving.toLowerCase())) { behouden.push(`Post: ${e.omschrijving}`); continue }
    const lijn: ExtraLijn = { omschrijving: e.omschrijving, bedrag: e.bedrag, ...(e.per_maand ? { per_maand: true, ...(e.maanden ? { maanden: e.maanden } : {}) } : {}) }
    const vrij = i.extra.findIndex((x) => !x.omschrijving.trim() && !String(x.bedrag ?? '').trim() && !x.preset)
    i = { ...i, extra: vrij >= 0 ? i.extra.map((x, j) => (j === vrij ? lijn : x)) : [...i.extra, lijn] }
    gevuld.push(`Post: ${e.omschrijving}${e.bedrag ? ` (€ ${e.bedrag}${e.per_maand ? ' per maand' : ''})` : ' (bedrag zelf invullen)'}`)
  }

  // 8. Algemene gegevens. De standaard "geldig tot" telt als leeg.
  for (const [k, w] of Object.entries(v.algemeen)) {
    const veld = ALGEMEEN.find((x) => x.key === k)
    if (!veld || zelfde(i.algemeen[k], w)) continue
    const was = oud.algemeen[k]
    const standaard = k === 'geldig_tot' && !!o.standaardGeldigTot && was === o.standaardGeldigTot
    if (leeg(was) || standaard || o.overschrijven) { i.algemeen = { ...i.algemeen, [k]: w }; gevuld.push(veld.label) } else behouden.push(veld.label)
  }

  return { inhoud: i, gevuld: [...new Set(gevuld)], behouden: [...new Set(behouden)], notities: [...new Set(notities)] }
}

/** Contactgegevens van de gekozen klant invullen. Wat van de `vorige` klant kwam, schuift mee; wat iemand zelf typte, blijft. */
export function metKlantContact(i: OfferteInhoud, k: MetContact | null, vorige?: MetContact | null): OfferteInhoud {
  const volg = (naam: unknown) => vulOndertekenaar({ naam: (naam as string) || null, email: (i.algemeen.email as string) || null }, vorige, k)
  const { naam: contactpersoon, email } = volg(i.algemeen.contactpersoon)
  return { ...i, algemeen: { ...i.algemeen, contactpersoon, email, feedback_contact: volg(i.algemeen.feedback_contact).naam } }
}
