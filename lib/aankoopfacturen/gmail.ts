import 'server-only'
import { encryptSecret, decryptSecret, isOnleesbaar } from '@/lib/crypto'
import { redirectUri } from '@/lib/sales/google-calendar'
import { fetchMetLimiet } from '@/lib/fetch-met-limiet'

/**
 * Gmail lezen voor aankoopfacturen (10 dec 2026), bv. nextgenmediabe@gmail.com
 * waar Artlist zijn facturen naartoe stuurt. Zelfde Google-app als de agenda's
 * (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) en dezelfde terugkeerroute
 * (`/api/admin/sales/calendar/callback`, herkend aan de state "gmail:…"), met
 * enkel leesrecht op Gmail. Tokens staan versleuteld in `aankoop_gmail` en
 * verlaten de server nooit. De app verstuurt, verplaatst of wist nooit een mail.
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'openid', 'email']

export const GMAIL_STATE = 'gmail'
export const GMAIL_COOKIE = 'ngm_gmail_state'

export function gmailAuthUrl(nonce: string): string {
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: `${GMAIL_STATE}:${nonce}`,
  })
  return `${AUTH_URL}?${p.toString()}`
}

/** Een duidelijke zin bij een fout van Google, zonder tokens of technische rommel. */
export function gmailFout(status: number, bericht: string): string {
  const b = String(bericht ?? '')
  if (/has not been used|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(b)) {
    const link = b.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"\\]+/)?.[0]
    return `De Gmail API staat nog niet aan in het Google Cloud-project van de app.${link ? ` Zet ze aan via ${link}` : ''}`
  }
  if (status === 401 || /invalid_grant|expired or revoked/i.test(b)) return 'De koppeling met Gmail is verlopen. Koppel Gmail opnieuw.'
  if (status === 403 && /insufficient|scope/i.test(b)) return 'Gmail gaf geen leesrecht. Koppel opnieuw en vink het leesrecht aan.'
  if (status === 429) return 'Gmail vraagt even te wachten. De volgende ronde probeert het opnieuw.'
  return `Gmail gaf een fout (${status}).`
}

type TokenAntwoord = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string }

async function tokenVraag(body: Record<string, string>): Promise<TokenAntwoord> {
  const res = await fetchMetLimiet(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  })
  const j = (await res.json().catch(() => ({}))) as TokenAntwoord
  if (!res.ok) throw new Error(gmailFout(res.status, `${j.error ?? ''} ${j.error_description ?? ''}`))
  return j
}

