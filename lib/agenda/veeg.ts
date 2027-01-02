/**
 * Vegen door de agenda (27 nov 2026): met twee vingers op de touchpad van een laptop
 * en met de vinger op de gsm. Pure regels, getest in tests/agenda-veeg.test.ts.
 *
 * Touchpad: de browser geeft een reeks wheel-events met deltaX. We tellen ze op; vanaf
 * WIEL_DREMPEL px gaat de agenda één periode verder en ligt de beweging vast tot de
 * vingers loslaten (de naloop van de touchpad telt niet als tweede veeg). Een nieuwe
 * veeg = even stil (WIEL_STIL ms) of een duidelijke nieuwe ruk na de naloop.
 */

export type WielStand = { som: number; vast: boolean; laatste: number; vorigAbs: number }

export const WIEL_DREMPEL = 80
export const WIEL_STIL = 220
/** Hoe ver de kalender meeschuift tijdens het vegen (in px), voor het verspringt. */
export const MEE_MAX = 70

export type WielUit = {
  s: WielStand | null
  /** 1 = volgende periode, -1 = vorige, 0 = niets. */
  stap: 0 | 1 | -1
  /** Het event is van ons: geen gewoon scrollen en geen "vorige pagina" van de browser. */
  vang: boolean
  /** Hoeveel de kalender nu meeschuift (px; negatief = naar links). */
  mee: number
}

/**
 * `breedte`: met een carrousel (de vorige en volgende periode staan ernaast) schuift de kalender
 * 1-op-1 mee met de vingers en verspringt pas vanaf een kwart van de breedte.
 */
export function wiel(s: WielStand | null, dx: number, dy: number, nu: number, breedte?: number): WielUit {
  const drempel = breedte ? Math.max(WIEL_DREMPEL, breedte * 0.25) : WIEL_DREMPEL
  const mee = (som: number) => (breedte ? Math.max(-breedte, Math.min(breedte, -som)) : meeVan(som))
  const abs = Math.abs(dx)
  const bezig = !!s && nu - s.laatste <= WIEL_STIL
  // Vooral verticaal: gewoon scrollen. Ook tijdens een veeg laten we verticale naloop door.
  if (abs <= Math.abs(dy) || abs < 0.5) {
    if (!bezig) return { s: null, stap: 0, vang: false, mee: 0 }
    return { s, stap: 0, vang: false, mee: s!.vast ? 0 : mee(s!.som) }
  }
  // Nieuwe veeg: na een stilte, of een nieuwe ruk terwijl de naloop van de vorige uitsterft.
  const nieuw = !bezig || (s!.vast && s!.vorigAbs < 12 && abs > s!.vorigAbs * 1.6 + 3)
  let st: WielStand = nieuw ? { som: 0, vast: false, laatste: nu, vorigAbs: abs } : { ...s!, laatste: nu, vorigAbs: abs }
  if (st.vast) return { s: st, stap: 0, vang: true, mee: 0 }
  const som = st.som + dx
  if (Math.abs(som) >= drempel) {
    st = { ...st, som: 0, vast: true }
    return { s: st, stap: som > 0 ? 1 : -1, vang: true, mee: 0 }
  }
  st = { ...st, som }
  return { s: st, stap: 0, vang: true, mee: mee(som) }
}

/** Met weerstand meeschuiven: de kalender volgt, maar minder ver dan de vingers. */
export function meeVan(som: number): number {
  const v = -som * 0.6
  return Math.max(-MEE_MAX, Math.min(MEE_MAX, v))
}

/** De vingers terug los zonder genoeg te vegen: hoe ver het nog meeschuift (om terug te veren). */
export const VINGER_RICHTING = 10

/**
 * Gsm: wat de vinger tot nu toe deed. Pas na VINGER_RICHTING px weten we of het opzij
 * (wij) of op en neer (gewoon scrollen) is.
 */
export function vingerRichting(dx: number, dy: number): 'opzij' | 'scroll' | null {
  if (Math.abs(dx) < VINGER_RICHTING && Math.abs(dy) < VINGER_RICHTING) return null
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? 'opzij' : 'scroll'
}

