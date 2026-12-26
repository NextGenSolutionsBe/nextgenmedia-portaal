import 'server-only'
import type { Admin } from './server'
import { ilikeExact } from '@/lib/ilike'
import { nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { enigeOpEmail } from './koppel-regels'

/**
 * Werknemers (interne logins met modulerechten) en Personeel (dossiers, uren,
 * planning) zijn één en dezelfde persoon. De koppeling loopt via dezelfde
 * login: personeel.auth_user_id = staff_members.auth_user_id. Zo werkt iemand
 * met één account in het portaal (zijn modules) én klokt hij in via /team.
 */

type Staff = { id: string; auth_user_id: string | null; email: string | null; name: string | null; voornaam?: string | null; achternaam?: string | null; functie?: string | null; active?: boolean | null; verwijderd_at?: string | null; bedrijven?: string[] | null }

/**
 * Een personeelsdossier voor een interne werknemer: bestaat er al een met hetzelfde e-mailadres, dan koppelen we dat.
 * Kunnen we dat niet nakijken of koppelen, dan een fout: anders krijgt wie al een dossier heeft er een tweede naast.
 */
export async function dossierVoorWerknemer(admin: Admin, s: Staff, door: string | null): Promise<{ id: string; nieuw: boolean } | null> {
  if (!s.auth_user_id) return null
  const gekoppeld = rijOfFout(await admin.from('personeel').select('id').eq('auth_user_id', s.auth_user_id).maybeSingle())
  if (gekoppeld) return { id: gekoppeld.id, nieuw: false }
  const email = (s.email ?? '').toLowerCase() || null
  if (email) {
    const { data: rijen, error: leesFout } = await admin.from('personeel').select('id, auth_user_id, email').ilike('email', ilikeExact(email)).limit(20)
    stopBijLeesfout({ error: leesFout })
    const opEmail = enigeOpEmail(rijen as { id: string; auth_user_id: string | null; email: string | null }[] | null, email)
    if (opEmail && !opEmail.auth_user_id) {
      const { error: koppelFout } = await admin.from('personeel').update({ auth_user_id: s.auth_user_id, account_status: 'actief', updated_at: new Date().toISOString() }).eq('id', opEmail.id)
      if (koppelFout) throw new Error(koppelFout.message)
      return { id: opEmail.id, nieuw: false }
    }
  }
  const naam = (s.name ?? '').trim()
  const voornaam = s.voornaam?.trim() || naam.split(/\s+/)[0] || (email ?? 'Medewerker').split('@')[0]
  const achternaam = s.achternaam?.trim() || naam.split(/\s+/).slice(1).join(' ') || null
  const { data, error } = await admin.from('personeel').insert({
    voornaam, achternaam, email, type: 'werknemer', functie: s.functie ?? null, actief: s.active !== false && !s.verwijderd_at,
    auth_user_id: s.auth_user_id, account_status: 'actief', created_by: door,
  }).select('id').single()
  if (error) return null
  return { id: data.id, nieuw: true }
}

/**
 * De interne login (Werknemers) achter een dossier, of een kandidaat op e-mailadres. Niet te lezen is een fout,
 * nooit "geen interne login": daarop wordt een login geblokkeerd of verwijderd.
 */
export async function internAccount(admin: Admin, p: { auth_user_id: string | null; email: string | null }): Promise<{ gekoppeld: Staff & { rol?: string | null; permissions?: string[] } | null; kandidaat: Staff | null }> {
  const kol = 'id, auth_user_id, email, name, rol, permissions, active, verwijderd_at'
  if (p.auth_user_id) {
    // Met de toegang per bedrijf (2 dec 2026, keuze Agency/Media/Solutions in het dossier); vóór die kolom zonder.
    let r = await admin.from('staff_members').select(`${kol}, bedrijven`).eq('auth_user_id', p.auth_user_id).maybeSingle()
    nietTeLezen(r.error)
    if (r.error) r = await admin.from('staff_members').select(kol).eq('auth_user_id', p.auth_user_id).maybeSingle()
    const gekoppeld = rijOfFout(r)
    if (gekoppeld) return { gekoppeld, kandidaat: null }
  }
  if (!p.auth_user_id && p.email) {
    const { data: rijen, error } = await admin.from('staff_members').select(kol).ilike('email', ilikeExact(p.email)).is('verwijderd_at', null).limit(20)
    stopBijLeesfout({ error })
    const data = enigeOpEmail(rijen as Staff[] | null, p.email)
    if (data?.auth_user_id) return { gekoppeld: null, kandidaat: data }
  }
  return { gekoppeld: null, kandidaat: null }
}
