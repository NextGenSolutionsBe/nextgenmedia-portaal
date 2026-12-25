import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { createClient as createSupabaseJs } from '@supabase/supabase-js'
import type { User } from '@supabase/supabase-js'
import { createAdminSupabaseClient, createClient } from '@/lib/supabase/server'
import { isTijdelijkeAuthFout } from '@/lib/supabase/auth-fout'
import { rateLimit, rateLimitKijk, telPoging, reserveerPoging, geefPogingVrij } from '@/lib/rate-limit'
import { twoFactorRequired } from '@/lib/two-factor'
import { rijOfFout } from '@/lib/leesfout'
import { leesSleutel } from './geheimen'
import type { Kern, TotpRij, TwofaOpslag } from './kern'
import { SESSIE_TTL_MS, sessieIdUitToken, sessieStatus, type SessieRij } from './sessie'

/**
 * Serverkant van de tweede stap: opslag in Supabase (service-role), de huidige
 * sessie, de controle "is de tweede stap voltooid" voor de route-guards, en het
 * opnieuw controleren van het wachtwoord bij gevoelige wijzigingen.
 */

/** Header die de middleware zet (en inkomend ALTIJD wist) als de tweede stap in orde is. */
export const HDR_TWEEDE_STAP = 'x-ngm-2fa'

// ── Opslag ───────────────────────────────────────────────────────────────────

export function supabaseOpslag(): TwofaOpslag {
  const db = createAdminSupabaseClient()
  return {
    async lees(userId) {
      const { data, error } = await db.from('user_totp')
        .select('user_id, secret_enc, actief, geactiveerd_op, laatste_stap, setup_secret_enc, setup_gestart_op, setup_door')
        .eq('user_id', userId).maybeSingle()
      if (error) throw new Error(error.message)
      return (data as TotpRij | null) ?? null
    },
    async bewaarSetup(userId, setupEnc, op, door = null, overActief = false) {
      const bestaand = await this.lees(userId)
      if (bestaand?.actief) {
        if (!overActief) return false
        const { data, error } = await db.from('user_totp')
          .update({ setup_secret_enc: setupEnc, setup_gestart_op: op, setup_door: door, gewijzigd_op: op })
          .eq('user_id', userId).eq('actief', true).select('user_id')
        if (error) throw new Error(error.message)
        return (data ?? []).length === 1
      }
      if (bestaand) {
        const { data, error } = await db.from('user_totp')
          .update({ setup_secret_enc: setupEnc, setup_gestart_op: op, setup_door: door, gewijzigd_op: op })
          .eq('user_id', userId).eq('actief', false).select('user_id')
        if (error) throw new Error(error.message)
        return (data ?? []).length === 1
      }
      const { error } = await db.from('user_totp').insert({ user_id: userId, actief: false, setup_secret_enc: setupEnc, setup_gestart_op: op, setup_door: door, gewijzigd_op: op })
      if (error) throw new Error(error.message)
      return true
    },
    async activeer(userId, setupEnc, stap, op) {
      const { data, error } = await db.from('user_totp')
        .update({ secret_enc: setupEnc, actief: true, geactiveerd_op: op, laatste_stap: stap, setup_secret_enc: null, setup_gestart_op: null, setup_door: null, gewijzigd_op: op })
        .eq('user_id', userId).eq('actief', false).eq('setup_secret_enc', setupEnc).select('user_id')
      if (error) throw new Error(error.message)
      return (data ?? []).length === 1
    },
    async vervangGeheim(userId, setupEnc, stap, op) {
      const { data, error } = await db.from('user_totp')
        .update({ secret_enc: setupEnc, geactiveerd_op: op, laatste_stap: stap, setup_secret_enc: null, setup_gestart_op: null, setup_door: null, gewijzigd_op: op })
        .eq('user_id', userId).eq('actief', true).eq('setup_secret_enc', setupEnc).select('user_id')
      if (error) throw new Error(error.message)
      return (data ?? []).length === 1
    },
    async claimStap(userId, stap) {
      const { data, error } = await db.from('user_totp')
        .update({ laatste_stap: stap })
        .eq('user_id', userId).eq('actief', true)
        .or(`laatste_stap.is.null,laatste_stap.lt.${Math.trunc(stap)}`)
        .select('user_id')
      if (error) throw new Error(error.message)
      return (data ?? []).length === 1
    },
    async verwijder(userId) {
      const { error } = await db.from('user_totp').delete().eq('user_id', userId)
      if (error) throw new Error(error.message)
    },
    async vervangHerstelcodes(userId, hashes) {
      // Eerst de nieuwe erbij, dan de vorige weg: mislukt er iets, dan werken de codes die iemand bewaarde nog.
      if (hashes.length) {
        const { error } = await db.from('user_herstelcodes').insert(hashes.map((code_hash) => ({ user_id: userId, code_hash })))
        if (error) throw new Error(error.message)
      }
      let vorige = db.from('user_herstelcodes').delete().eq('user_id', userId)
      if (hashes.length) vorige = vorige.not('code_hash', 'in', `(${hashes.join(',')})`)
      const { error: e2 } = await vorige
      if (e2) throw new Error(e2.message)
    },
    async gebruikHerstelcode(userId, hash, op) {
      const { data, error } = await db.from('user_herstelcodes')
        .update({ gebruikt_op: op })
        .eq('user_id', userId).eq('code_hash', hash).is('gebruikt_op', null)
        .select('id')
      if (error) throw new Error(error.message)
      return (data ?? []).length === 1
    },
    async aantalHerstelcodes(userId) {
      const { count } = await db.from('user_herstelcodes').select('id', { count: 'exact', head: true }).eq('user_id', userId).is('gebruikt_op', null)
      return count ?? 0
    },
  }
}

