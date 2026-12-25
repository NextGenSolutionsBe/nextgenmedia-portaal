/**
 * Alle vragen aan het portaal lopen via het hoofdproces (Electron net, zelfde
 * netwerk en proxy als Chromium). Het portaal stuurt geen CORS-headers, dus de
 * vensters doen dit nooit zelf.
 */
import { net } from 'electron'
import { isVersie } from '../../../lib/remote/model'
import type { Scherm } from '../../../lib/remote/protocol'
import type { IceServer, Platform } from '../shared/ipc'
import { PORTAAL } from './config'
import { log, veilig } from './log'
import type { Koppeling } from './opslag'

/** klokMs: hoeveel de klok van het portaal voorloopt op die van deze laptop (of null). */
type Antwoord = { ok: boolean; status: number; json: unknown; klokMs: number | null }

async function vraag(
  pad: string,
  opties: { methode?: 'GET' | 'POST'; token?: string | null; body?: unknown; timeoutMs?: number } = {},
): Promise<Antwoord> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), opties.timeoutMs ?? 15_000)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (opties.body !== undefined) headers['Content-Type'] = 'application/json'
  if (opties.token) headers.Authorization = `Bearer ${opties.token}`
  const t0 = Date.now()
  try {
    const res = await net.fetch(`${PORTAAL}${pad}`, {
      method: opties.methode ?? (opties.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opties.body !== undefined ? JSON.stringify(opties.body) : undefined,
      signal: ctrl.signal,
      cache: 'no-store',
      redirect: 'error',
    })
    const t1 = Date.now()
    const datum = Date.parse(res.headers.get('date') ?? '')
    // De Date-header heeft seconden: +500 ms is het midden. Enkel bij een vlot antwoord.
    const klokMs = Number.isFinite(datum) && t1 - t0 < 5_000 ? datum + 500 - Math.round((t0 + t1) / 2) : null
    let json: unknown = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    return { ok: res.ok, status: res.status, json, klokMs }
  } finally {
    clearTimeout(t)
  }
}

function tekst(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

// ── Koppelen ─────────────────────────────────────────────────────────────────

export type KoppelInvoer = {
  code: string
  naam: string
  platform: Platform
  os_versie: string
  agent_versie: string
  schermen: Scherm[]
  machine_id: string
}

export type KoppelUitkomst = { ok: true; koppeling: Koppeling } | { ok: false; fout: string; code?: string }

export async function koppel(invoer: KoppelInvoer): Promise<KoppelUitkomst> {
  let a: Antwoord
  try {
    a = await vraag('/api/remote/koppel', { body: invoer, timeoutMs: 20_000 })
  } catch (e) {
    log.warn('Koppelen: geen verbinding', veilig(e))
    return { ok: false, fout: 'Geen verbinding met het portaal. Controleer je internet en probeer opnieuw.' }
  }
  const j = (a.json ?? {}) as Record<string, unknown>
  if (!a.ok) {
    const fout = tekst(j.error) ?? (a.status === 429 ? 'Te veel pogingen. Wacht even en probeer opnieuw.' : `Koppelen lukte niet (fout ${a.status}).`)
    log.info('Koppelen geweigerd', a.status, tekst(j.code) ?? '')
    return { ok: false, fout, code: tekst(j.code) ?? undefined }
  }
  const apparaat_id = tekst(j.apparaat_id)
  const email = tekst(j.email)
  const wachtwoord = typeof j.wachtwoord === 'string' ? j.wachtwoord : null
  const supabase_url = tekst(j.supabase_url)
  const supabase_key = tekst(j.supabase_key)
  let urlOk = false
  try {
    urlOk = !!supabase_url && new URL(supabase_url).protocol === 'https:'
  } catch {
    urlOk = false
  }
  if (!apparaat_id || !/^[0-9a-f-]{36}$/i.test(apparaat_id) || !email || !wachtwoord || !urlOk || !supabase_key) {
    log.error('Koppelen: onverwacht antwoord van het portaal')
    return { ok: false, fout: 'Het portaal gaf een onverwacht antwoord. Probeer opnieuw.' }
  }
  return {
    ok: true,
    koppeling: {
      apparaat_id,
      naam: tekst(j.naam) ?? invoer.naam,
      eigenaar_naam: tekst(j.eigenaar_naam) ?? '',
      email,
      wachtwoord,
      supabase_url: supabase_url!,
      supabase_key,
    },
  }
}

// ── Ontkoppelen ──────────────────────────────────────────────────────────────

/** true = ontkoppeld (of al ingetrokken), false = lukte niet (bv. geen internet). */
export async function ontkoppel(token: string | null): Promise<boolean> {
  if (!token) return false
  try {
    const a = await vraag('/api/remote/agent/ontkoppel', { methode: 'POST', body: {}, token })
    // Een 401 kan ook een verlopen token of een storing zijn: dan is de laptop nog gekoppeld.
    if (a.ok || (a.status === 403 && tekst((a.json as Record<string, unknown> | null)?.code) === 'ingetrokken')) return true
    log.warn('Ontkoppelen geweigerd', a.status)
    return false
  } catch (e) {
    log.warn('Ontkoppelen: geen verbinding', veilig(e))
    return false
  }
}

// ── TURN ─────────────────────────────────────────────────────────────────────

const RESERVE_ICE: IceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }]

function leesIceServers(v: unknown): IceServer[] | null {
  if (!Array.isArray(v)) return null
  const lijst: IceServer[] = []
  for (const s of v.slice(0, 10)) {
    if (!s || typeof s !== 'object') continue
    const r = s as Record<string, unknown>
    const urls = Array.isArray(r.urls)
      ? r.urls.filter((u): u is string => typeof u === 'string' && /^(stun|stuns|turn|turns):/i.test(u)).slice(0, 10)
      : typeof r.urls === 'string' && /^(stun|stuns|turn|turns):/i.test(r.urls)
        ? r.urls
        : null
    if (!urls || (Array.isArray(urls) && urls.length === 0)) continue
    const server: IceServer = { urls }
    if (typeof r.username === 'string') server.username = r.username
    if (typeof r.credential === 'string') server.credential = r.credential
    lijst.push(server)
  }
  return lijst.length ? lijst : null
}

export async function turn(token: string | null, sessieId: string): Promise<IceServer[]> {
  if (!token || !/^[0-9a-f-]{36}$/i.test(sessieId)) return RESERVE_ICE
  try {
    const a = await vraag('/api/remote/agent/turn', { body: { sessie_id: sessieId }, token })
    const lijst = a.ok ? leesIceServers((a.json as Record<string, unknown> | null)?.ice_servers) : null
    if (lijst) return lijst
    log.warn('TURN: geen servers gekregen, enkel STUN', a.status)
  } catch (e) {
    log.warn('TURN: geen verbinding, enkel STUN', veilig(e))
  }
  return RESERVE_ICE
}

// ── Versie ───────────────────────────────────────────────────────────────────

export async function versieInfo(
  token: string | null,
): Promise<{ nieuwste: string | null; minimum: string | null; klokMs: number | null } | null> {
  try {
    const a = await vraag('/api/remote/versie', { token })
    if (!a.ok) return null
    const j = (a.json ?? {}) as Record<string, unknown>
    return {
      nieuwste: isVersie(j.nieuwste) ? j.nieuwste : null,
      minimum: isVersie(j.minimum) ? j.minimum : null,
      klokMs: a.klokMs,
    }
  } catch (e) {
    log.warn('Versie nakijken mislukt', veilig(e))
    return null
  }
}
