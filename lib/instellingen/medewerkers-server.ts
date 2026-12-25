import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { rolVanStaff } from './model'
import { vrijstellingGeldig } from '@/lib/two-factor'
import { stopBijLeesfout } from '@/lib/leesfout'
import { ADMIN_ID_PREFIX, splitsNaam, type Medewerker } from './medewerkers'

type AuthUser = { id: string; email?: string | null; created_at?: string; last_sign_in_at?: string | null; banned_until?: string | null; user_metadata?: Record<string, unknown> | null }
const gebanned = (u: AuthUser | undefined) => !!u?.banned_until && new Date(u.banned_until).getTime() > Date.now()

const STAFF_VELDEN = 'id, auth_user_id, name, email, active, permissions, created_at, last_login_at, voornaam, achternaam, functie, rol, verwijderd_at, uitnodiging_verzonden_at'
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function staffRijen(admin: any): Promise<{ data: unknown[] | null; error?: { message: string } | null }> {
  const r = await admin.from('staff_members').select(`${STAFF_VELDEN}, rol_sjabloon, bedrijven, start_datum, eind_datum, offboarding_op`).order('created_at', { ascending: true })
  // Zonder die kolommen enkel als ze nog niet bestaan. Bij een hapering niet: dan leek iedereen toegang tot alle
  // bedrijven te hebben, en wie een medewerker opent en bewaart, zou dat ook zo opslaan.
  if (!r.error || !/does not exist|could not find/i.test(r.error.message)) return r
  return admin.from('staff_members').select(STAFF_VELDEN).order('created_at', { ascending: true })
}

/** Alle interne accounts: hoofdbeheerders (user_roles admin) + werknemers (staff_members). */
export async function lijstMedewerkers(): Promise<Medewerker[]> {
  const admin = createAdminSupabaseClient()
  const [rollen, staffLijst, { data: login }, { data: totp }, au] = await Promise.all([
    admin.from('user_roles').select('user_id').eq('role', 'admin'),
    staffRijen(admin),
    admin.from('login_settings').select('auth_user_id, two_factor_required, vrijgesteld_tot'),
    admin.from('user_totp').select('user_id').eq('actief', true),
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }).catch(() => ({ data: { users: [] as AuthUser[] } })),
  ])
  stopBijLeesfout(rollen, staffLijst)
  const users = new Map<string, AuthUser>(((au.data?.users ?? []) as AuthUser[]).map((u) => [u.id, u]))
  const instelling = new Map(((login ?? []) as { auth_user_id: string; two_factor_required: boolean; vrijgesteld_tot: string | null }[]).map((r) => [r.auth_user_id, r]))
  const metApp = new Set(((totp ?? []) as { user_id: string }[]).map((r) => r.user_id))
  const tweeFactor = (uid: string | null): Medewerker['tweeFactor'] =>
    !uid ? 'nog_niet' : vrijstellingGeldig(instelling.get(uid) ?? null) ? 'uit' : metApp.has(uid) ? 'app' : 'nog_niet'
  const adminIds = new Set(((rollen.data ?? []) as { user_id: string }[]).map((r) => r.user_id))

  const uit: Medewerker[] = []
  for (const uid of adminIds) {
    const u = users.get(uid)
    const naam = String(u?.user_metadata?.full_name ?? u?.user_metadata?.name ?? '').trim()
    const { voornaam, achternaam } = splitsNaam(naam)
    uit.push({
      id: `${ADMIN_ID_PREFIX}${uid}`, authUserId: uid, isAdmin: true, email: u?.email ?? null, naam: naam || null,
      voornaam: voornaam || null, achternaam: achternaam || null, functie: 'Zaakvoerder', rol: 'hoofdbeheerder', permissions: null,
      actief: !gebanned(u), gearchiveerd: false, laatsteLogin: u?.last_sign_in_at ?? null, aangemaakt: u?.created_at ?? null,
      uitnodigingOp: null, tweeFactor: tweeFactor(uid),
    })
  }
  type StaffRij = { id: string; auth_user_id: string | null; name: string | null; email: string | null; active: boolean; permissions: string[] | null; created_at: string; last_login_at: string | null; voornaam: string | null; achternaam: string | null; functie: string | null; rol: string | null; verwijderd_at: string | null; uitnodiging_verzonden_at: string | null; rol_sjabloon?: string | null; bedrijven?: string[] | null; start_datum?: string | null; eind_datum?: string | null; offboarding_op?: string | null }
  for (const s of (staffLijst.data ?? []) as StaffRij[]) {
    if (s.auth_user_id && adminIds.has(s.auth_user_id)) continue
    const u = s.auth_user_id ? users.get(s.auth_user_id) : undefined
    const gesplitst = splitsNaam(s.name)
    uit.push({
      id: s.id, authUserId: s.auth_user_id, isAdmin: false, email: s.email, naam: s.name,
      voornaam: s.voornaam ?? (gesplitst.voornaam || null), achternaam: s.achternaam ?? (gesplitst.achternaam || null), functie: s.functie,
      rol: rolVanStaff(s.rol), permissions: Array.isArray(s.permissions) ? s.permissions : [],
      actief: s.active !== false && !s.verwijderd_at, gearchiveerd: !!s.verwijderd_at,
      laatsteLogin: u?.last_sign_in_at ?? s.last_login_at, aangemaakt: s.created_at, uitnodigingOp: s.uitnodiging_verzonden_at,
      tweeFactor: tweeFactor(s.auth_user_id),
      rolSjabloon: s.rol_sjabloon ?? null, bedrijven: s.bedrijven ?? [], startDatum: s.start_datum ?? null, eindDatum: s.eind_datum ?? null, offboardingOp: s.offboarding_op ?? null,
    })
  }
  return uit
}

/** Waarvoor dient deze login nog, naast de werknemerstoegang? Lukt het lezen niet, dan een fout: nooit een login weggooien op een gok. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loginOokVoor(admin: any, uid: string): Promise<string[]> {
  const [eigenaar, sub, freelancer, rollen, kantoor] = await Promise.all([
    admin.from('clients').select('id').eq('owner_user_id', uid).limit(1),
    admin.from('client_users').select('id').eq('auth_user_id', uid).limit(1),
    admin.from('freelancers').select('id').eq('user_id', uid).limit(1),
    admin.from('user_roles').select('role').eq('user_id', uid),
    admin.from('kantoor_leden').select('id').eq('auth_user_id', uid).eq('actief', true).limit(1),
  ])
  const fout = eigenaar.error ?? sub.error ?? freelancer.error ?? rollen.error ?? kantoor.error
  if (fout) throw new Error(fout.message)
  const uit: string[] = []
  if ((eigenaar.data ?? []).length) uit.push('klant')
  if ((sub.data ?? []).length) uit.push('klant-subaccount')
  if ((freelancer.data ?? []).length) uit.push('freelancer')
  if ((kantoor.data ?? []).length) uit.push('partner in het Kantoor')
  if (((rollen.data ?? []) as { role: string }[]).some((r) => r.role === 'admin')) uit.push('hoofdbeheerder')
  return uit
}
