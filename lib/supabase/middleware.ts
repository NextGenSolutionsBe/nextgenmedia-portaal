import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { pathToModule, canSeeModule, STAFF_API_WHITELIST, isStaffApiDenied, modulesForApiPath, modulesForPagePath } from '@/lib/staff'
import { isDisabledPath } from '@/lib/features'
import { leesInstellingenEdge } from '@/lib/instellingen/edge'
import { moduleBeschikbaar, magActie, actieVoorMethode, rolVanStaff, MODULE_INSTELLINGEN_KEY, MODULE_WERKNEMERS_KEY, type Persoon } from '@/lib/instellingen/model'
import { twoFactorRequired } from '@/lib/two-factor'
import { sessieStatus, sessieIdUitToken, tweedeStapActie, klantStapActie, vreemdeOorsprong, type SessieRij } from '@/lib/twofa/sessie'
import { isAuthStoring, isTijdelijkeAuthFout, verdoktPad, volgVernieuwing } from '@/lib/supabase/auth-fout'
import { padVanAnderBedrijf } from '@/lib/bedrijven/api-bedrijf'
import { vastBedrijf } from '@/lib/team/rollen'
import { WIE_FOUT, WIE_HEADER } from '@/lib/snel-laden-regels'
// Bewust uit admin-client.ts en NIET uit server.ts: die laatste gebruikt
// React's cache(), en dat bestaat niet in de edge-runtime waar deze middleware
// draait. Zie de toelichting in lib/supabase/admin-client.ts.
import { createAdminSupabaseClient } from '@/lib/supabase/admin-client'
import { leesMetReserve, Drukmeter, KorteCache, type Lezing, type DbAntwoord } from '@/lib/supabase/lezing-reserve'
import { ilikeExact } from '@/lib/ilike'
import { enigeOpEmail, magOpEmailKoppelen } from '@/lib/personeel/koppel-regels'

// Rol/rechten worden via de service-role client gelezen (bypasst RLS). Reden:
// user_roles heeft een RESTRICTIVE admin-only policy, waardoor een niet-admin
// zijn EIGEN rol-rij niet via de user-sessie kan lezen → role undefined →
// redirect-loop bij inloggen (werknemers). De service-role lezing is
// betrouwbaar en is sowieso het primaire beveiligingsmodel van dit platform.
// Valt terug op de user-client als de service-role key ontbreekt.
function roleReader(fallback: ReturnType<typeof createServerClient>) {
  try { return createAdminSupabaseClient() } catch { return fallback }
}

/**
 * Kopieert de cookies die Supabase op de doorloop-response zette (o.a. een
 * vernieuwd auth-token) naar een nieuwe response. Nodig bij elke redirect:
 * NextResponse.redirect() begint met een lege set cookies, waardoor een net
 * vernieuwde sessie verloren zou gaan → uitgelogd raken of een redirect-lus.
 */
function copyAuthCookies(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie)
  return to
}

/** De sessiecookies enkel over https. Naam, pad en geldigheid blijven die van Supabase, dus niemand wordt uitgelogd. */
const COOKIE_OPTIES = { secure: process.env.NODE_ENV === 'production' }

// ── Rol doorgeven aan de layout ──────────────────────────────────────────────
//
// De middleware heeft de rol en de modulerechten al opgezocht. Zonder deze
// headers deed app/admin/layout.tsx datzelfde werk nog eens over: twee extra
// netwerkoproepen naar Supabase, achter elkaar, vóór er pagina-inhoud kwam.
//
// LET OP — DIT IS BEVEILIGINGSGEVOELIG. Een bezoeker kan zelf een header met
// deze naam meesturen. Daarom wordt in doorgeven() ELKE binnenkomende variant
// eerst weggegooid en pas daarna onze eigen waarde gezet, en loopt IEDERE
// doorloop-return via die functie — nooit rechtstreeks via supabaseResponse.
// De layout controleert bovendien of het meegegeven gebruikers-id overeenkomt
// met de werkelijke sessie, en valt anders terug op de database.
const HDR_USER = 'x-ngm-user'
const HDR_ROLE = 'x-ngm-role'
const HDR_MODULES = 'x-ngm-modules'
const HDR_NAAM = 'x-ngm-naam'
// "De tweede stap is voor deze gebruiker in orde" — gelezen door de route-guards
// (lib/twofa/server.ts), zodat die het niet nog eens in de databank opzoeken.
const HDR_TWEEDE_STAP = 'x-ngm-2fa'
// "<gebruiker>:<bedrijf of geen>" voor een werknemer: aan welk bedrijf hij vastzit. Zo leest geen enkele
// controle per record dat nog eens op (lib/bedrijven/weergave.ts), en kan zo'n lezing ook niet mislukken.
const HDR_VAST = 'x-ngm-vast'
// Op welke pagina van de klantapp iemand komt: zo kan de omlijsting (app/portal/layout.tsx) doorsturen
// vóór er iets getekend is. De pagina zelf controleert het recht nog altijd.
const HDR_PAD = 'x-ngm-pad'
const ONZE_HEADERS = [HDR_USER, HDR_ROLE, HDR_MODULES, HDR_NAAM, HDR_TWEEDE_STAP, HDR_VAST, HDR_PAD]
/** Op een 503 van hieronder: de vraag bereikte de route niet, opnieuw sturen is veilig. */
const HDR_HERKANSBAAR = 'x-ngm-herkansbaar'

// ── Nooit onbeperkt wachten ──────────────────────────────────────────────────
//
// Deze middleware draait vóór ELK verzoek. Blijft één databaselezing hangen,
// dan hangt daarmee de hele app — en kapt Vercel het af met een 504 waar de
// bezoeker alleen "This Routing Middleware has timed out" van ziet.
//
// Deze lezingen duren normaal één à twee milliseconden. Drie seconden is dus
// bijzonder ruim; wie daar overheen gaat, is stuk en niet traag.
const DB_TIJDSLIMIET_MS = 3000

