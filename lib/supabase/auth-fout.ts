import type { SupabaseClient, User } from '@supabase/supabase-js'

/**
 * Een antwoord van de Auth-server dat niets zegt over de sessie zelf: geen verbinding (0), te druk
 * (429, 5xx), of twee vragen die tegelijk dezelfde verlopen token wilden vernieuwen (409). auth-js
 * gooit de sessie dan soms weg, en dan was je zomaar uitgelogd. De middleware zet de cookies terug
 * en probeert opnieuw. Edge-veilig, enkel types geïmporteerd.
 */
export function isAuthStoring(status: unknown): boolean {
  return typeof status === 'number' && (status === 0 || status === 409 || status === 429 || status >= 500)
}

/** Is dit de vraag waarmee auth-js een verlopen sessie vernieuwt? (Niet: inloggen met een wachtwoord.) */
function isVernieuwing(input: RequestInfo | URL): boolean {
  const adres = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return adres.includes('/auth/v1/token') && adres.includes('grant_type=refresh_token')
}

/**
 * Een fetch voor één Supabase-client op de server die onthoudt wat Auth antwoordde op het vernieuwen van
 * de sessie (0 = geen verbinding, null = niet gevraagd). De client vernieuwt al bij het aanmaken en geeft
 * die fout nergens terug: daarna zegt hij gewoon "geen sessie". Na `stop` vraagt hij niets meer.
 */
export function volgVernieuwing(): { fetch: typeof fetch; status: () => number | null; stop: () => void } {
  let status: number | null = null
  let gestopt = false
  return {
    status: () => status,
    stop: () => { gestopt = true },
    fetch: async (input, init) => {
      if (!isVernieuwing(input)) return fetch(input, init)
      // auth-js probeert bij een storing zelf tot een halve minuut opnieuw; een 400 herhaalt hij niet.
      if (gestopt) return new Response('{}', { status: 400 })
      try {
        const r = await fetch(input, init)
        status = r.status
        return r
      } catch (e) {
        status = 0
        throw e
      }
    },
  }
}

/**
 * De fetch van de client in de browser: een storing bij het vernieuwen gaat er als 503 in. Dan houdt
 * auth-js de sessie en probeert hij zelf opnieuw, in plaats van je uit te loggen (409, 429 en 500).
 */
export const fetchMetSessieBehoud: typeof fetch = async (input, init) => {
  const r = await fetch(input, init)
  return isVernieuwing(input) && isAuthStoring(r.status) ? new Response('{}', { status: 503 }) : r
}

/** Hetzelfde voor een fout van auth-js (bv. de publieke sleutel die niet opgehaald raakt). */
export function isTijdelijkeAuthFout(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false
  const { name, status } = e as { name?: unknown; status?: unknown }
  return name === 'AuthRetryableFetchError' || name === 'AuthUnknownError' || isAuthStoring(status)
}

type Vraag = Pick<SupabaseClient['auth'], 'getUser' | 'getClaims'>

/**
 * Wie stelt deze vraag? Antwoordt de Auth-server niet (storing, of geen antwoord binnen `maxMs`), dan zegt dat niets
 * over wie je bent: dan telt de token zelf (handtekening en einde), zoals in de middleware. Anders belandde je bij een
 * hapering op het inlogscherm terwijl je gewoon ingelogd was. Een geweigerde of ingetrokken sessie blijft geweigerd.
 */
export async function gebruikerVan(client: () => Promise<{ auth: Vraag }>, maxMs = 5000): Promise<User | null> {
  const stil = <T>(v: PromiseLike<T>): Promise<T | null> => new Promise((los) => {
    const klok = setTimeout(() => los(null), maxMs)
    Promise.resolve(v).catch(() => null).then((r) => { clearTimeout(klok); los(r) })
  })
  const r = await stil((await client()).auth.getUser())
  if (r?.data.user) return r.data.user
  if (r && !isTijdelijkeAuthFout(r.error)) return null
  // Een nieuwe client: de eerste kan nog op zijn antwoord wachten, en houdt dan alles daarna op.
  const c = (await stil((await client()).auth.getClaims()))?.data?.claims
  if (!c?.sub) return null
  return { id: c.sub, aud: 'authenticated', email: c.email, created_at: '', app_metadata: c.app_metadata ?? {}, user_metadata: c.user_metadata ?? {} } as User
}

/**
 * Een adres van de app met gewone letters, cijfers of een schuine streep in procenttekens (/%61pi/admin,
 * /api%2Fadmin): geen enkele browser schrijft dat zo, maar Next kan er toch de echte route in herkennen.
 * De controles op het pad zouden het missen.
 */
export function verdoktPad(pad: string): boolean {
  const kaal = pad.replace(/%(?:2[def]|3[0-9]|4[1-9a-f]|5[0-9acf]|6[1-9a-f]|7[0-9ae])/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)))
  return kaal !== pad && /^[\\/]+(?:api|admin|portal|partner|team|kantoor|remote|timer)(?:[\\/]|$)/i.test(kaal)
}