/** Code van Google omruilen; geeft versleutelde tokens en het e-mailadres van het account. */
export async function gmailCodeOmruilen(code: string): Promise<{ account_email: string | null; access_token: string; refresh_token: string | null; token_verloopt_op: string }> {
  const tok = await tokenVraag({
    code, client_id: process.env.GOOGLE_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    redirect_uri: redirectUri(), grant_type: 'authorization_code',
  })
  if (!tok.access_token) throw new Error('Google gaf geen toegangstoken terug.')
  let email: string | null = null
  try {
    const r = await fetchMetLimiet('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } })
    email = ((await r.json()) as { email?: string }).email?.trim().toLowerCase() ?? null
  } catch { /* hieronder opgevangen */ }
  return {
    account_email: email,
    access_token: encryptSecret(tok.access_token),
    refresh_token: tok.refresh_token ? encryptSecret(tok.refresh_token) : null,
    token_verloopt_op: new Date(Date.now() + (tok.expires_in ?? 3600) * 1000).toISOString(),
  }
}

export type GmailTokens = { access_token: string | null; refresh_token: string | null; token_verloopt_op: string | null }

/** Een geldig toegangstoken; ververst het als het (bijna) verlopen is. `nieuw` = wat bewaard moet worden. */
export async function gmailToken(t: GmailTokens): Promise<{ token: string; nieuw?: { access_token: string; token_verloopt_op: string } }> {
  if (isOnleesbaar(t.access_token) || isOnleesbaar(t.refresh_token)) throw new Error('De koppeling met Gmail is in deze omgeving niet leesbaar.')
  const nog = t.token_verloopt_op ? new Date(t.token_verloopt_op).getTime() - Date.now() : 0
  if (t.access_token && nog > 120_000) return { token: decryptSecret(t.access_token) }
  if (!t.refresh_token) throw new Error('De koppeling met Gmail is verlopen. Koppel Gmail opnieuw.')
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

async function gmailGet<T>(pad: string, token: string): Promise<T> {
  const res = await fetchMetLimiet(`${GMAIL}${pad}`, { headers: { Authorization: `Bearer ${token}` } }, 20_000)
  const tekst = await res.text()
  if (!res.ok) {
    let bericht = tekst
    try { bericht = JSON.stringify((JSON.parse(tekst) as { error?: unknown }).error ?? tekst) } catch { /* gewone tekst */ }
    throw new Error(gmailFout(res.status, bericht))
  }
  return JSON.parse(tekst) as T
}

export type GmailKop = { id: string; datum: number; grootte: number; van: string | null; vanNaam: string | null; onderwerp: string | null; ontvangers: string[]; koppen: string; messageId: string | null }

/** Id's van mails met een pdf als bijlage, na een tijdstip (ms). Hoogstens `max`. */
export async function gmailZoek(token: string, naMs: number, max = 300): Promise<string[]> {
  // Ook Spam (een factuur belandt er soms), nooit de Prullenbak. Mails met een pdf,
  // en mails waarvan het onderwerp op een factuur lijkt (de mail zelf kan de factuur zijn).
  const q = `after:${Math.floor(naMs / 1000)} -in:trash {filename:pdf subject:factuur subject:invoice subject:receipt subject:ontvangstbewijs subject:facture subject:rekening subject:kwitantie subject:billing}`
  const ids: string[] = []
  let pageToken: string | undefined
  do {
    const p = new URLSearchParams({ q, maxResults: '100', includeSpamTrash: 'true' })
    if (pageToken) p.set('pageToken', pageToken)
    const r = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${p.toString()}`, token)
    for (const m of r.messages ?? []) ids.push(m.id)
    pageToken = r.nextPageToken
  } while (pageToken && ids.length < max)
  return ids.slice(0, max)
}

const adres = (v: string): { email: string | null; naam: string | null } => {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  if (m) return { email: m[2].trim().toLowerCase(), naam: m[1].trim() || null }
  const e = v.match(/[^\s<>,;]+@[^\s<>,;]+/)
  return { email: e ? e[0].toLowerCase() : null, naam: null }
}

/** Envelop van één mail (zonder inhoud). */
export async function gmailKop(token: string, id: string): Promise<GmailKop> {
  const p = new URLSearchParams({ format: 'metadata' })
  for (const h of ['From', 'To', 'Cc', 'Subject', 'Message-ID', 'Delivered-To', 'X-Original-To']) p.append('metadataHeaders', h)
  const r = await gmailGet<{ id: string; internalDate?: string; sizeEstimate?: number; payload?: { headers?: { name: string; value: string }[] } }>(`/messages/${encodeURIComponent(id)}?${p.toString()}`, token)
  const koppen = r.payload?.headers ?? []
  const kop = (n: string) => koppen.filter((h) => h.name.toLowerCase() === n.toLowerCase()).map((h) => h.value)
  const van = adres(kop('From')[0] ?? '')
  const ontvangers = [...kop('To'), ...kop('Cc')].flatMap((v) => v.split(',')).map((v) => adres(v).email).filter((v): v is string => !!v)
  return {
    id: r.id, datum: Number(r.internalDate ?? 0), grootte: Number(r.sizeEstimate ?? 0),
    van: van.email, vanNaam: van.naam ? van.naam.slice(0, 120) : null,
    onderwerp: kop('Subject')[0]?.slice(0, 300) ?? null, ontvangers,
    koppen: [...kop('Delivered-To').map((v) => `Delivered-To: ${v}`), ...kop('X-Original-To').map((v) => `X-Original-To: ${v}`)].join('\n'),
    messageId: kop('Message-ID')[0]?.trim().slice(0, 500) ?? null,
  }
}

/** De volledige mail (RFC 822) om de bijlagen eruit te halen. */
export async function gmailRuw(token: string, id: string): Promise<Buffer> {
  const r = await gmailGet<{ raw?: string }>(`/messages/${encodeURIComponent(id)}?format=raw`, token)
  if (!r.raw) throw new Error('Gmail gaf de mail niet mee.')
  return Buffer.from(r.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}
