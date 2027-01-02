import { createHmac } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { createAdminSupabaseClient, getSessionUser, getUserRole, requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import {
  CODE_GELDIG_SEC, SCOPE, geheim, gelijk, hash, redirectToegestaan, redirectVeilig,
} from '@/lib/mcp/oauth'

export const dynamic = 'force-dynamic'

/**
 * Het toestemmingsscherm.
 *
 * Dit is de plek waar een mens beslist. Alle andere onderdelen van deze OAuth-
 * laag zijn boekhouding; hier gebeurt het echte werk: een ingelogde BEHEERDER
 * ziet welke toepassing toegang vraagt en waartoe, en klikt bewust op toestaan.
 *
 * Bewust `requireAdmin` en niet `requireStaff`: deze connector kan bij de
 * content van álle klanten en mag die ook wijzigen. Dat is geen recht dat je
 * per ongeluk aan een werknemersaccount wilt geven.
 *
 * VOLGORDE VAN CONTROLES — die is niet vrijblijvend:
 *  1. client_id en redirect_uri eerst. Kloppen die niet, dan tonen we een
 *     foutpagina en sturen we NIETS door. Doorsturen naar een niet-erkend adres
 *     is precies hoe je een autorisatiecode weggeeft aan een aanvaller.
 *  2. Pas daarna de rest. Registreren staat voor iedereen open, dus een bezoeker
 *     sturen we nooit door: fouten vóór de beslissing tonen we hier. Pas als een
 *     beheerder op een knop drukte (POST), gaat er iets naar het redirect-adres.
 */

type Params = {
  client_id: string
  redirect_uri: string
  state: string
  code_challenge: string
  code_challenge_method: string
  response_type: string
  scope: string
}

const leesParams = (u: URL): Params => ({
  client_id: u.searchParams.get('client_id') ?? '',
  redirect_uri: u.searchParams.get('redirect_uri') ?? '',
  state: u.searchParams.get('state') ?? '',
  code_challenge: u.searchParams.get('code_challenge') ?? '',
  code_challenge_method: u.searchParams.get('code_challenge_method') ?? '',
  response_type: u.searchParams.get('response_type') ?? '',
  scope: u.searchParams.get('scope') ?? SCOPE,
})

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * Bewijs dat dit formulier door ons is uitgegeven aan déze gebruiker voor déze
 * aanvraag. Zonder dit zou een kwaadaardige pagina een POST kunnen laten doen
 * namens een ingelogde beheerder en zichzelf toegang geven.
 *
 * De sleutel is de service-role-sleutel: die staat alleen op de server en
 * wisselt niet per verzoek, dus het formulier blijft geldig zolang de sessie duurt.
 */
function formulierBewijs(userId: string, p: Params): string {
  const sleutel = process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  return createHmac('sha256', sleutel)
    .update([userId, p.client_id, p.redirect_uri, p.code_challenge, p.state].join('\u0000'))
    .digest('base64url')
}

/**
 * Heeft deze sessie de tweestapsverificatie doorlopen?
 *
 * De middleware eist dat voor alle /api/admin-routes, maar deze route ligt daar
 * bewust buiten (een connector is geen beheerscherm). Zonder deze controle zou
 * een gestolen wachtwoord alléén volstaan om een connector te koppelen — en dat
 * is nu net de zwakte die we met OAuth wilden wegnemen.
 */
async function tweeStapsOk(userId: string): Promise<boolean> {
  // Dezelfde controle als de middleware en de route-guards: twofa_sessies voor
  // deze Supabase-sessie (of een vrijstelling voor het account).
  const { tweedeStapVoltooid } = await import('@/lib/twofa/server')
  return tweedeStapVoltooid(userId)
}

function pagina(titel: string, inhoud: string, status = 200) {
  return new NextResponse(
    `<!doctype html><html lang="nl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titel)} — NextGenMedia</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
    padding:24px; background:#0d0d0d; color:#f4f4f4;
    font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
  .kaart { width:100%; max-width:460px; background:#171717; border:1px solid #2a2a2a;
    border-radius:16px; padding:32px; }
  h1 { margin:0 0 6px; font-size:20px; letter-spacing:-.01em; }
  p { margin:0 0 16px; color:#a9a9a9; font-size:14px; }
  dl { margin:20px 0; padding:16px; background:#101010; border:1px solid #242424; border-radius:10px; font-size:13px; }
  dt { color:#8c8c8c; } dd { margin:2px 0 12px; word-break:break-all; }
  dd:last-of-type { margin-bottom:0; }
  ul { margin:0 0 20px; padding-left:18px; font-size:13.5px; color:#c9c9c9; }
  li { margin:4px 0; }
  .knoppen { display:flex; gap:10px; margin-top:22px; }
  button { flex:1; padding:12px 16px; border-radius:10px; font-size:14px; font-weight:600;
    cursor:pointer; border:1px solid transparent; font-family:inherit; }
  .ja { background:#fff848; color:#111; }
  .nee { background:transparent; color:#c9c9c9; border-color:#333; }
  .fout { border-left:3px solid #e5484d; padding-left:14px; }
  code { background:#101010; padding:1px 5px; border-radius:4px; font-size:12.5px; }
</style></head><body><div class="kaart">${inhoud}</div></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  )
}

const foutPagina = (bericht: string, status = 400) =>
  pagina('Koppeling mislukt', `<div class="fout"><h1>Koppeling mislukt</h1><p>${esc(bericht)}</p></div>`, status)

/** Terugsturen mét fout — alleen te gebruiken nadat het redirect-adres is goedgekeurd. */
function terugMetFout(redirectUri: string, state: string, code: string, beschrijving: string) {
  const u = new URL(redirectUri)
  u.searchParams.set('error', code)
  u.searchParams.set('error_description', beschrijving)
  if (state) u.searchParams.set('state', state)
  return NextResponse.redirect(u.toString(), { status: 302 })
}

/** Stap 1 en 2 samen: client opzoeken en redirect-adres verifiëren. */
async function clientOfFout(p: Params) {
  if (!p.client_id) return { fout: foutPagina('Er is geen client_id meegegeven.') }

  const db = createAdminSupabaseClient()
  const { data, error } = await db
    .from('mcp_oauth_clients')
    .select('client_id, client_name, redirect_uris')
    .eq('client_id', p.client_id)
    .maybeSingle()

  if (error && /mcp_oauth_clients|does not exist|could not find/i.test(error.message)) {
    return { fout: foutPagina('De OAuth-tabellen bestaan nog niet. Draai eerst de migratie in Supabase.', 503) }
  }
  // Een hapering is geen onbekende toepassing: anders verwijdert iemand een connector die gewoon klopt.
  if (error) return { fout: foutPagina('De databank antwoordt even niet. Probeer het zo opnieuw.', 503) }
  if (!data) {
    return { fout: foutPagina('Deze toepassing is niet (meer) bekend. Verwijder de connector in Claude en voeg hem opnieuw toe.') }
  }
  if (!p.redirect_uri || !redirectVeilig(p.redirect_uri) || !redirectToegestaan(p.redirect_uri, data.redirect_uris ?? [])) {
    // Bewust NIET doorsturen: dit adres is niet van de geregistreerde client, of
    // het staat (van een oudere registratie) op een host die we niet toelaten.
    return { fout: foutPagina('Het opgegeven terugkeeradres hoort niet bij deze toepassing.') }
  }
  return { client: data as { client_id: string; client_name: string | null; redirect_uris: string[] } }
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const p = leesParams(url)

  const uitkomst = await clientOfFout(p)
  if (uitkomst.fout) return uitkomst.fout
  const client = uitkomst.client!

  if (p.response_type !== 'code') return foutPagina('Alleen response_type=code wordt ondersteund.')
  if (p.code_challenge_method !== 'S256' || !p.code_challenge) return foutPagina('PKCE met S256 is verplicht.')

  // Niet ingelogd als beheerder? Eerst inloggen, daarna komt de gebruiker hier
  // vanzelf terug — inclusief alle parameters.
  // De redenen apart, want requireAdmin zegt enkel ja of nee: wie wel ingelogd is maar
  // de tweede stap mist, bleef anders tussen deze pagina en /login hangen.
  const terug = `${url.pathname}${url.search}`
  const naar = (pad: string) => NextResponse.redirect(new URL(`${pad}?redirect=${encodeURIComponent(terug)}`, url.origin), { status: 302 })
  const ingelogd = await getSessionUser()
  if (!ingelogd) return naar('/login')
  if ((await getUserRole(ingelogd.id)) !== 'admin') {
    return foutPagina('Enkel een zaakvoerder kan een connector koppelen. Log uit en meld je aan met een beheerdersaccount.', 403)
  }
  if (!(await tweeStapsOk(ingelogd.id))) return naar('/login/verify')
  const beheerder = await requireAdmin()
  if (!beheerder) return naar('/login')

  const bewijs = formulierBewijs(beheerder.id, p)
  const verborgen = Object.entries(p)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(String(v))}">`)
    .join('')

  return pagina(
    'Toegang toestaan',
    `<h1>Toegang tot het portaal</h1>
     <p><strong>${esc(client.client_name ?? 'Een toepassing')}</strong> vraagt toegang tot de content in het NextGenMedia-portaal.</p>
     <ul>
       <li>Content van <strong>alle klanten</strong> lezen</li>
       <li>Nieuwe posts en reels <strong>inplannen</strong></li>
       <li>Bestaande content <strong>invullen en aanpassen</strong></li>
     </ul>
     <p>Verwijderen, publiceren en mails versturen kan hiermee <strong>niet</strong>. Alles wat er gebeurt komt in het auditspoor.</p>
     <dl>
       <dt>Je bent ingelogd als</dt><dd>${esc(beheerder.email ?? beheerder.id)}</dd>
       <dt>Terugkeeradres</dt><dd><code>${esc(p.redirect_uri)}</code></dd>
     </dl>
     <form method="POST">
       ${verborgen}
       <input type="hidden" name="bewijs" value="${esc(bewijs)}">
       <div class="knoppen">
         <button class="nee" name="besluit" value="weiger" type="submit">Weigeren</button>
         <button class="ja" name="besluit" value="sta_toe" type="submit">Toestaan</button>
       </div>
     </form>`,
  )
}

export async function POST(req: Request) {
  const form = await req.formData().catch(() => null)
  if (!form) return foutPagina('De aanvraag was onleesbaar.')

  const waarde = (k: string) => String(form.get(k) ?? '')
  const p: Params = {
    client_id: waarde('client_id'),
    redirect_uri: waarde('redirect_uri'),
    state: waarde('state'),
    code_challenge: waarde('code_challenge'),
    code_challenge_method: waarde('code_challenge_method'),
    response_type: waarde('response_type'),
    scope: waarde('scope') || SCOPE,
  }

  // Opnieuw álles controleren. Vertrouwen op wat het formulier meestuurt zou
  // betekenen dat de controles bij GET net zo goed weggelaten konden worden.
  const uitkomst = await clientOfFout(p)
  if (uitkomst.fout) return uitkomst.fout

  const beheerder = await requireAdmin()
  if (!beheerder) return foutPagina('Je sessie is verlopen. Log opnieuw in en probeer het nog eens.', 401)
  if (!(await tweeStapsOk(beheerder.id))) {
    return foutPagina('Deze sessie is niet volledig geverifieerd. Log opnieuw in met je code.', 401)
  }

  if (!gelijk(waarde('bewijs'), formulierBewijs(beheerder.id, p))) {
    return foutPagina('Dit formulier hoort niet bij deze sessie. Begin de koppeling opnieuw.', 400)
  }

  if (waarde('besluit') !== 'sta_toe') {
    return terugMetFout(p.redirect_uri, p.state, 'access_denied', 'De toegang is geweigerd.')
  }
  if (p.code_challenge_method !== 'S256' || !p.code_challenge) {
    return terugMetFout(p.redirect_uri, p.state, 'invalid_request', 'PKCE met S256 is verplicht.')
  }

  const code = geheim()
  const db = createAdminSupabaseClient()
  const { error } = await db.from('mcp_oauth_codes').insert({
    code_hash: hash(code),
    client_id: p.client_id,
    user_id: beheerder.id,
    redirect_uri: p.redirect_uri,
    code_challenge: p.code_challenge,
    scope: SCOPE,
    expires_at: new Date(Date.now() + CODE_GELDIG_SEC * 1000).toISOString(),
  })
  if (error) return foutPagina(`De code kon niet bewaard worden: ${error.message}`, 500)

  const meta = requestMeta(req)
  await logAudit({
    action: 'mcp.oauth.toegestaan',
    entityType: 'mcp_oauth_client',
    entityId: p.client_id,
    summary: `MCP-connector "${uitkomst.client!.client_name ?? p.client_id}" kreeg toegang`,
    actorUserId: beheerder.id,
    actorEmail: beheerder.email ?? null,
    actorRole: 'admin',
    ip: meta.ip,
    userAgent: meta.userAgent,
  })

  const terug = new URL(p.redirect_uri)
  terug.searchParams.set('code', code)
  if (p.state) terug.searchParams.set('state', p.state)
  return NextResponse.redirect(terug.toString(), { status: 302 })
}