/** De kern met echte opslag, klok en (fail-closed) pogingslimiet. null = TOTP_ENC_KEY ontbreekt. */
export function maakKern(): Kern | null {
  const sleutel = leesSleutel()
  if (!sleutel) return null
  return {
    opslag: supabaseOpslag(),
    sleutel,
    nu: () => Date.now(),
    limiet: async (k, limit, windowSec) => (await rateLimit(k, { limit, windowSec, failClosed: true })).allowed,
    // Enkel mislukte pogingen tellen mee (29 nov 2026).
    kijk: (k, limit, windowSec) => rateLimitKijk(k, { limit, windowSec, failClosed: true }),
    tel: (k) => telPoging(k),
    // En elke poging neemt eerst een plek in, zodat ook honderd gelijktijdige pogingen niet voorbij de limiet raken (25 dec 2026).
    reserveer: (k, limit, windowSec) => reserveerPoging(k, { limit, windowSec }),
    geefVrij: (plekken) => geefPogingVrij(plekken),
  }
}

// ── Huidige sessie ───────────────────────────────────────────────────────────

export type Sessie = { user: User; sessionId: string | null; accessToken: string | null }

/** De ingelogde gebruiker + zijn Supabase-sessie-id (gecontroleerd via getUser). */
export const huidigeSessie = cache(async (): Promise<Sessie | null> => {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  // getUser() heeft deze token net bij de Auth-server laten nakijken; het
  // session_id eruit lezen is dus veilig.
  const { data: { session } } = await supabase.auth.getSession()
  const accessToken = session?.access_token ?? null
  return { user, sessionId: sessieIdUitToken(accessToken), accessToken }
})

export async function leesSessieRij(sessionId: string | null): Promise<SessieRij | null> {
  if (!sessionId) return null
  const { data } = await createAdminSupabaseClient().from('twofa_sessies')
    .select('user_id, verloopt_op').eq('session_id', sessionId).maybeSingle()
  return (data as SessieRij | null) ?? null
}

/**
 * Heeft deze gebruiker in DEZE sessie de tweede stap voltooid (of is die voor
 * het account uitgezet)? Voor de route-guards (requireAdmin/requireStaff) en
 * de 2FA-beheerroutes. De middleware geeft zijn oordeel door via een header die
 * hij inkomend altijd wist; zonder die header kijken we het zelf na.
 */
export const tweedeStapVoltooid = cache(async (userId: string): Promise<boolean> => {
  try {
    if ((await headers()).get(HDR_TWEEDE_STAP) === userId) return true
  } catch { /* buiten een verzoek */ }
  const sessie = await huidigeSessie()
  if (!sessie || sessie.user.id !== userId) return false
  const rij = await leesSessieRij(sessie.sessionId)
  if (sessieStatus(rij, userId, Date.now()) === 'ok') return true
  return !(await twoFactorRequired(createAdminSupabaseClient(), userId))
})

/** De sessie markeren als "tweede stap voltooid" (na app-code, herstelcode of het koppelen van een app). */
export async function markeerSessie(userId: string, sessionId: string, methode: string): Promise<void> {
  const nu = Date.now()
  const { error } = await createAdminSupabaseClient().from('twofa_sessies').upsert({
    session_id: sessionId, user_id: userId, methode, totp_instellen: false,
    geverifieerd_op: new Date(nu).toISOString(), verloopt_op: new Date(nu + SESSIE_TTL_MS).toISOString(),
  }, { onConflict: 'session_id' })
  if (error) throw new Error(error.message)
}

export async function wisSessie(sessionId: string | null): Promise<void> {
  if (!sessionId) return
  await createAdminSupabaseClient().from('twofa_sessies').delete().eq('session_id', sessionId)
}

