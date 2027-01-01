import { NextResponse } from 'next/server'
import { createAdminSupabaseClient, getSessionUser } from '@/lib/supabase/server'
import { klantenVoor, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { alleRijen } from '@/lib/alle-rijen'
import { safeMessage } from '@/lib/api-error'
import { stopBijLeesfout } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

type Klant = { id: string; company_name: string | null; contact_name: string | null; email: string | null; btw_nummer: string | null; adres_land: string | null; archived_at: string | null }

// Returns the full clients list for admin dropdowns / pickers.
// SECURITY: admin-only. Returns empty list (not 403) when called by non-admin
// to keep the UX clean when the same client component runs in a portal context.
// Kon er iets niet gelezen worden, dan een foutstatus: een lege lijst lijkt "geen klanten", en dan maakt iemand een klant die er al is.
export async function GET() {
  try {
    const user = await getSessionUser()
    if (!user) return NextResponse.json({ clients: [] })
    const admin = createAdminSupabaseClient()

    // Verify admin role server-side — never trust the caller
    const [rol, staff] = await Promise.all([
      admin.from('user_roles').select('role').eq('user_id', user.id).limit(1).maybeSingle(),
      admin.from('staff_members').select('active').eq('auth_user_id', user.id).limit(1).maybeSingle(),
    ])
    stopBijLeesfout(rol, staff)
    const isAdmin = (rol.data as { role?: string } | null)?.role === 'admin'
    if (!isAdmin && (!staff.data || (staff.data as { active?: boolean }).active === false)) return NextResponse.json({ clients: [] })

    const [klanten, vast] = await Promise.all([
      alleRijen<Klant>((a, b) => admin.from('clients').select('id, company_name, contact_name, email, btw_nummer, adres_land, archived_at').order('company_name').order('id').range(a, b)),
      isAdmin ? null : vastVoor(user.id),
    ])
    // Wie aan één bedrijf vastzit (3 dec 2026), krijgt enkel de klanten van dat bedrijf.
    const mag = vast ? await klantenVoor(user.id, vast) : null
    return NextResponse.json({ clients: mag ? klanten.filter((k) => mag.has(k.id)) : klanten })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'clients-list') }, { status: 500 })
  }
}
