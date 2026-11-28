/**
 * Een pakket social media in de offerte (nieuwe werking fase 7). Eén klik vult
 * de fiche Social media beheer en het prijsblok; alles komt uit Instellingen →
 * Werking → Media, niets staat vast in de code. Enkel een voorstel in het
 * formulier: wie de offerte opmaakt, kan alles nog aanpassen.
 * Pure regels, getest in tests/kwartaalcyclus.test.ts.
 */
import type { OfferteInhoud } from './offerte-fiche'
import type { MediaInstellingen, MediaPakket, LosItem } from './werking/instellingen'

type Media = Pick<MediaInstellingen, 'pakketten' | 'community_management' | 'looptijd_eerste_maanden' | 'rondes' | 'inbegrepen'>

export function pakketInOfferte(i: OfferteInhoud, pakketKey: string, community: boolean, m: Media): OfferteInhoud {
  const p = m.pakketten.find((x) => x.key === pakketKey)
  if (!p) return i
  const oud = i.fiches.social_media ?? {}
  const fiche = {
    ...oud,
    pakket: p.naam,
    looptijd: String(m.looptijd_eerste_maanden),
    posts: String(p.posts),
    reels: String(p.reels),
    stories: String(p.stories),
    draaidagen: 'Eén shoot per kwartaal',
    planning: 'ja',
    strategie: 'ja',
    strategie_freq: 'elk kwartaal',
    feedbackrondes: String(m.rondes),
    community: community ? 'ja' : 'nee',
  } as Record<string, string | string[]>
  if (community) fiche.community_detail = m.community_management.uitleg
  else delete fiche.community_detail
  const maand = p.prijs + (community ? m.community_management.prijs : 0)
  return {
    ...i,
    diensten: i.diensten.includes('social_media') ? i.diensten : ['social_media', ...i.diensten],
    fiches: { ...i.fiches, social_media: fiche },
    prijs: { ...i.prijs, maandelijks: String(maand), maanden: String(m.looptijd_eerste_maanden) },
  }
}

/** Welk pakket staat er in de fiche (voor de klant na akkoord)? Op naam, zoals het in de fiche staat. */
export function pakketUitFiche(fiche: Record<string, unknown> | undefined, pakketten: MediaPakket[]): { pakket: MediaPakket | null; community: boolean } {
  const naam = String(fiche?.pakket ?? '').replace(/^pakket\s+/i, '').trim().toLowerCase()
  const pakket = pakketten.find((p) => p.naam.toLowerCase() === naam || p.key === naam) ?? null
  return { pakket, community: fiche?.community === 'ja' }
}

/** Een los item (foto of video per uur of halve dag) als offertepost: één eenheid, aan te passen. */
export function losItemLijn(x: LosItem): { omschrijving: string; bedrag: string } {
  return { omschrijving: `${x.naam} (1 ${x.eenheid} × € ${x.prijs.toLocaleString('nl-BE')})`, bedrag: String(x.prijs) }
}
