/**
 * Remote control: regels zonder databank (status van een laptop, koppelcodes,
 * versies). Getest in tests/remote.test.ts.
 */
import { EINDE_TEKST, TIJD, type AgentPresence, type EindeReden, type Rechten, type Scherm } from './protocol'

// ── Wat de API aan het scherm geeft ──────────────────────────────────────────

/** Eén laptop zoals GET /api/admin/remote hem teruggeeft. */
export type ApparaatKaart = {
  id: string
  naam: string
  platform: Platform
  os_versie: string | null
  agent_versie: string | null
  laatst_gezien: string | null
  gekoppeld_op: string
  remote_aan: boolean
  vergrendeld: boolean
  rechten: Partial<Rechten> | null
  schermen: Scherm[]
  eigenaar: { id: string; naam: string }
  /** Ik ben de eigenaar. */
  eigen: boolean
  /** Ik mag overnemen (eigenaar of toegang gekregen) en dus op het kanaal. */
  mag_overnemen: boolean
  /** Hernoemen, toegang delen, ontkoppelen: enkel de eigenaar. */
  mag_beheren: boolean
  sessie: {
    id: string
    gebruiker_id: string
    gebruiker_naam: string | null
    status: 'aangevraagd' | 'verbonden'
    gestart_op: string
    verbonden_op: string | null
  } | null
  /** Wie toegang kreeg (enkel voor de eigenaar ingevuld). */
  toegang: { gebruiker_id: string; naam: string }[]
  /** Status volgens de databank (heartbeat); het scherm stuurt bij met presence. */
  status: LaptopStatus
}

export type RemoteOverzicht = {
  ik: { id: string; naam: string; admin: boolean }
  versie: { nieuwste: string | null; minimum: string | null }
  apparaten: ApparaatKaart[]
  /** Teamleden aan wie de eigenaar toegang kan geven. */
  team: { id: string; naam: string }[]
}

/** Antwoord van POST /api/admin/remote/sessies. */
export type SessieStart = {
  sessie_id: string
  kanaal: string
  ice_servers: { urls: string | string[]; username?: string; credential?: string }[]
  /** Er is een TURN-relay (Cloudflare) beschikbaar. */
  relay: boolean
  platform: Platform
  /** Sleutel voor het zegel op de signaling (zegel.ts). null = de agent kent het nog niet. */
  sleutel: string | null
}

/**
 * De agent kijkt een lopende sessie af en toe na in de databank, voor als het stopbericht
 * op het kanaal verloren ging. 'verder' = niets doen, 'meld' = nog eens zeggen dat ze
 * verbonden is, anders de reden om te stoppen. 'offline' stopt niet: dan miste enkel de
 * databank ons even, terwijl gsm en laptop rechtstreeks verbonden zijn.
 */
export function naSessieControle(rij: { status: string; einde_reden: string | null } | null): 'verder' | 'meld' | EindeReden {
  if (!rij || rij.status === 'verbonden') return 'verder'
  if (rij.status === 'aangevraagd') return 'meld'
  if (rij.einde_reden === 'offline') return 'verder'
  return rij.einde_reden && rij.einde_reden in EINDE_TEKST ? (rij.einde_reden as EindeReden) : 'gestopt_eigenaar'
}

/** Foutcodes van POST /api/admin/remote/sessies. */
export type SessieFout = 'offline' | 'remote_uit' | 'vergrendeld' | 'rechten_nodig' | 'update_nodig' | 'geen_toegang' | 'bezet' | 'tweede_stap' | 'onbekend'

// ── Status van een laptop ────────────────────────────────────────────────────

export type LaptopStatus =
  | 'klaar'
  | 'in_sessie'
  | 'gepauzeerd'
  | 'vergrendeld'
  | 'rechten_nodig'
  | 'offline'
  | 'update_nodig'

export const STATUS_INFO: Record<LaptopStatus, { label: string; kleur: 'groen' | 'blauw' | 'oranje' | 'grijs'; uitleg: string }> = {
  klaar: { label: 'Klaar', kleur: 'groen', uitleg: 'Online en klaar om over te nemen' },
  in_sessie: { label: 'In sessie', kleur: 'blauw', uitleg: 'Er loopt een sessie' },
  gepauzeerd: { label: 'Gepauzeerd', kleur: 'oranje', uitleg: 'Remote control staat uit op de laptop' },
  vergrendeld: { label: 'Vergrendeld', kleur: 'oranje', uitleg: 'Ontgrendel de laptop eerst' },
  rechten_nodig: { label: 'Rechten nodig', kleur: 'oranje', uitleg: 'Rechten nodig op de laptop' },
  offline: { label: 'Offline', kleur: 'grijs', uitleg: 'Uit of slaapt' },
  update_nodig: { label: 'Update nodig', kleur: 'oranje', uitleg: 'Update de agent' },
}