/** Gsm: na het loslaten een stap (ver genoeg of snel genoeg) of terugveren. */
export function vingerStap(dx: number, ms: number, breedte?: number): 0 | 1 | -1 {
  const snel = Math.abs(dx) / Math.max(1, ms)
  const ver = breedte ? Math.max(70, breedte * 0.25) : 70
  if (Math.abs(dx) >= ver || (Math.abs(dx) >= 30 && snel >= 0.35)) return dx < 0 ? 1 : -1
  return 0
}

/** Gsm: de kalender volgt de vinger, met wat weerstand; met een carrousel 1-op-1. */
export const vingerMee = (dx: number, breedte?: number) => (breedte ? Math.max(-breedte, Math.min(breedte, dx)) : Math.max(-140, Math.min(140, dx * 0.7)))

// ── Iets plannen op een leeg moment, zonder dat vegen dat doet (27 nov 2026) ──

/** Zo lang na een veeg telt loslaten niet als "hier iets plannen". */
export const VEEG_RUST_MS = 500
/** Vinger of pen: enkel een korte tik op een leeg moment plant iets. */
export const TIK_SPELING = 8
export const TIK_MS = 600
export const isTik = (dx: number, dy: number, ms: number) => Math.abs(dx) <= TIK_SPELING && Math.abs(dy) <= TIK_SPELING && ms <= TIK_MS

/** Muis: een sleep die vooral opzij gaat is geen nieuwe afspraak (een afspraak trek je op en neer). */
export const isZijwaarts = (dx: number, dy: number) => Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 1.5

// ── Lang indrukken met de vinger (2 dec 2026) ──────────────────────────────
// Een blok of een taak zonder uur even inhouden = optillen en verslepen; een leeg moment
// even inhouden = een stuk tijd selecteren (naar beneden trekken = langer) om iets te plannen.
// Beweegt de vinger eerder, dan is het scrollen, vegen of knijpen: dan gebeurt er niets.

/** Een blok of een taak zonder uur: zo lang inhouden voor je ze verplaatst. */
export const HOUD_MS = 450
/** Een leeg moment: zo lang inhouden voor je een stuk tijd selecteert. */
export const HOUD_LEEG_MS = 500
/** Meer bewegen dan dit (px) voor het inhouden klaar is = scrollen of vegen, geen inhouden. */
export const HOUD_SPELING = 8
export const teVerVoorHouden = (dx: number, dy: number) => Math.abs(dx) + Math.abs(dy) > HOUD_SPELING

const STAP = 15

/** Een selectie trekken (vinger of muis): het einde volgt per kwartier, minstens één kwartier na het begin. */
export const selectieEinde = (van: number, min: number, stap = STAP) => Math.max(van + stap, Math.min(1440, Math.ceil(min / stap) * stap))

/** Losgelaten zonder te trekken (een klik of enkel ingehouden): een uur, zoals altijd. */
export const geselecteerdTot = (van: number, tot: number, stap = STAP) => (tot - van <= stap ? Math.min(1440, van + 60) : tot)

/** Een taak zonder uur op het rooster gelegd: ze begint waar je loslaat (per kwartier) en duurt `duur` minuten. */
export const beginOpRooster = (min: number, duur = 60, stap = STAP) => Math.max(0, Math.min(1440 - duur, Math.round(min / stap) * stap))

/** Zo dicht bij de boven- of onderrand van het rooster scrolt het mee tijdens het verslepen (px). */
export const RAND_PX = 44
/** Hoogstens zoveel px per beeld. */
export const RAND_MAX = 12

/**
 * Verslepen met de vinger tot aan de rand van het rooster: zoveel px per beeld scrollen
 * (negatief = omhoog, 0 = niet). Boven het rooster (de rij Hele dag) scrolt niets.
 */
export function randScroll(y: number, boven: number, onder: number): number {
  if (onder - boven < RAND_PX * 3 || y < boven) return 0
  if (y < boven + RAND_PX) return -Math.ceil(((boven + RAND_PX - y) / RAND_PX) * RAND_MAX)
  if (y > onder - RAND_PX) return Math.ceil(Math.min(1, (y - (onder - RAND_PX)) / RAND_PX) * RAND_MAX)
  return 0
}
