// Gedeelde types voor het medewerkersbeheer (API ↔ scherm). Puur.
import type { Rol } from './model'

export type Medewerker = {
  /** staff_members.id, of 'admin:<auth_user_id>' voor een hoofdbeheerder. */
  id: string
  authUserId: string | null
  isAdmin: boolean
  email: string | null
  naam: string | null
  voornaam: string | null
  achternaam: string | null
  functie: string | null
  rol: Rol
  /** Toegestane modules (werknemers); null = alles (hoofdbeheerder). */
  permissions: string[] | null
  actief: boolean
  gearchiveerd: boolean
  laatsteLogin: string | null
  aangemaakt: string | null
  uitnodigingOp: string | null
  /** 2FA: app gekoppeld, nog geen app (koppelt bij volgende login), of door een admin uitgezet. */
  tweeFactor: 'app' | 'nog_niet' | 'uit'
  /** Fase 4: rolsjabloon, toegang per bedrijf (leeg = alle), start, einde, vertrek. */
  rolSjabloon?: string | null
  bedrijven?: string[]
  startDatum?: string | null
  eindDatum?: string | null
  offboardingOp?: string | null
}

export const ADMIN_ID_PREFIX = 'admin:'
export const isAdminId = (id: string) => id.startsWith(ADMIN_ID_PREFIX)
export const adminUid = (id: string) => id.slice(ADMIN_ID_PREFIX.length)

export function volledigeNaam(m: { voornaam?: string | null; achternaam?: string | null; naam?: string | null; email?: string | null }): string {
  const v = `${m.voornaam ?? ''} ${m.achternaam ?? ''}`.trim()
  return v || m.naam || m.email || 'Onbekend'
}

export function splitsNaam(naam: string | null | undefined): { voornaam: string; achternaam: string } {
  const delen = (naam ?? '').trim().split(/\s+/).filter(Boolean)
  return { voornaam: delen[0] ?? '', achternaam: delen.slice(1).join(' ') }
}

/** Een ban die praktisch permanent is (100 jaar), zodat een gedeactiveerd account niet kan inloggen. */
export const BAN_DUUR = '876000h'

/**
 * Een medewerker verdwijnt definitief maar zijn login dient ook als klant of freelancer: moet de login
 * weer open? Enkel als de medewerker eerst inactief of gearchiveerd was (dan is de login geblokkeerd),
 * en nooit voor een hoofdbeheerder: die kan bewust gedeactiveerd zijn.
 */
export function loginWeerOpen(staff: { active?: boolean | null; verwijderd_at?: string | null }, ookVoor: string[]): boolean {
  return (staff.active === false || !!staff.verwijderd_at) && ookVoor.length > 0 && !ookVoor.includes('hoofdbeheerder')
}