/**
 * Na een securitywijziging: alle ANDERE sessies van deze gebruiker intrekken —
 * hun 2FA-markering meteen (middleware/RLS), hun refresh-tokens bij Supabase.
 * Geeft false als er iets niet lukte (nooit een fout).
 */
export async function trekAndereSessiesIn(sessie: Sessie): Promise<boolean> {
  const db = createAdminSupabaseClient()
  let q = db.from('twofa_sessies').delete().eq('user_id', sessie.user.id)
  if (sessie.sessionId) q = q.neq('session_id', sessie.sessionId)
  const { error } = await q
  const af = sessie.accessToken ? await db.auth.admin.signOut(sessie.accessToken, 'others').catch((e: Error) => ({ error: e })) : null
  // Bestaat onze eigen sessie niet meer, dan heeft Supabase ze net allemaal beëindigd (na een nieuw wachtwoord).
  const fout = error ?? (af?.error?.name === 'AuthSessionMissingError' ? null : af?.error)
  if (fout) console.error('[sessies] andere sessies intrekken mislukt:', fout.message)
  return !fout
}

/** Alle 2FA-markeringen van een gebruiker wissen (een admin koppelt een app voor hem): elk toestel vraagt dan een code. false = niet gelukt. */
export async function wisAlleSessies(userId: string): Promise<boolean> {
  const { error } = await createAdminSupabaseClient().from('twofa_sessies').delete().eq('user_id', userId)
  if (error) console.error('[sessies] markeringen wissen mislukt:', error.message)
  return !error
}

/**
 * Klopt het wachtwoord? Via een losse Supabase-client zonder opslag; de sessie
 * die dat aanmaakt wordt meteen weer ingetrokken.
 */
export async function wachtwoordKlopt(email: string | null | undefined, wachtwoord: unknown): Promise<boolean> {
  if (!email || typeof wachtwoord !== 'string' || !wachtwoord) return false
  const c = createSupabaseJs(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data, error } = await c.auth.signInWithPassword({ email, password: wachtwoord })
  // Een storing zegt niets over het wachtwoord: dan is dit een fout, geen foute poging.
  if (isTijdelijkeAuthFout(error)) throw new Error('Je wachtwoord kan nu even niet nagekeken worden. Probeer het zo opnieuw.')
  if (error || !data.session) return false
  await c.auth.signOut({ scope: 'local' }).catch(() => {})
  return true
}

/** Intern account? (admin of actieve werknemer) Niet te lezen is een fout, nooit "geen intern account". */
export async function interneRol(userId: string): Promise<'admin' | 'employee' | null> {
  const db = createAdminSupabaseClient()
  const rol = rijOfFout<{ role?: string } | null>(await db.from('user_roles').select('role').eq('user_id', userId).maybeSingle())
  if (rol?.role === 'admin') return 'admin'
  const s = rijOfFout<{ active?: boolean } | null>(await db.from('staff_members').select('active').eq('auth_user_id', userId).maybeSingle())
  return s && s.active !== false ? 'employee' : null
}

/** Heeft deze gebruiker een actieve authenticator-app? Lukt het lezen niet, dan een fout: nooit "nog geen app". */
export async function appActief(userId: string): Promise<boolean> {
  const rij = rijOfFout(await createAdminSupabaseClient().from('user_totp').select('actief').eq('user_id', userId).maybeSingle())
  return !!(rij as { actief?: boolean } | null)?.actief
}

// ── Klantportaal (vrijwillige 2FA) ──────────────────────────────────────────

export type KlantAccount = { clientId: string; isOwner: boolean; email: string | null; naam: string | null }

/** Klantaccount (eigenaar of actief subaccount) van deze gebruiker, of null. */
export async function klantAccount(userId: string): Promise<KlantAccount | null> {
  const db = createAdminSupabaseClient()
  const { data: eigen } = await db.from('clients').select('id, email, contact_name').eq('owner_user_id', userId).maybeSingle()
  if (eigen) {
    const e = eigen as { id: string; email?: string | null; contact_name?: string | null }
    return { clientId: e.id, isOwner: true, email: e.email ?? null, naam: e.contact_name ?? null }
  }
  const { data: sub } = await db.from('client_users').select('client_id, email, name, active').eq('auth_user_id', userId).maybeSingle()
  const s = sub as { client_id: string; email?: string | null; name?: string | null; active?: boolean } | null
  return s && s.active !== false ? { clientId: s.client_id, isOwner: false, email: s.email ?? null, naam: s.name ?? null } : null
}

/** Intern account gaat voor: wie intern is, valt onder de verplichte interne 2FA. */
export async function accountRol(userId: string): Promise<'admin' | 'employee' | 'klant' | null> {
  const intern = await interneRol(userId)
  if (intern) return intern
  return (await klantAccount(userId)) ? 'klant' : null
}

