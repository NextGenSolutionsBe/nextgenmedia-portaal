/**
 * Remote control: het gedeelde protocol tussen de gsm (portaal) en de laptop
 * (desktop-agent in remote-agent/). Eén bron: de agent bundelt dit bestand mee.
 * Hier staan enkel types, namen en kleine pure functies, geen imports.
 *
 * Verloop:
 * 1. De agent zit op het privékanaal `remote:apparaat:<id>` (presence + broadcast).
 * 2. De gsm start een sessie via POST /api/admin/remote/sessies en stuurt dan
 *    `sessie-aanvraag` op het kanaal.
 * 3. De agent kijkt de sessie na in de databank en maakt de offer. Offer, answer
 *    en ICE-kandidaten gaan als broadcast over hetzelfde kanaal.
 * 4. Beeld en bediening lopen daarna rechtstreeks via WebRTC (of via TURN).
 *    Muis en toetsenbord gaan NOOIT via Supabase, enkel over de datakanalen.
 */

// ── Kanaal ───────────────────────────────────────────────────────────────────

export const KANAAL_PREFIX = 'remote:apparaat:'

export function kanaalVoor(apparaatId: string): string {
  return KANAAL_PREFIX + apparaatId
}

/** Het apparaat-id uit een kanaalnaam, of null. */
export function apparaatUitKanaal(topic: string): string | null {
  if (!topic.startsWith(KANAAL_PREFIX)) return null
  const id = topic.slice(KANAAL_PREFIX.length)
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

// ── Signaling (broadcast op het kanaal) ──────────────────────────────────────

export const SIGNAAL = {
  /** gsm → agent: start de verbinding voor deze sessie. */
  aanvraag: 'sessie-aanvraag',
  /** agent → gsm: WebRTC-offer (de agent heeft het beeld, dus hij biedt aan). */
  offer: 'offer',
  /** gsm → agent */
  answer: 'answer',
  /** beide richtingen, trickle ICE. */
  ice: 'ice',
  /** beide richtingen: de sessie stopt. */
  stop: 'sessie-stop',
  /** agent → gsm: de agent weigert (met reden in gewone taal). */
  geweigerd: 'sessie-geweigerd',
  /** gsm → agent: maak een nieuwe offer (opnieuw onderhandelen, hoogstens 3 keer). */
  opnieuw: 'opnieuw-verbinden',
  /** server → agent: de laptop is ontkoppeld, wis je gegevens. */
  ingetrokken: 'ingetrokken',
} as const

export type Van = 'gsm' | 'agent' | 'server'

export type AanvraagBericht = { sessie_id: string; van: 'gsm'; scherm?: string | null; kwaliteit?: Kwaliteit }
export type OfferBericht = { sessie_id: string; van: 'agent'; sdp: string; herstart?: boolean }
export type AnswerBericht = { sessie_id: string; van: 'gsm'; sdp: string }
export type IceBericht = { sessie_id: string; van: 'gsm' | 'agent'; kandidaat: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } | null }
export type StopBericht = { sessie_id: string; van: Van; reden: EindeReden }
export type GeweigerdBericht = { sessie_id: string; van: 'agent'; reden: WeigerReden }
export type OpnieuwBericht = { sessie_id: string; van: 'gsm' }
export type IngetrokkenBericht = { apparaat_id: string; van: 'server' }

/** Waarom de agent een sessie weigert. De gsm toont `WEIGER_TEKST`. */
export type WeigerReden =
  | 'remote_uit'
  | 'vergrendeld'
  | 'rechten_nodig'
  | 'update_nodig'
  | 'sessie_ongeldig'
  | 'al_bezig'
  | 'scherm_mislukt'

export const WEIGER_TEKST: Record<WeigerReden, string> = {
  remote_uit: 'Remote control staat uit op de laptop.',
  vergrendeld: 'De laptop is vergrendeld. Ontgrendel hem eerst.',
  rechten_nodig: 'Op de laptop ontbreken rechten voor schermopname of toegankelijkheid.',
  update_nodig: 'De app op de laptop is te oud. Update de agent eerst.',
  sessie_ongeldig: 'De sessie is verlopen. Probeer opnieuw.',
  al_bezig: 'Er loopt al een andere sessie op deze laptop.',
  scherm_mislukt: 'Het scherm van de laptop kon niet gedeeld worden.',
}

/** Waarom een sessie stopte (bewaard in remote_sessies.einde_reden). */
export type EindeReden =
  | 'gestopt_gsm'
  | 'gestopt_laptop'
  | 'gestopt_eigenaar'
  | 'overgenomen'
  | 'geen_invoer'
  | 'max_duur'
  | 'achtergrond'
  | 'verbinding_weg'
  | 'ontkoppeld'
  | 'remote_uit'
  | 'vergrendeld'
  | 'offline'
  | 'niet_verbonden'

export const EINDE_TEKST: Record<EindeReden, string> = {
  gestopt_gsm: 'Gestopt op de gsm',
  gestopt_laptop: 'Gestopt op de laptop',
  gestopt_eigenaar: 'Gestopt door de eigenaar',
  overgenomen: 'Overgenomen door de eigenaar',
  geen_invoer: '15 minuten niets gedaan',
  max_duur: 'Maximale duur van 4 uur bereikt',
  achtergrond: 'De gsm stond te lang op de achtergrond',
  verbinding_weg: 'Geen verbinding meer',
  ontkoppeld: 'De laptop is ontkoppeld',
  remote_uit: 'Remote control uitgezet op de laptop',
  vergrendeld: 'De laptop werd vergrendeld',
  offline: 'De laptop ging offline',
  niet_verbonden: 'Er kwam geen verbinding tot stand',
}

