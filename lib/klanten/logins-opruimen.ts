import type { SupabaseClient } from '@supabase/supabase-js'
import { haalLoginWeg } from '@/lib/login-weg'

/**
 * Mag de login van een klant of subaccount weg nu die klant of dat subaccount verwijderd is? Enkel als
 * die login nergens anders meer voor dient: geen teamlid (ook niet op
 * non-actief), geen admin of partner, geen subaccount of eigenaar elders, geen
 * partner in het Kantoor en geen dossier in Personeel (Mijn werk).
 */
export function magLoginWeg(g: { rol: string | null; teamlid: boolean; subaccount: boolean; eigenaar: boolean; kantoor: boolean; personeel: boolean }): boolean {
  return (g.rol === null || g.rol === 'client') && !g.teamlid && !g.subaccount && !g.eigenaar && !g.kantoor && !g.personeel
}

/**
 * Logins van een verwijderde klant of van verwijderde subaccounts opruimen. Bij twijfel (lezen mislukt) blijft de login
 * staan. Geeft het aantal dat weg is; in `bleef` komt wat weg moest maar bleef staan (dat e-mailadres blijft bezet).
 */
export async function ruimLoginsOp(admin: SupabaseClient, userIds: (string | null)[], bleef: string[] = []): Promise<number> {
  let weg = 0
  for (const uid of new Set(userIds.filter((x): x is string => !!x))) {
    try {
      const [rol, team, sub, eigen, kantoor, personeel] = await Promise.all([
        admin.from('user_roles').select('role').eq('user_id', uid).maybeSingle(),
        admin.from('staff_members').select('id').eq('auth_user_id', uid).limit(1),
        admin.from('client_users').select('id').eq('auth_user_id', uid).limit(1),
        admin.from('clients').select('id').eq('owner_user_id', uid).limit(1),
        admin.from('kantoor_leden').select('id').eq('auth_user_id', uid).limit(1),
        admin.from('personeel').select('id').eq('auth_user_id', uid).limit(1),
      ])
      if (rol.error || team.error || sub.error || eigen.error || kantoor.error || personeel.error) { bleef.push(uid); continue }
      const er = (r: { data: unknown[] | null }) => (r.data ?? []).length > 0
      if (!magLoginWeg({ rol: (rol.data as { role?: string } | null)?.role ?? null, teamlid: er(team), subaccount: er(sub), eigenaar: er(eigen), kantoor: er(kantoor), personeel: er(personeel) })) continue
      // De rol in user_roles gaat vanzelf mee weg met de login.
      if (await haalLoginWeg(admin, uid)) bleef.push(uid)
      else weg++
    } catch { bleef.push(uid) /* de klant is al weg: dat blijft gelukt */ }
  }
  return weg
}