/**
 * Mag deze klantsessie verder? Zonder actieve app: altijd (vrijwillig).
 * Met app: enkel als DEZE Supabase-sessie de tweede stap deed (twofa_sessies).
 */
export const klantTweedeStapOk = cache(async (userId: string): Promise<boolean> => {
  try {
    if ((await headers()).get(HDR_TWEEDE_STAP) === userId) return true
  } catch { /* buiten een verzoek */ }
  // Fail-closed: kan de app-status niet gelezen worden, dan NIET doorlaten.
  const { data, error } = await createAdminSupabaseClient().from('user_totp').select('actief').eq('user_id', userId).maybeSingle()
  if (error) return false
  if (!(data as { actief?: boolean } | null)?.actief) return true
  const sessie = await huidigeSessie()
  if (!sessie || sessie.user.id !== userId) return false
  return sessieStatus(await leesSessieRij(sessie.sessionId), userId, Date.now()) === 'ok'
})

/** Wachtwoordcontrole met een eigen rem (5 per kwartier per account), zodat ze niet als raadmachine dient. */
export async function wachtwoordMetLimiet(userId: string, email: string | null | undefined, wachtwoord: unknown): Promise<'ok' | 'fout' | 'te_veel'> {
  const sleutel = `2fa-wachtwoord:${userId}`
  if (!(await rateLimitKijk(sleutel, { limit: 5, windowSec: 900, failClosed: true }))) return 'te_veel'
  const plek = await reserveerPoging(sleutel, { limit: 5, windowSec: 900 })
  if (plek === null) return 'te_veel'
  // Enkel een fout wachtwoord houdt zijn plek en telt dus mee.
  let klopt = false
  try { klopt = await wachtwoordKlopt(email, wachtwoord) } catch (e) { await geefPogingVrij([plek]); throw e }
  if (klopt) await geefPogingVrij([plek])
  return klopt ? 'ok' : 'fout'
}

/**
 * Een login kreeg een ander e-mailadres: wie er met het vorige nog in zit, moet eruit (een nieuw wachtwoord doet dat al
 * bij Supabase), ook uit zijn Claude-connectors en een lopende Remote control. Het adres staat er dan al: lukt iets
 * niet, dan geeft dit enkel een waarschuwing.
 */
export async function uitloggenNaNieuwAdres(userId: string): Promise<string | undefined> {
  const [sessies, connectors, remote] = await Promise.all(
    [trekAlleSessiesIn(userId), trekConnectorsIn(userId), stopRemoteVan(userId)].map((p) => p.catch(() => false)))
  const mis = [
    sessies ? null : 'wie nog ingelogd is kon niet uitgelogd worden. Stel ook een nieuw wachtwoord in, dat logt iedereen uit.',
    // Een nieuw wachtwoord raakt een connector niet, de tweestapsverificatie resetten wel. Enkel een hoofdbeheerder kan er een hebben.
    connectors ? null : 'de Claude-connectors intrekken lukte niet. Heeft dit account er een, reset dan ook de tweestapsverificatie: dat koppelt hem los.',
    remote ? null : 'een lopende Remote control stoppen lukte niet. Loopt er nog een, zet Remote control dan uit op die laptop.',
  ].filter(Boolean)
  return mis.length ? `Het e-mailadres is aangepast, maar ${mis.join(' En ')}` : undefined
}

/** De Claude-connectors van een gebruiker intrekken. false = niet gelukt. */
async function trekConnectorsIn(userId: string): Promise<boolean> {
  const { error } = await createAdminSupabaseClient().from('mcp_oauth_tokens').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).is('revoked_at', null)
  if (error) console.error('[sessies] connectors intrekken mislukt:', error.message)
  return !error
}

/** Remote control pas hier laden: deze module zit in elke guard. */
async function stopRemoteVan(userId: string): Promise<boolean> {
  const { stopSessiesVan } = await import('@/lib/remote/server')
  return stopSessiesVan(createAdminSupabaseClient(), userId)
}

/** Alle sessies van een gebruiker intrekken: 2FA-markeringen én aanmeldsessies (refresh-tokens). false = niet (helemaal) gelukt. */
export async function trekAlleSessiesIn(userId: string): Promise<boolean> {
  const db = createAdminSupabaseClient()
  const [stap, sessies] = await Promise.all([
    db.from('twofa_sessies').delete().eq('user_id', userId),
    db.rpc('trek_auth_sessies_in', { p_user: userId }),
  ])
  const fout = stap.error ?? sessies.error
  if (fout) console.error('[sessies] intrekken mislukt:', fout.message)
  return !fout
}