// ── Presence (enkel de agent trackt) ─────────────────────────────────────────

export type Rechten = {
  /** Schermopname (Mac). Op Windows altijd 'nvt'. */
  scherm: 'ok' | 'nodig' | 'nvt'
  /** Toegankelijkheid om muis en toetsenbord te bedienen (Mac). */
  toegankelijkheid: 'ok' | 'nodig' | 'nvt'
}

export type Scherm = {
  /** display.id van Electron, als tekst. */
  id: string
  naam: string
  /** Afmetingen in punten (Electron DIP). */
  breedte: number
  hoogte: number
  /** scaleFactor (2 = Retina, 1,25 / 1,5 op Windows). */
  schaal: number
  hoofd: boolean
}

export type AgentPresence = {
  rol: 'agent'
  remote_aan: boolean
  vergrendeld: boolean
  rechten: Rechten
  sessie_id: string | null
  versie: string
  platform: 'mac' | 'windows'
  schermen: Scherm[]
  /** De agent is ouder dan de minimumversie en weigert sessies. */
  update_nodig: boolean
}

// ── Datakanalen ──────────────────────────────────────────────────────────────

export const DATAKANAAL = {
  /** unordered, maxRetransmits 0: enkel muisbewegingen, de laatste positie telt. */
  snel: 'input-snel',
  /** ordered en betrouwbaar: klikken, knoppen, scrollen, toetsen, tekst. */
  input: 'input',
  /** ordered en betrouwbaar: scherm, kwaliteit, cursor, ping/pong, statistieken. */
  controle: 'controle',
} as const

export type MuisKnop = 'l' | 'r' | 'm'
export type Mod = 'ctrl' | 'alt' | 'shift' | 'meta'
export type Kwaliteit = 'auto' | 'scherp' | 'vloeiend'

/**
 * Berichten op `input-snel` en `input` (compacte JSON, `e` = soort).
 * Coördinaten zijn genormaliseerd: 0 tot 1 binnen het gedeelde scherm.
 * Toetsnamen volgen KeyboardEvent.key: 'ArrowLeft', 'Escape', 'Tab', 'Enter',
 * 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'F1'…'F12',
 * 'Shift', 'Control', 'Alt', 'Meta', ' ', of één teken ('c', 'v', 'a').
 */
export type InputBericht =
  | { e: 'mv'; x: number; y: number }
  | { e: 'md'; b: MuisKnop }
  | { e: 'mu'; b: MuisKnop }
  | { e: 'clk'; b: MuisKnop; n: 1 | 2 | 3 }
  | { e: 'scr'; dx: number; dy: number }
  | { e: 'kd'; k: string }
  | { e: 'ku'; k: string }
  | { e: 'kc'; k: string; mods: Mod[] }
  | { e: 'txt'; v: string }
  /** Laat alle toetsen en muisknoppen los (ook bij elk einde van de sessie). */
  | { e: 'los' }

/** Berichten op `controle`. */
export type ControleBericht =
  /** agent → gsm: echte cursorpositie (30 keer per seconde). Sinds agent 0.1.1 over `input-snel`, daarvoor over `controle`; de gsm leest beide. */
  | { e: 'cur'; x: number; y: number; z: boolean }
  /** gsm → agent: deel een ander scherm. */
  | { e: 'scherm'; id: string }
  /** agent → gsm: welke schermen er zijn en welk gedeeld wordt. */
  | { e: 'schermen'; lijst: Scherm[]; actief: string; platform: 'mac' | 'windows' }
  /** gsm → agent */
  | { e: 'kwal'; modus: Kwaliteit }
  | { e: 'ping'; t: number }
  | { e: 'pong'; t: number }
  /** gsm → agent: de app ging naar de achtergrond (na 60 s stopt de agent) of komt terug. */
  | { e: 'achtergrond' }
  | { e: 'voorgrond' }
  /** agent → gsm: statistieken van de verzender (elke 2 s). */
  | { e: 'stats'; fps: number; kbps: number; rtt: number | null; type: 'direct' | 'relay' | null }

/** Leest één bericht veilig; null bij iets onverwachts. */
export function leesBericht<T extends { e: string }>(data: unknown): T | null {
  try {
    const v = typeof data === 'string' ? JSON.parse(data) : data
    if (!v || typeof v !== 'object' || typeof (v as { e?: unknown }).e !== 'string') return null
    return v as T
  } catch {
    return null
  }
}

/** Houdt een getal tussen 0 en 1 (coördinaten). */
export function tussen01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return v < 0 ? 0 : v > 1 ? 1 : v
}

// ── Tijden (agent en server houden dezelfde aan) ─────────────────────────────

export const TIJD = {
  /** De agent stuurt elke 20 s een heartbeat. */
  heartbeatMs: 20_000,
  /** Zonder presence en zonder heartbeat in 45 s: offline. */
  offlineNaMs: 45_000,
  /** Een sessie-aanvraag is 60 s geldig. */
  aanvraagGeldigMs: 60_000,
  /** 15 minuten geen invoer van de gsm: stop. */
  geenInvoerMs: 15 * 60_000,
  /** Hoogstens 4 uur. */
  maxDuurMs: 4 * 60 * 60_000,
  /** De gsm 60 s op de achtergrond: stop. */
  achtergrondMs: 60_000,
  /** Na 2 s 'disconnected': ICE-restart. */
  iceHerstartNaMs: 2_000,
  /** 10 s ICE-restart proberen, daarna opnieuw onderhandelen (hoogstens 3 keer). */
  herstelMs: 10_000,
  herstelPogingen: 3,
} as const