/** Wacht hooguit `ms` op een belofte; daarna `terugval`. */
async function metTijdslimiet<T>(belofte: PromiseLike<T>, ms: number, terugval: T): Promise<T> {
  let klok: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve(belofte),
      new Promise<T>((los) => { klok = setTimeout(() => los(terugval), ms) }),
    ])
  } catch {
    // Een mislukte lezing behandelen we als "onbekend", net als een tijdsoverschrijding.
    return terugval
  } finally {
    if (klok) clearTimeout(klok)
  }
}

/**
 * Eén databaselezing: na 1,5 s zonder antwoord vertrekt een tweede, een
 * tijdelijke fout (geen verbinding, 5xx) wordt opnieuw gevraagd, na 5 s geven
 * we op. Zie lib/supabase/lezing-reserve.ts. Altijd met een functie die de
 * vraag maakt, zodat een tweede poging echt een nieuwe vraag is.
 */
function lees<T>(maak: () => PromiseLike<DbAntwoord<T>>): Promise<Lezing<T>> {
  return leesMetReserve<T>(maak, { meter: DRUKMETER })
}

// ── Niet bij elke klik opnieuw vragen (7 dec 2026) ───────────────────────────
//
// Eén pagina stelt al gauw tien vragen aan /api, en elke vraag liep hier langs
// user_roles en twofa_sessies: twintig lezingen voor één klik. Op 7 dec 2026
// was dat meer dan de helft van alle verkeer naar de databank, en toen die
// even traag werd, hield die stroom de drukte in stand. Nu onthoudt elke
// instantie het antwoord kort, enkel op de nagekeken gebruiker of sessie:
// - rol en medewerkersrij: 30 s (een nieuwe rol of op non-actief zetten geldt
//   dus binnen een halve minuut; "geen rij" maar 10 s);
// - de tweede stap: enkel als ze in orde is, hoogstens 30 s en nooit voorbij
//   het einde van die stap. "Nog niet gedaan" onthouden we nooit, zodat de app
//   meteen verdergaat zodra iemand de code invult.
const DRUKMETER = new Drukmeter()
const ONTHOUD_MS = 30_000
const ONTHOUD_LEEG_MS = 10_000
const rolCache = new KorteCache<{ role?: string } | null>()
const staffCache = new KorteCache<StaffRij | null>()
const stapCache = new KorteCache<SessieRij>()

type StaffRij = { active?: boolean; permissions?: unknown; name?: string | null; rol?: string | null; bedrijven?: unknown }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (t: string) => any }

async function leesRol(db: Db, userId: string): Promise<Lezing<{ role?: string }>> {
  const nu = Date.now()
  const al = rolCache.get(userId, nu)
  if (al) return { ok: true, data: al.w }
  const l = await lees<{ role?: string }>(() => db.from('user_roles').select('role').eq('user_id', userId).limit(1).maybeSingle())
  if (l.ok) rolCache.zet(userId, l.data, nu + (l.data ? ONTHOUD_MS : ONTHOUD_LEEG_MS))
  return l
}

async function leesStaff(db: Db, userId: string): Promise<Lezing<StaffRij>> {
  const nu = Date.now()
  const al = staffCache.get(userId, nu)
  if (al) return { ok: true, data: al.w }
  const l = await lees<StaffRij>(() => db.from('staff_members').select('active, permissions, name, rol, bedrijven').eq('auth_user_id', userId).maybeSingle())
  if (l.ok) staffCache.zet(userId, l.data, nu + (l.data ? ONTHOUD_MS : ONTHOUD_LEEG_MS))
  return l
}

async function leesStap(db: Db, sessionId: string, userId: string): Promise<Lezing<SessieRij>> {
  const nu = Date.now()
  const al = stapCache.get(sessionId, nu)
  if (al) return { ok: true, data: al.w }
  const l = await lees<SessieRij>(() => db.from('twofa_sessies').select('user_id, verloopt_op').eq('session_id', sessionId).maybeSingle())
  if (l.ok && l.data && sessieStatus(l.data, userId, nu) === 'ok') {
    stapCache.zet(sessionId, l.data, Math.min(nu + ONTHOUD_MS, Date.parse(l.data.verloopt_op)))
  }
  return l
}

/**
 * Antwoord wanneer we de rechten niet kunnen ophalen.
 *
 * Bewust GEEN doorlaten: zonder rol weten we niet of iemand admin is, en dan
 * hoort de deur dicht te blijven. Ook bewust geen omleiding naar /login — dat
 * zou lijken alsof je uitgelogd bent terwijl je sessie prima in orde is. Een
 * eerlijke 503 met "probeer opnieuw" is duidelijker en zelfherstellend.
 */
function databankOnbereikbaar(path: string, waarom: string): NextResponse {
  // Eén regel in de logboeken van Vercel (zonder gebruiker), zodat we kunnen
  // tellen hoe vaak dit nog gebeurt en waar het blijft hangen.
  console.warn(`[databank-503] ${waarom} ${path.slice(0, 80)}`)
  if (path.startsWith('/api/')) {
    // x-ngm-herkansbaar: de vraag kwam nooit bij de route, dus de browser mag
    // ze stil opnieuw sturen (lib/snel-laden.ts), ook een POST.
    return NextResponse.json(
      { error: 'De databank reageert even niet. Probeer het zo opnieuw.', code: 'databank_tijdelijk' },
      { status: 503, headers: { 'Retry-After': '5', [HDR_HERKANSBAAR]: '1' } },
    )
  }
  return new NextResponse(
    `<!doctype html><html lang="nl"><head><meta charset="utf-8">
     <meta name="viewport" content="width=device-width,initial-scale=1">
     <meta http-equiv="refresh" content="6">
     <title>Even geen verbinding</title>
     <style>
       body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#fafafa;color:#0f0f0f;
            display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1.5rem}
       .k{background:#fff;border:1px solid #e0e0e0;border-radius:8px;padding:2rem;max-width:26rem;text-align:center}
       h1{font-size:1.125rem;margin:0 0 .5rem}
       p{color:#4b4b4b;font-size:.9rem;line-height:1.5;margin:0 0 1.25rem}
       a{display:inline-block;background:#0f0f0f;color:#fff;text-decoration:none;font-weight:500;
         font-size:.875rem;padding:.6rem 1.1rem;border-radius:6px}
     </style></head><body><div class="k">
       <h1>Even geen verbinding met de databank</h1>
       <p>Je bent nog gewoon ingelogd. De pagina probeert het over enkele seconden vanzelf opnieuw.</p>
       <a href="${path.replace(/"/g, '&quot;')}">Opnieuw proberen</a>
     </div></body></html>`,
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '5', [HDR_HERKANSBAAR]: '1' } },
  )
}

