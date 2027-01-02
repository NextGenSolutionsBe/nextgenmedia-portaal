import 'server-only'
import { encryptSecret, decryptSecret, isOnleesbaar } from '@/lib/crypto'
import { redirectUri } from '@/lib/sales/google-calendar'
import { fetchMetLimiet } from '@/lib/fetch-met-limiet'
import { googleFoutTekst } from '@/lib/leads/meta-sheet'

/**
 * Een Google-blad lezen (8 dec 2026, Meta-leads). Zelfde Google-app als de
 * agenda's (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) en dezelfde terugkeerroute
 * (`/api/admin/sales/calendar/callback`, herkend aan de state "sheet:…"), maar
 * met enkel leesrecht op spreadsheets. Tokens staan versleuteld in
 * `lead_bronnen` en verlaten de server nooit.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'
const SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly', 'openid', 'email']

/** Voorvoegsel van de state, zodat de gedeelde terugkeerroute weet dat het om een blad gaat. */
export const SHEET_STATE = 'sheet'
export const SHEET_COOKIE = 'ngm_sheet_state'

export function sheetAuthUrl(bronId: string, nonce: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: `${SHEET_STATE}:${bronId}:${nonce}`,
  })
  return `${AUTH_URL}?${p.toString()}`
}

type TokenAntwoord = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string }

async function tokenVraag(body: Record<string, string>): Promise<TokenAntwoord> {
  const res = await fetchMetLimiet(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  })
  const j = (await res.json().catch(() => ({}))) as TokenAntwoord
  if (!res.ok) throw new Error(googleFoutTekst(res.status, `${j.error ?? ''} ${j.error_description ?? ''}`))
  return j
}

/** Code van Google omruilen; geeft versleutelde tokens en het e-mailadres van het account. */
export async function sheetCodeOmruilen(code: string): Promise<{ account_email: string | null; access_token: string; refresh_token: string | null; token_verloopt_op: string }> {
  const tok = await tokenVraag({
    code, client_id: process.env.GOOGLE_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri(), grant_type: 'authorization_code',
  })
  if (!tok.access_token) throw new Error('Google gaf geen toegangstoken terug.')
  let email: string | null = null
  try {
    const r = await fetchMetLimiet('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } })
    email = ((await r.json()) as { email?: string }).email ?? null
  } catch { /* niet kritiek */ }
  return {
    account_email: email,
    access_token: encryptSecret(tok.access_token),
    refresh_token: tok.refresh_token ? encryptSecret(tok.refresh_token) : null,
    token_verloopt_op: new Date(Date.now() + (tok.expires_in ?? 3600) * 1000).toISOString(),
  }
}

export type SheetTokens = { access_token: string | null; refresh_token: string | null; token_verloopt_op: string | null }

/** Een geldig toegangstoken; ververst het als het (bijna) verlopen is. `nieuw` = wat bewaard moet worden. */
export async function geldigToken(t: SheetTokens): Promise<{ token: string; nieuw?: { access_token: string; token_verloopt_op: string } }> {
  if (isOnleesbaar(t.access_token) || isOnleesbaar(t.refresh_token)) throw new Error('De koppeling met Google is in deze omgeving niet leesbaar.')
  const nog = t.token_verloopt_op ? new Date(t.token_verloopt_op).getTime() - Date.now() : 0
  if (t.access_token && nog > 120_000) return { token: decryptSecret(t.access_token) }
  if (!t.refresh_token) throw new Error('De koppeling met Google is verlopen. Koppel het blad opnieuw.')
  const tok = await tokenVraag({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    refresh_token: decryptSecret(t.refresh_token), grant_type: 'refresh_token',
  })
  if (!tok.access_token) throw new Error('Google gaf geen toegangstoken terug.')
  return {
    token: tok.access_token,
    nieuw: { access_token: encryptSecret(tok.access_token), token_verloopt_op: new Date(Date.now() + (tok.expires_in ?? 3600) * 1000).toISOString() },
  }
}

async function googleGet<T>(url: string, token: string): Promise<T> {
  const res = await fetchMetLimiet(url, { headers: { Authorization: `Bearer ${token}` } }, 15_000)
  const tekst = await res.text()
  if (!res.ok) {
    let bericht = tekst
    try { bericht = JSON.stringify((JSON.parse(tekst) as { error?: unknown }).error ?? tekst) } catch { /* gewone tekst */ }
    throw new Error(googleFoutTekst(res.status, bericht))
  }
  return JSON.parse(tekst) as T
}

/** Alle rijen van één tabblad (eerste rij = kolomnamen) en de naam van het blad. */
export async function leesBlad(token: string, sheetId: string, gid: number): Promise<{ titel: string; tab: string; rijen: string[][] }> {
  const meta = await googleGet<{ properties?: { title?: string }; sheets?: { properties?: { sheetId?: number; title?: string } }[] }>(
    `${SHEETS}/${encodeURIComponent(sheetId)}?fields=properties.title,sheets.properties(sheetId,title)`, token)
  const tabs = (meta.sheets ?? []).map((s) => s.properties ?? {})
  const tab = tabs.find((t) => t.sheetId === gid) ?? tabs[0]
  if (!tab?.title) throw new Error('Dit Google-blad heeft geen tabblad om te lezen.')
  const bereik = `'${tab.title.replace(/'/g, "''")}'!A1:AZ`
  const waarden = await googleGet<{ values?: string[][] }>(
    `${SHEETS}/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(bereik)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`, token)
  return { titel: meta.properties?.title ?? '', tab: tab.title, rijen: waarden.values ?? [] }
}