/** Wat de databank van een laptop weet (laatste heartbeat). */
export type ApparaatStand = {
  laatst_gezien: string | null
  remote_aan: boolean
  vergrendeld: boolean
  rechten: Partial<Rechten> | null
  agent_versie: string | null
}

export function rechtenOk(r: Partial<Rechten> | null | undefined): boolean {
  if (!r) return true
  return r.scherm !== 'nodig' && r.toegankelijkheid !== 'nodig'
}

/**
 * De status zoals de app ze toont. Presence (live) gaat voor de heartbeat;
 * zonder presence telt een heartbeat van minder dan 45 s als online.
 */
export function laptopStatus(
  stand: ApparaatStand,
  opts: { presence?: AgentPresence | null; actieveSessie?: boolean; minimumVersie?: string | null; nu?: number },
): LaptopStatus {
  const nu = opts.nu ?? Date.now()
  const p = opts.presence ?? null
  const gezien = stand.laatst_gezien ? Date.parse(stand.laatst_gezien) : NaN
  const online = !!p || (Number.isFinite(gezien) && nu - gezien < TIJD.offlineNaMs)
  if (!online) return 'offline'
  const versie = p?.versie ?? stand.agent_versie
  if (p?.update_nodig || (opts.minimumVersie && versie && vergelijkVersie(versie, opts.minimumVersie) < 0)) return 'update_nodig'
  if (p ? !!p.sessie_id : opts.actieveSessie) return 'in_sessie'
  const remoteAan = p ? p.remote_aan : stand.remote_aan
  if (!remoteAan) return 'gepauzeerd'
  const vergrendeld = p ? p.vergrendeld : stand.vergrendeld
  if (vergrendeld) return 'vergrendeld'
  if (!rechtenOk(p ? p.rechten : stand.rechten)) return 'rechten_nodig'
  return 'klaar'
}

/** "zonet", "3 min geleden", "gisteren 14:05", "12 dec 09:30". */
export function laatstGezienTekst(iso: string | null, nu = Date.now()): string {
  if (!iso) return 'nog nooit'
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return 'onbekend'
  const s = Math.max(0, Math.round((nu - t) / 1000))
  if (s < 60) return 'zonet'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min geleden`
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('nl-BE', { timeZone: 'Europe/Brussels', ...opts }).format(d)
  const dag = (d: Date) => fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const d = new Date(t)
  const uur = fmt(d, { hour: '2-digit', minute: '2-digit' })
  if (dag(d) === dag(new Date(nu))) return `vandaag ${uur}`
  if (dag(d) === dag(new Date(nu - 86_400_000))) return `gisteren ${uur}`
  return `${fmt(d, { day: 'numeric', month: 'short' })} ${uur}`
}

// ── Versies (semver, zonder pre-release-regels) ──────────────────────────────

export function vergelijkVersie(a: string, b: string): number {
  const delen = (v: string) => v.replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0)
  const x = delen(a)
  const y = delen(b)
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

export function isVersie(v: unknown): v is string {
  return typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)
}

// ── Koppelcodes ──────────────────────────────────────────────────────────────

/** Geen 0/O, 1/I/L: niets om te verwarren bij het overtypen. */
export const CODE_TEKENS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_GELDIG_MS = 10 * 60_000
export const MAX_ACTIEVE_CODES = 3

/** Maakt een code van 8 tekens uit 8 willekeurige bytes. */
export function maakCode(bytes: Uint8Array): string {
  if (bytes.length < 8) throw new Error('8 bytes nodig')
  let s = ''
  // 31 tekens; rejection sampling zou eerlijker zijn, maar 256 % 31 geeft een
  // verwaarloosbare scheefheid op een code die 10 minuten en 5 pogingen per IP geldt.
  for (let i = 0; i < 8; i++) s += CODE_TEKENS[bytes[i] % CODE_TEKENS.length]
  return s
}

/** "K7QMTXP4" → "K7QM-TXP4" */
export function codeLeesbaar(code: string): string {
  const c = normaliseerCode(code)
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c
}

/** Kleine letters, spaties, punten en streepjes mogen bij het overtypen. */
export function normaliseerCode(invoer: unknown): string {
  if (typeof invoer !== 'string') return ''
  return invoer.toUpperCase().replace(/[\s\-_.]/g, '')
}

export function isGeldigeCode(code: string): boolean {
  return code.length === 8 && [...code].every((t) => CODE_TEKENS.includes(t))
}

// ── Namen ────────────────────────────────────────────────────────────────────

export function opschonenNaam(v: unknown, max = 60): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
  return s || null
}

export type Platform = 'mac' | 'windows'
export function isPlatform(v: unknown): v is Platform {
  return v === 'mac' || v === 'windows'
}

/** Machine-id zoals de agent hem stuurt: een sha256 in hex. */
export function isMachineHash(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
}

/** Duur in leesbare tekst: "1 u 05 min", "12 min", "40 s". */
export function duurTekst(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} u ${String(m % 60).padStart(2, '0')} min`
}