/**
 * Voor een herkende gebruiker neemt elke uitgang (ook een 503, een weigering of een omleiding) de
 * cookies mee die Supabase in dit verzoek vernieuwde. Anders houdt de browser een token die net
 * vervangen is. Niet herkend: niets kopiëren, want dan zijn het hoogstens cookies die de sessie wissen,
 * en een tweede tabblad kan ze net op hetzelfde moment vernieuwd hebben.
 */
export async function updateSession(request: NextRequest) {
  const vernieuwd: { cookies: (() => NextResponse) | null } = { cookies: null }
  const antwoord = await bepaalAntwoord(request, vernieuwd)
  return vernieuwd.cookies ? copyAuthCookies(vernieuwd.cookies(), antwoord) : antwoord
}

async function bepaalAntwoord(request: NextRequest, vernieuwd: { cookies: (() => NextResponse) | null }): Promise<NextResponse> {
  /**
   * Zonder deze twee waarden gooit createServerClient hieronder, klapt de hele
   * middleware, en toont Vercel een kale 500 met MIDDLEWARE_INVOCATION_FAILED.
   * Daar staat niet in wát er ontbreekt, dus dan zoek je lang.
   *
   * We blokkeren bewust alles: de middleware is de toegangspoort, en zonder
   * Supabase kunnen we niemand herkennen. Doorlaten zou iedereen binnenlaten.
   *
   * LET OP bij het instellen: NEXT_PUBLIC_-waarden worden tijdens de BUILD in
   * de code gebakken. Ze in Vercel invullen is niet genoeg — er moet daarna
   * opnieuw gedeployd worden.
   */
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const ontbreekt = [
      !process.env.NEXT_PUBLIC_SUPABASE_URL ? 'NEXT_PUBLIC_SUPABASE_URL' : null,
      !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ? 'NEXT_PUBLIC_SUPABASE_ANON_KEY' : null,
    ].filter(Boolean).join(' en ')
    return new NextResponse(
      `Deze omgeving is niet volledig ingesteld: ${ontbreekt} ontbreekt.\n\n` +
      'Zet die in Vercel bij Settings → Environment Variables en deploy daarna opnieuw. ' +
      'Een NEXT_PUBLIC_-waarde wordt tijdens de build ingebakken, dus enkel invullen volstaat niet.',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    )
  }

  let supabaseResponse = NextResponse.next({ request })
  /** Zoals de browser ze meestuurde. */
  const beginCookies = request.cookies.getAll()
  /** Bij een storing gooit auth-js de sessie weg: die client stoppen en de cookies terug zoals ze binnenkwamen. */
  const cookiesTerug = () => {
    client.stop()
    for (const { name } of request.cookies.getAll()) request.cookies.delete(name)
    for (const { name, value } of beginCookies) request.cookies.set(name, value)
    supabaseResponse = NextResponse.next({ request })
  }
  /** Gebruiker wiens tweede stap hier vastgesteld werd (→ header voor de guards). */
  let tweedeStapVoor: string | null = null
  /** Het vaste bedrijf van deze werknemer (→ header voor de controles per record). */
  let vastVoorHeader: string | null = null

  /**
   * De enige manier waarop een verzoek deze middleware levend verlaat.
   *
   * Bouwt een verse doorloop-response waarin onze eigen headers eerst worden
   * WEGGEGOOID (wat de bezoeker ook meestuurde) en daarna eventueel opnieuw
   * gezet met wat wij zelf hebben vastgesteld. Gebruik dit overal in plaats van
   * `return supabaseResponse`: zo kan een meegestuurde `x-ngm-role: admin`
   * nooit bij de layout aankomen.
   */
  const doorgeven = (identiteit?: { userId: string; role: string; modules?: string[]; naam?: string | null }) => {
    const headers = new Headers(request.headers)
    for (const h of ONZE_HEADERS) headers.delete(h)
    if (tweedeStapVoor) headers.set(HDR_TWEEDE_STAP, tweedeStapVoor)
    if (vastVoorHeader) headers.set(HDR_VAST, vastVoorHeader)
    if (request.nextUrl.pathname.startsWith('/portal')) headers.set(HDR_PAD, `${request.nextUrl.pathname}${request.nextUrl.search}`.slice(0, 300))
    if (identiteit) {
      headers.set(HDR_USER, identiteit.userId)
      headers.set(HDR_ROLE, identiteit.role)
      if (identiteit.modules) headers.set(HDR_MODULES, JSON.stringify(identiteit.modules))
      // De naam van de werknemer komt uit de rij die we hier tóch al lazen, dus
      // de shell hoeft er geen tweede opzoeking voor te doen. Headers dragen
      // enkel latin-1; een accent zou de hele response laten klappen, vandaar
      // percent-codering (de layout decodeert weer).
      if (identiteit.naam) headers.set(HDR_NAAM, encodeURIComponent(identiteit.naam))
    }
    // De cookies van supabaseResponse (o.a. een vernieuwd auth-token) moeten
    // mee — zie copyAuthCookies hierboven voor waarom dat niet vanzelf gaat.
    return copyAuthCookies(supabaseResponse, NextResponse.next({ request: { headers } }))
  }

  const maakClient = () => {
    const volg = volgVernieuwing()
    let gestopt = false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const supabase = createServerClient<any>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setAll(cookiesToSet: any[]) {
          if (gestopt) return // een afgedankte client schrijft niets meer
          cookiesToSet.forEach(({ name, value }: { name: string; value: string }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }: { name: string; value: string; options?: unknown }) =>
            supabaseResponse.cookies.set(name, value, options as Parameters<typeof supabaseResponse.cookies.set>[2])
          )
        },
      },
      cookieOptions: COOKIE_OPTIES,
      global: { fetch: volg.fetch },
    })
    return { supabase, vernieuwd: volg.status, stop: () => { gestopt = true; volg.stop() } }
  }
  let client = maakClient()

  /**
   * Wie is dit? Via getClaims(), NIET via getUser().
   *
   * getUser() belt bij ELK verzoek naar de Auth-server van Supabase om de token
   * te laten nakijken. Dat is een netwerkoproep per paginabezoek, per API-call
   * én per vooruit opgehaalde link — tienduizenden per week. Wordt die server
   * even traag, dan hangt deze middleware, en dan is de HELE app onbereikbaar
   * (504 MIDDLEWARE_INVOCATION_TIMEOUT).
   *
   * Dit project ondertekent zijn tokens met ES256 (asymmetrisch, na te kijken
   * op /auth/v1/.well-known/jwks.json). Daardoor controleert getClaims() de
   * handtekening LOKAAL met WebCrypto; de publieke sleutel wordt gecachet.
   * Even veilig — een token vervalsen kan niet zonder de private sleutel —
   * maar zonder de afhankelijkheid van een externe dienst per verzoek.
   *
   * Eén verschil om te weten: een token blijft geldig tot het verloopt (een
   * uur). Zet je iemand middenin dat uur op non-actief, dan verliest die de
   * toegang niet via de token maar via de rol- en staff-controle hieronder —
   * die leest wél live uit de databank.
   */
  const path = request.nextUrl.pathname
  if (verdoktPad(path)) return new NextResponse(null, { status: 404 })
  // Schrijven met de cookies van de app mag enkel vanaf onze eigen pagina's, niet vanaf een andere site
  // (ook geen ander subdomein). Publieke links, webhooks, crons en de laptop-agent hebben hun eigen controle.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && /^\/api\/(admin|portal|team|kantoor|partner)(\/|$)/.test(path) && vreemdeOorsprong(request.headers)) {
    return NextResponse.json({ error: 'Ongeldige herkomst.' }, { status: 403 })
  }

  type Wie = { id: string; email?: string }
  /**
   * `null` = niet ingelogd (een geldig antwoord).
   * `'onbekend'` = we kónden het niet vaststellen. Dat is iets ánders dan
   * uitgelogd: iemand met een prima sessie mag daar niet om buitengezet worden.
   */
  let vastgesteld: Wie | null | 'onbekend' = 'onbekend'
  /** De Supabase-sessie (session_id in de JWT) — daaraan hangt de tweede stap. */
  let sessionId: string | null = null
  /** Het technische account van een laptop (Remote control) mag nooit in het portaal. */
  let laptopAccount = false
  /** De token vernieuwen lukte niet door een storing bij Auth, ook niet bij de tweede poging. */
  let authStoring = false
  try {
    // getClaims kan gooien (bv. als de publieke sleutel niet opgehaald raakt).
    // Ongevangen zou dat de hele middleware laten klappen — een 500 op élke
    // pagina. Vandaar dit vangnet, mét tijdslimiet.
    const vraag = () => metTijdslimiet(
      client.supabase.auth.getClaims(),
      DB_TIJDSLIMIET_MS,
      null as Awaited<ReturnType<typeof client.supabase.auth.getClaims>> | null,
    )
    let res = await vraag()
    // Een storing (of twee vragen die tegelijk dezelfde token vernieuwden) is niet "uitgelogd": even
    // wachten en nog één keer (niet als Auth zelf zegt dat het te druk is). Lukt het dan nog niet, dan
    // weten we het niet, en heeft navragen hieronder ook geen zin: dat vraagt eerst dezelfde vernieuwing.
    if (isAuthStoring(client.vernieuwd()) && client.vernieuwd() !== 429) {
      cookiesTerug()
      await new Promise((r) => setTimeout(r, 250))
      client = maakClient()
      res = await vraag()
    }
    authStoring = isAuthStoring(client.vernieuwd())
    if (authStoring) cookiesTerug()
    // Vernieuwen lukte, maar de handtekening kon niet nagekeken worden: hieronder navragen.
    if (authStoring || (res && !res.data && isTijdelijkeAuthFout(res.error))) res = null
    if (res) {
      const sub = res.data?.claims?.sub
      vastgesteld = sub ? { id: sub as string, email: res.data?.claims?.email as string | undefined } : null
      const appMeta = (res.data?.claims as { app_metadata?: { rol?: unknown } } | undefined)?.app_metadata
      laptopAccount = appMeta?.rol === 'remote_apparaat'
      const sid = (res.data?.claims as { session_id?: unknown } | undefined)?.session_id
      sessionId = typeof sid === 'string' ? sid : null
    }
  } catch {
    vastgesteld = 'onbekend'
  }

  // Lukte de lokale controle niet, probeer dan alsnog de oude weg (navraag bij
  // de Auth-server). Zo blijft een hapering in de sleutelcache onzichtbaar.
  if (vastgesteld === 'onbekend' && !authStoring) {
    try {
      const res = await metTijdslimiet(
        client.supabase.auth.getUser(),
        DB_TIJDSLIMIET_MS,
        null as Awaited<ReturnType<typeof client.supabase.auth.getUser>> | null,
      )
      if (isAuthStoring(client.vernieuwd())) cookiesTerug()
      else if (res && (res.data.user || !isTijdelijkeAuthFout(res.error))) vastgesteld = res.data.user ? { id: res.data.user.id, email: res.data.user.email } : null
      if (res?.data.user) laptopAccount = (res.data.user.app_metadata as { rol?: unknown } | undefined)?.rol === 'remote_apparaat'
      // getUser heeft de token net gecontroleerd; het session_id eruit lezen is veilig.
      if (vastgesteld) sessionId = sessieIdUitToken((await client.supabase.auth.getSession()).data.session?.access_token)
    } catch {
      vastgesteld = 'onbekend'
    }
  }

  // Allebei mislukt: eerlijk zeggen dat het even niet lukt. Publieke paden
  // mogen gewoon door — die hebben geen identiteit nodig. Lukte het vernieuwen wel, dan gaan de nieuwe
  // cookies mee: de browser houdt anders een token die net vervangen is.
  if (vastgesteld === 'onbekend' && client.vernieuwd() === 200) vernieuwd.cookies = () => supabaseResponse
  if (vastgesteld === 'onbekend' && (path === '/' || /^\/(api\/)?(admin|portal|partner|team|kantoor)(\/|$)/.test(path))) {
    return databankOnbereikbaar(path, 'inloggen')
  }
  // Vanaf hier vast (const), zodat het ook binnen de lezingen hieronder klopt.
  /**
   * Remote control (13 dec 2026): elke gekoppelde laptop heeft een eigen
   * technisch account. De agent gebruikt het enkel met een Bearer-token naar
   * /api/remote; wie er toch mee inlogt in de browser, krijgt nergens toegang
   * en wordt meteen uitgelogd (de cookies van Supabase gaan weg).
   */
  if (laptopAccount) {
    const weg = path.startsWith('/api/')
      ? NextResponse.json({ error: 'Dit account is van een laptop en kan niet inloggen in het portaal.' }, { status: 403 })
      : new NextResponse('Dit account is van een laptop (Remote control) en kan niet inloggen in het portaal.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    for (const c of request.cookies.getAll()) if (c.name.startsWith('sb-')) weg.cookies.set(c.name, '', { maxAge: 0, path: '/' })
    return weg
  }

  const user: Wie | null = vastgesteld === 'onbekend' ? null : vastgesteld
  if (user) vernieuwd.cookies = () => supabaseResponse

  /** De 2FA-rij van deze sessie (twofa_sessies) — één opzoeking op de primaire sleutel. */
  const leesTweedeStap = (db: { from: (t: string) => any }): Promise<Lezing<SessieRij>> => // eslint-disable-line @typescript-eslint/no-explicit-any
    sessionId && user
      ? leesStap(db, sessionId, user.id)
      : Promise.resolve({ ok: true as const, data: null })

  // Uitgeschakelde features (lib/features.ts) centraal dichtzetten — voor
  // IEDEREEN, ook admin, zodat een verborgen module ook niet via een directe URL
  // bereikbaar is. De code blijft bestaan; enkel de toegang is geblokkeerd.
  if (isDisabledPath(path)) {
    if (path.startsWith('/api/')) return NextResponse.json({ error: 'Niet beschikbaar' }, { status: 404 })
    // Naar de startpagina: die kiest per rol het juiste portaal (admin, portaal,
    // Kantoor). Rechtstreeks naar /admin sturen zette niet-admins in een lus.
    return NextResponse.redirect(new URL(user ? '/' : '/login', request.url))
  }

  // Een tabblad dat iemand anders opende, schrijft nooit onder de naam van wie er nu ingelogd is (WIE_HEADER).
  if (user && (path.startsWith('/api/admin/') || path.startsWith('/api/portal/')) && request.method !== 'GET' && request.method !== 'HEAD') {
    const geopendVoor = request.headers.get(WIE_HEADER)
    if (geopendVoor && geopendVoor !== user.id) return NextResponse.json({ error: WIE_FOUT, code: 'andere_gebruiker' }, { status: 403 })
  }

  // Admin-API's: werknemers centraal per module afschermen (de route-guards
  // controleren identiteit; dit is de module-laag). Admin passeert altijd.
  if (path.startsWith('/api/admin')) {
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const db = roleReader(client.supabase)
    // Rol en 2FA-sessie tegelijk opvragen (geen extra wachttijd).
    const [rol, stap] = await Promise.all([
      leesRol(db, user.id),
      leesTweedeStap(db),
    ])
    if (!rol.ok || !stap.ok) return databankOnbereikbaar(path, 'rol/2fa (api)')
    const roleData = rol.data

    // Interne accounts moeten óók de tweestapsverificatie hebben doorlopen —
    // anders zou een geldig wachtwoord alleen al volstaan voor de API's. De
    // bron is twofa_sessies (per Supabase-sessie, server-side intrekbaar).
    const twoFaOk = sessieStatus(stap.data, user.id, Date.now()) !== 'nodig'
    if (twoFaOk) tweedeStapVoor = user.id
    // Bij twijfel de code vragen: een tijdsoverschrijding mag nooit een
    // vrijstelling opleveren.
    const codeVerplicht = async () => {
      const verplicht = await metTijdslimiet(twoFactorRequired(db, user.id), DB_TIJDSLIMIET_MS, true)
      if (!verplicht) tweedeStapVoor = user.id
      return verplicht
    }

    if (roleData?.role === 'admin') {
      // Een account kan van de code vrijgesteld zijn (login_settings). We vragen
      // dat pas op als de code ontbreekt, zodat de normale weg geen extra
      // databasebevraging kost.
      if (!twoFaOk && await codeVerplicht()) {
        return NextResponse.json({ error: 'Verificatie vereist', code: '2fa_required' }, { status: 401 })
      }
      // Centrale instellingen: een globaal verborgen tabblad is ook voor een
      // hoofdbeheerder dicht (de weg terug loopt via Instellingen, dat zelf
      // nooit verborgen kan zijn). Mislukt de lezing → standaard = alles open.
      // Een gedeeld endpoint (SHARED_API) blijft werken zolang één van zijn modules aan staat.
      const apiModules = modulesForApiPath(path)
      if (apiModules && !path.startsWith('/api/admin/instellingen')) {
        const inst = await leesInstellingenEdge(db)
        if (!apiModules.some((m) => moduleBeschikbaar(inst, { rol: 'hoofdbeheerder', modules: null }, m))) {
          return NextResponse.json({ error: 'Deze module is verborgen. Zet ze weer aan via Instellingen → Tabbladen en modules.', code: 'module_verborgen' }, { status: 403 })
        }
      }
      // De rol meegeven: zo zoekt de route-guard (getUserRole) ze niet nog eens op.
      // Veilig om dezelfde reden als bij de pagina's: doorgeven() gooit wat de
      // bezoeker zelf meestuurde altijd eerst weg.
      return doorgeven({ userId: user.id, role: 'admin' })
    }

    // Geen admin → enkel actieve werknemers, binnen hun modules.
    const staffLezing = await leesStaff(db, user.id)
    if (!staffLezing.ok) return databankOnbereikbaar(path, 'medewerker')
    const staff = staffLezing.data
    const activeStaff = !!staff && staff.active !== false
    if (!activeStaff) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!twoFaOk && await codeVerplicht()) {
      return NextResponse.json({ error: 'Verificatie vereist', code: '2fa_required' }, { status: 401 })
    }
    if (isStaffApiDenied(path)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const vast = vastBedrijf(staff!.bedrijven)
    vastVoorHeader = `${user.id}:${vast ?? 'geen'}`
    if (padVanAnderBedrijf(path, vast)) return NextResponse.json({ error: 'Dit hoort bij het andere bedrijf.' }, { status: 403 })
    if (STAFF_API_WHITELIST.some((p) => path === p || path.startsWith(p + '?'))) return doorgeven()
    const perms = Array.isArray(staff!.permissions) ? (staff!.permissions as string[]) : []
    // Toegang tot een dashboard = alle acties in dat dashboard. Gedeelde endpoints
    // geven meerdere modules; de werknemer passeert met één ervan. Ongemapte
    // admin-API's blijven dicht (default-deny).
    const persoon: Persoon = { rol: rolVanStaff(staff!.rol), modules: perms }
    // Instellingen-API: enkel wie de instellingen mag beheren (beheerder via de
    // rechtenmatrix). Persoonlijke voorkeuren mag elke interne gebruiker zetten.
    if (path.startsWith('/api/admin/instellingen')) {
      if (path.startsWith('/api/admin/instellingen/voorkeuren')) return doorgeven()
      const inst = await leesInstellingenEdge(db)
      if (!moduleBeschikbaar(inst, persoon, MODULE_INSTELLINGEN_KEY) || !magActie(inst, persoon, MODULE_INSTELLINGEN_KEY, 'instellingen')) {
        return NextResponse.json({ error: 'Geen toegang tot de instellingen' }, { status: 403 })
      }
      return doorgeven()
    }
    const allowedModules = modulesForApiPath(path)
    if (!allowedModules || !allowedModules.some((m) => canSeeModule(perms, m))) {
      return NextResponse.json({ error: 'Geen toegang tot deze module' }, { status: 403 })
    }
    // Centrale instellingen: globale zichtbaarheid, toegang per rol én de actie
    // (bekijken/toevoegen/aanpassen/verwijderen/exporteren) per rol — op de
    // backend, zodat een verborgen knop nooit de enige drempel is.
    const actie = actieVoorMethode(request.method, path)
    const inst = await leesInstellingenEdge(db)
    const toegestaan = allowedModules.some((m) => canSeeModule(perms, m) && moduleBeschikbaar(inst, persoon, m) && magActie(inst, persoon, m, actie))
    if (!toegestaan) {
      const werkwoord: Record<string, string> = { toevoegen: 'toevoegen', aanpassen: 'aanpassen', verwijderen: 'verwijderen', exporteren: 'exporteren', goedkeuren: 'goedkeuren', instellingen: 'instellen' }
      const fout = actie === 'bekijken' ? 'Deze module is voor jouw rol niet beschikbaar' : `Jouw rol mag hier niet ${werkwoord[actie] ?? actie}`
      return NextResponse.json({ error: fout, code: 'geen_recht' }, { status: 403 })
    }
    return doorgeven()
  }

  // Public routes
  if (
    path === '/login' ||
    path === '/login/verify' ||   // stap 2 van het inloggen (eigen controle in de pagina)
    path === '/login/wachtwoord' ||   // wachtwoord kiezen na een uitnodiging (eenmalige token in de link)
    path === '/' ||
    path.startsWith('/sign/') ||
    path.startsWith('/offerte/') ||   // publieke offertes (token in de link, eigen controle in de pagina)
    path.startsWith('/factuur/') ||   // factuur uit de factuurmail: bekijken, downloaden, betalen (persoonlijke link, eigen controle)
    path.startsWith('/rapport/') ||   // auditrapport van NextGenSolutions: kiezen en tekenen (persoonlijke link, eigen controle)
    path.startsWith('/shoot/') ||   // shootplan: bekijken door wie de mail kreeg (persoonlijke link, eigen controle)
    path.startsWith('/document/') ||   // algemene contracten: bekijken en tekenen door de andere partij (persoonlijke link, eigen controle)
    path.startsWith('/welkom/') ||   // klantaccount activeren: zelf een wachtwoord kiezen (token in de link, eigen controle in de API)
    path.startsWith('/f/') ||     // publieke formulieren (token in de link, eigen controle in de pagina)
    path === '/boeken' || path.startsWith('/boeken/') ||   // klanten boeken zelf een meeting (eigen controles in de API)
    path.startsWith('/afspraak/') ||   // afspraak aanvragen via de mail uit de bellijst (persoonlijke link, eigen controle in de API)
    path === '/nieuwsbrief/afmelden' ||   // afmelden voor de nieuwsbrief (ondertekende link per e-mailadres)
    path.startsWith('/_next') ||
    path.startsWith('/api') ||
    // Ontdekkingspaden moeten een EERLIJK antwoord geven, niet een omleiding.
    // Claude zoekt hier de OAuth-gegevens van de MCP-connector. Kreeg het een
    // 307 naar /login, dan las het onze inlogpagina als een kapotte
    // "sign-in service" — vandaar die registratiefout. Laten passeren betekent
    // hier een nette 404, en dat is precies wat "geen OAuth" hoort te zeggen.
    path.startsWith('/.well-known/') ||
    path === '/favicon.ico'
  ) {
    return doorgeven()
  }

  // Not logged in → redirect to login
  if (!user) {
    // Niet weten is iets anders dan niet ingelogd (bv. het losse timervenster of Remote control).
    if (vastgesteld === 'onbekend') return databankOnbereikbaar(path, 'inloggen')
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    // Met de vraag achter het adres erbij: een link uit een mail (?tab=…&rapport=…) opent zo na het inloggen nog juist.
    url.search = ''
    url.searchParams.set('redirect', path + request.nextUrl.search)
    return NextResponse.redirect(url)
  }

  // Fetch role (via service-role — zie roleReader hierboven)
  const db = roleReader(client.supabase)
  const rolLezing = await leesRol(db, user.id)
  // Geen rol kunnen lezen = niet weten of iemand admin is. Dan de deur dicht
  // houden en dat eerlijk zeggen, in plaats van 25 seconden blijven hangen.
  if (!rolLezing.ok) return databankOnbereikbaar(path, 'rol')

  let role = rolLezing.data?.role as string | undefined

  // staff_members = bron van waarheid voor werknemers. Het app_role-enum bevat
  // mogelijk (nog) geen 'employee', waardoor de rol-rij kan ontbreken; een
  // actieve staff-rij maakt de gebruiker sowieso werknemer. Enkel opzoeken als
  // de rol geen bekende non-employee is (bespaart een query voor admin/klant/partner).
  let staff: { active?: boolean; permissions?: string[]; name?: string | null; rol?: string | null; bedrijven?: unknown } | null = null
  if (role !== 'admin' && role !== 'client' && role !== 'freelancer') {
    const staffLezing = await leesStaff(db, user.id)
    if (!staffLezing.ok) return databankOnbereikbaar(path, 'medewerker')
    staff = staffLezing.data as { active?: boolean; permissions?: string[]; name?: string | null; rol?: string | null; bedrijven?: unknown } | null
    if (staff && staff.active !== false) {
      role = 'employee'
      vastVoorHeader = `${user.id}:${vastBedrijf(staff.bedrijven) ?? 'geen'}`
    }
  }

  // Interne accounts (admin + werknemer): tweestapsverificatie verplicht, ook
  // in het Kantoor en in Mijn werk (/team). Klanten en partners loggen gewoon met wachtwoord in.
  if ((role === 'admin' || role === 'employee') && (path.startsWith('/admin') || path.startsWith('/kantoor') || path.startsWith('/remote/') || path.startsWith('/team'))) {
    const stap = await leesTweedeStap(db)
    if (!stap.ok) return databankOnbereikbaar(path, '2fa')
    const status = sessieStatus(stap.data, user.id, Date.now())
    // Door een admin (tijdelijk) vrijgesteld? Dan volstaat e-mail + wachtwoord.
    // Anders is de app-code verplicht (of eerst een app koppelen) — zie
    // twoFactorRequired(). Enkel opvragen als de sessie de stap nog niet deed.
    const verplicht = status === 'nodig' ? await metTijdslimiet(twoFactorRequired(db, user.id), DB_TIJDSLIMIET_MS, true) : false
    const actie = tweedeStapActie(status, verplicht)
    if (actie === 'door') tweedeStapVoor = user.id
    if (actie === 'verificatie') {
      const url = request.nextUrl.clone()
      url.pathname = '/login/verify'
      url.search = ''
      url.searchParams.set('redirect', path + request.nextUrl.search)
      // BELANGRIJK: een verse NextResponse.redirect() gooit de cookies weg die
      // Supabase op supabaseResponse zette bij een tokenvernieuwing. Zonder die
      // cookies raakt de sessie verlopen en beland je in een inlog-lus. Daarom
      // kopiëren we ze mee.
      return copyAuthCookies(supabaseResponse, NextResponse.redirect(url))
    }
  }

  /**
   * Het Kantoor: toegankelijk voor ons eigen team én voor partners van
   * samenwerkende bedrijven. Partners hebben geen rol in user_roles — hun
   * toegang blijkt uit een actieve rij in kantoor_leden. Die controle staat
   * hier zodat een partner nooit ergens anders in de app terechtkomt.
   */
  if (path.startsWith('/kantoor')) {
    if (role === 'admin' || role === 'employee') return doorgeven({ userId: user.id, role })
    const lidLezing = await lees<{ id: string }>(() => db.from('kantoor_leden').select('id')
        .eq('auth_user_id', user.id).eq('actief', true).limit(1).maybeSingle(),
    )
    if (!lidLezing.ok) return databankOnbereikbaar(path, 'lid')
    if (lidLezing.data) return doorgeven()
    // Geen lidmaatschap op gebruikers-id? Dan kan de uitnodiging nog op het
    // e-mailadres staan (account net aangemaakt, koppeling nog niet gelegd).
    const mail = user.email
    const opEmail = mail
      ? await lees<{ id: string }>(() => db.from('kantoor_leden').select('id')
            .eq('email', mail).is('auth_user_id', null).eq('actief', true).limit(1).maybeSingle(),
        )
      : { ok: true as const, data: null }
    if (!opEmail.ok) return databankOnbereikbaar(path, 'lid')
    if (opEmail.data) return doorgeven()
    return NextResponse.redirect(new URL('/login', request.url))
  }

  /**
   * De werknemersomgeving (/team): enkel voor medewerkers uit Personeel met
   * een actieve, niet-geblokkeerde login. Zij hebben geen rol in user_roles en
   * komen nooit in /admin. De koppeling kan bij een verse uitnodiging nog op
   * e-mailadres staan; de pagina legt die dan zelf (lib/personeel/server.ts).
   */
  if (path.startsWith('/team')) {
    // Als werknemer op non-actief gezet of vertrokken: dan ook geen Mijn werk meer.
    if (staff && staff.active === false) return NextResponse.redirect(new URL('/login?reden=geen_toegang', request.url))
    const lidLezing = await lees<{ actief?: boolean; account_status?: string }>(() =>
      db.from('personeel').select('actief, account_status').eq('auth_user_id', user.id).limit(1).maybeSingle(),
    )
    if (!lidLezing.ok) return databankOnbereikbaar(path, 'lid')
    let lid = lidLezing.data
    const mail = user.email
    if (!lid && mail && magOpEmailKoppelen(role)) {
      const opEmail = await lees<{ email?: string | null; actief?: boolean; account_status?: string }[]>(() =>
        db.from('personeel').select('email, actief, account_status').ilike('email', ilikeExact(mail)).is('auth_user_id', null).limit(20),
      )
      if (!opEmail.ok) return databankOnbereikbaar(path, 'lid')
      lid = enigeOpEmail(opEmail.data, mail)
    }
    if (lid && lid.actief !== false && lid.account_status !== 'geblokkeerd') return doorgeven()
    return NextResponse.redirect(new URL('/login?reden=geen_toegang', request.url))
  }

  // Role-based routing
  if (path.startsWith('/admin')) {
    // Admin = volledige toegang. Werknemer = enkel toegestane modules.
    // Daarbovenop de centrale instellingen: een globaal verborgen tabblad is
    // voor niemand bereikbaar (ook niet via de URL); per rol geldt de matrix.
    const paginaModule = path.startsWith('/admin/instellingen') ? MODULE_INSTELLINGEN_KEY
      : path.startsWith('/admin/werknemers') ? MODULE_WERKNEMERS_KEY
      : pathToModule(path)
    if (role === 'admin') {
      if (paginaModule && paginaModule !== MODULE_INSTELLINGEN_KEY) {
        const inst = await leesInstellingenEdge(db)
        if (!moduleBeschikbaar(inst, { rol: 'hoofdbeheerder', modules: null }, paginaModule)) {
          return NextResponse.redirect(new URL('/admin/instellingen?tab=modules&verborgen=' + encodeURIComponent(paginaModule), request.url))
        }
      }
    } else if (role === 'employee') {
      // Inactieve werknemer → geen toegang.
      if (staff && staff.active === false) {
        return NextResponse.redirect(new URL('/login', request.url))
      }
      // Werknemersbeheer is altijd admin-only.
      if (path.startsWith('/admin/werknemers')) {
        return NextResponse.redirect(new URL('/admin', request.url))
      }
      const perms = Array.isArray(staff?.permissions) ? (staff!.permissions as string[]) : []
      const persoon: Persoon = { rol: rolVanStaff(staff?.rol), modules: perms }
      if (paginaModule === MODULE_INSTELLINGEN_KEY) {
        const inst = await leesInstellingenEdge(db)
        if (!moduleBeschikbaar(inst, persoon, MODULE_INSTELLINGEN_KEY) || !magActie(inst, persoon, MODULE_INSTELLINGEN_KEY, 'instellingen')) {
          return NextResponse.redirect(new URL('/admin', request.url))
        }
      } else if (paginaModule) {
        // Gedeelde pagina's (bv. de Meeting Inplanner voor Verkoop): één module volstaat.
        const paginaModules = modulesForPagePath(path) ?? [paginaModule]
        if (!paginaModules.some((m) => canSeeModule(perms, m))) {
          return NextResponse.redirect(new URL('/admin', request.url))
        }
        const inst = await leesInstellingenEdge(db)
        if (!paginaModules.some((m) => canSeeModule(perms, m) && moduleBeschikbaar(inst, persoon, m))) {
          return NextResponse.redirect(new URL('/admin', request.url))
        }
      }
    } else {
      // Ingelogd, maar dit is niet zijn omgeving (bv. een klant met een link naar /admin): de startpagina kiest de juiste.
      // Naar /login sturen liet wie net inlogde via zo'n link op een draaiende knop zitten.
      return NextResponse.redirect(new URL('/', request.url))
    }
  }
  if (path.startsWith('/portal') && role !== 'client') {
    return NextResponse.redirect(new URL('/', request.url))
  }

  // Klantportaal: tweestapsverificatie is vrijwillig. Wie zelf een app activeerde,
  // moet in elke sessie eerst de code (of een herstelcode) geven. Zonder app blijft
  // het inloggen ongewijzigd. Dezelfde controle zit ook in resolvePortalSession
  // (portaal-API's) en in de RLS (policy clients_na_tweede_stap).
  if (path.startsWith('/portal')) {
    const [app, stap] = await Promise.all([
      lees<{ actief?: boolean }>(() => db.from('user_totp').select('actief').eq('user_id', user.id).maybeSingle()),
      leesTweedeStap(db),
    ])
    if (!app.ok || !stap.ok) return databankOnbereikbaar(path, '2fa klant')
    const actie = klantStapActie(!!app.data?.actief, sessieStatus(stap.data, user.id, Date.now()))
    if (actie === 'verificatie') {
      const url = request.nextUrl.clone()
      url.pathname = '/login/verify'
      url.search = ''
      url.searchParams.set('redirect', path + request.nextUrl.search)
      return copyAuthCookies(supabaseResponse, NextResponse.redirect(url))
    }
    tweedeStapVoor = user.id
  }
  if (path.startsWith('/partner') && role !== 'freelancer') {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // Rol en modules meegeven aan de layout, zodat die ze niet opnieuw hoeft op
  // te zoeken. Enkel voor interne accounts: alleen de adminshell leest ze.
  if (role === 'admin' || role === 'employee') {
    return doorgeven({
      userId: user.id,
      role,
      modules: role === 'employee' && Array.isArray(staff?.permissions)
        ? (staff!.permissions as string[])
        : undefined,
      naam: staff?.name ?? null,
    })
  }

  return doorgeven()
}
