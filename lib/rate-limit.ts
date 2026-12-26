import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'

/**
 * Eenvoudige rate limiting op de bestaande database — geen extra dienst nodig.
 *
 * Werkt met een glijdend venster: we tellen hoeveel pogingen er in de afgelopen
 * `windowSec` seconden op dezelfde sleutel binnenkwamen. Sleutels zijn bewust
 * grof (IP + soort actie), zodat we nooit persoonsgegevens hoeven te bewaren.
 *
 * FAIL-OPEN: kan de teller niet gelezen/geschreven worden (tabel ontbreekt nog,
 * database traag), dan laten we het verzoek DOOR. Reden: dit is een extra
 * beschermlaag bovenop de echte guards; een storing in de teller mag nooit de
 * hele app op slot zetten. De authenticatie zelf blijft altijd verplicht.
 *
 * UITZONDERING — `failClosed: true`: voor het raden van korte codes (TOTP,
 * herstelcodes) is de teller zelf de bescherming. Kan die niet gelezen worden,
 * dan weigeren we liever even dan onbeperkt te laten raden.
 */

export type RateVerdict = { allowed: boolean; retryAfterSec: number; remaining: number }

/** IP uit de gebruikelijke proxy-headers (Vercel zet x-forwarded-for). */
export function clientIp(req: Request): string {
  const h = req.headers
  const fwd = h.get('x-forwarded-for') ?? ''
  const first = fwd.split(',')[0]?.trim()
  return first || h.get('x-real-ip') || 'onbekend'
}

export async function rateLimit(
  key: string,
  opts: { limit: number; windowSec: number; failClosed?: boolean },
): Promise<RateVerdict> {
  const ok: RateVerdict = opts.failClosed
    ? { allowed: false, retryAfterSec: 60, remaining: 0 }
    : { allowed: true, retryAfterSec: 0, remaining: opts.limit }
  try {
    const admin = createAdminSupabaseClient()
    const since = new Date(Date.now() - opts.windowSec * 1000).toISOString()

    const { count, error } = await admin
      .from('rate_limit_hits')
      .select('id', { count: 'exact', head: true })
      .eq('key', key)
      .gte('created_at', since)
    if (error) return ok   // fail-open (of dicht bij failClosed), zie toelichting hierboven

    const used = count ?? 0
    if (used >= opts.limit) {
      return { allowed: false, retryAfterSec: opts.windowSec, remaining: 0 }
    }

    // Meetellen en dan opnieuw kijken: bij een salvo van gelijktijdige verzoeken zagen ze anders
    // allemaal nog de oude stand, en ging alles door.
    const { data: eigen, error: insErr } = await admin.from('rate_limit_hits').insert({ key, created_at: new Date().toISOString() }).select('id').single()
    if (insErr || !eigen) return ok
    const { count: samen, error: telErr } = await admin.from('rate_limit_hits').select('id', { count: 'exact', head: true }).eq('key', key).gte('created_at', since)
    if (telErr) return ok
    if ((samen ?? 0) > opts.limit) {
      await geefPogingVrij([Number((eigen as { id: number | string }).id)])
      return { allowed: false, retryAfterSec: opts.windowSec, remaining: 0 }
    }
    return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, opts.limit - (samen ?? used + 1)) }
  } catch {
    return ok
  }
}

/**
 * Enkel kijken (niets meetellen): zit deze sleutel nog onder de limiet? Voor
 * codes en wachtwoorden tellen we pas een MISLUKTE poging (`telPoging`), zodat
 * wie juist inlogt of een actie bevestigt nooit vastloopt.
 */
export async function rateLimitKijk(key: string, opts: { limit: number; windowSec: number; failClosed?: boolean }): Promise<boolean> {
  try {
    const admin = createAdminSupabaseClient()
    const since = new Date(Date.now() - opts.windowSec * 1000).toISOString()
    const { count, error } = await admin.from('rate_limit_hits').select('id', { count: 'exact', head: true }).eq('key', key).gte('created_at', since)
    if (error) return !opts.failClosed
    return (count ?? 0) < opts.limit
  } catch {
    return !opts.failClosed
  }
}

/** Eén (mislukte) poging meetellen. */
export async function telPoging(key: string): Promise<void> {
  try { await createAdminSupabaseClient().from('rate_limit_hits').insert({ key, created_at: new Date().toISOString() }) } catch { /* een teller mag nooit iets breken */ }
}

/**
 * Een plek nemen vóór er geraden wordt (code, wachtwoord). Eerst meetellen en dan kijken: elke
 * gelijktijdige poging ziet de andere staan, dus er raken er nooit meer dan `limit` door. null =
 * vol, of de teller werkt niet (dan liever dicht). Was de poging juist: `geefPogingVrij`.
 */
export async function reserveerPoging(key: string, opts: { limit: number; windowSec: number }): Promise<number | null> {
  try {
    const admin = createAdminSupabaseClient()
    const { data, error } = await admin.from('rate_limit_hits').insert({ key, created_at: new Date().toISOString() }).select('id').single()
    if (error || !data) return null
    const id = Number((data as { id: number | string }).id)
    const since = new Date(Date.now() - opts.windowSec * 1000).toISOString()
    const { count, error: telErr } = await admin.from('rate_limit_hits').select('id', { count: 'exact', head: true }).eq('key', key).gte('created_at', since)
    if (telErr || count === null || count > opts.limit) { await geefPogingVrij([id]); return null }
    return id
  } catch {
    return null
  }
}

/** Een genomen plek teruggeven: enkel mislukte pogingen blijven tellen. */
export async function geefPogingVrij(ids: number[]): Promise<void> {
  if (!ids.length) return
  try { await createAdminSupabaseClient().from('rate_limit_hits').delete().in('id', ids) } catch { /* de plek vervalt vanzelf met het venster */ }
}

/** Oude tellers opruimen (aangeroepen vanuit een cron; houdt de tabel klein). */
export async function pruneRateLimits(olderThanSec = 24 * 3600): Promise<number> {
  try {
    const admin = createAdminSupabaseClient()
    const cutoff = new Date(Date.now() - olderThanSec * 1000).toISOString()
    const { data } = await admin.from('rate_limit_hits').delete().lt('created_at', cutoff).select('id')
    return data?.length ?? 0
  } catch {
    return 0
  }
}
