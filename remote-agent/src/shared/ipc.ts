/**
 * Kanalen en types tussen het hoofdproces (main), het verborgen agentvenster
 * (renderer) en de kleine vensters (koppelen, rechten). Enkel types en namen.
 */
import type { EindeReden, Rechten, Scherm } from '../../../lib/remote/protocol'

export type Platform = 'mac' | 'windows'

/** main ↔ verborgen agentvenster */
export const IPC = {
  /** invoke → InitData | null */
  init: 'agent:init',
  /** invoke(sessieId) → IceServer[] (via het portaal, nooit vanuit de renderer) */
  turn: 'agent:turn',
  /** invoke(schermId | null) → SchermKeuze */
  kiesScherm: 'agent:kies-scherm',
  /** invoke() → bron-id van het gekozen scherm (reserveweg voor de opname) */
  bron: 'agent:bron',
  /** send(accessToken | null) */
  token: 'agent:token',
  /** send(SessieStatus) */
  sessie: 'agent:sessie',
  /** send(boolean): het kanaal is verbonden en presence staat */
  online: 'agent:online',
  /** send(): het apparaat is ingetrokken, wis alles */
  ingetrokken: 'agent:ingetrokken',
  /** send(niveau, tekst) */
  log: 'agent:log',
  /** send(ruw bericht van een datakanaal) */
  input: 'agent:input',
  /** send(): schermopname lukte niet */
  schermMislukt: 'agent:scherm-mislukt',
  /** send(): schermopname lukte */
  schermGelukt: 'agent:scherm-gelukt',
  /** send(naam): de naam uit de heartbeat */
  naam: 'agent:naam',
  /** send(): klaar met afsluiten (na opdracht 'afsluiten') */
  afgesloten: 'agent:afgesloten',
  // main → renderer
  stand: 'agent:stand',
  opdracht: 'agent:opdracht',
  cursor: 'agent:cursor',
} as const

/** main ↔ koppel- en rechtenvenster */
export const UI = {
  info: 'ui:info',
  koppel: 'ui:koppel',
  openKoppelpagina: 'ui:open-koppelpagina',
  code: 'ui:code',
  rechten: 'ui:rechten',
  openInstelling: 'ui:open-instelling',
  herstarten: 'ui:herstarten',
  sluiten: 'ui:sluiten',
} as const

export type AgentStand = {
  remote_aan: boolean
  vergrendeld: boolean
  rechten: Rechten
  update_nodig: boolean
  schermen: Scherm[]
  /** Hoeveel ms de klok van het portaal voorloopt op deze laptop (om aanvragen juist te dateren). */
  klok_ms: number
}

export type InitData = {
  apparaat_id: string
  email: string
  wachtwoord: string
  supabase_url: string
  supabase_key: string
  versie: string
  platform: Platform
  os_versie: string
  stand: AgentStand
}

export type SessieFase = 'geen' | 'verbinden' | 'verbonden'

export type SessieStatus = {
  fase: SessieFase
  sessie_id: string | null
  gebruiker_naam: string | null
}

export type Opdracht =
  | { soort: 'stop'; reden: EindeReden }
  | { soort: 'slaap' }
  | { soort: 'wakker' }
  | { soort: 'herverbind' }
  | { soort: 'afsluiten'; reden: EindeReden }
  | { soort: 'scherm-weg' }

export type SchermKeuze = {
  lijst: Scherm[]
  actief: string
  platform: Platform
}

export type IceServer = { urls: string | string[]; username?: string; credential?: string }

export type CursorPunt = { x: number; y: number; z: boolean }

export type UiInfo = {
  naam: string
  code: string | null
  platform: Platform
  versie: string
}

export type KoppelResultaat = { ok: true; eigenaar: string } | { ok: false; fout: string }

export type InstellingSoort = 'scherm' | 'toegankelijkheid'

/** Wat het verborgen agentvenster via de preload kan. */
export type AgentApi = {
  init(): Promise<InitData | null>
  turn(sessieId: string): Promise<IceServer[]>
  kiesScherm(id: string | null): Promise<SchermKeuze>
  bron(): Promise<string | null>
  token(token: string | null): void
  sessie(status: SessieStatus): void
  online(online: boolean): void
  ingetrokken(): void
  log(niveau: 'info' | 'warn' | 'error', tekst: string): void
  input(ruw: string): void
  schermMislukt(): void
  schermGelukt(): void
  naam(naam: string): void
  afgesloten(): void
  opStand(cb: (stand: AgentStand) => void): void
  opOpdracht(cb: (opdracht: Opdracht) => void): void
  opCursor(cb: (punt: CursorPunt) => void): void
}

/** Wat het koppel- en rechtenvenster via de preload kunnen. */
export type UiApi = {
  info(): Promise<UiInfo>
  koppel(code: string, naam: string): Promise<KoppelResultaat>
  openKoppelpagina(): void
  opCode(cb: (code: string) => void): void
  rechten(): Promise<Rechten>
  openInstelling(soort: InstellingSoort): void
  herstarten(): void
  sluiten(): void
}
