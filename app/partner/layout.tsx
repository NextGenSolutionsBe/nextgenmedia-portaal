import { Meldingen } from '@/components/ui/meldingen'
import { AppGevoel } from '@/components/app-gevoel'
import { getSessionUser, createAdminSupabaseClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { PartnerSidebar } from '@/components/partner/sidebar'
import { rijOfFout } from '@/lib/leesfout'

export default async function PartnerLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser()
  if (!user) redirect('/login')

  // Rol via service-role (bypasst de restrictive user_roles-RLS die niet-admins
  // hun eigen rol laat lezen → anders login-loop voor partners).
  const admin = createAdminSupabaseClient()
  const roleData = rijOfFout(await admin
    .from('user_roles').select('role').eq('user_id', user.id).maybeSingle())
  if (roleData?.role !== 'freelancer') redirect('/login?reden=geen_toegang')

  const partner = rijOfFout(await admin
    .from('freelancers').select('name, active').eq('user_id', user.id).maybeSingle())
  if (partner?.active === false) redirect('/login?reden=geen_toegang')

  return (
    <div className="min-h-screen">
      <Meldingen />
      <AppGevoel />
      <PartnerSidebar partnerName={partner?.name ?? 'Partner'} />
      <main className="relative md:ml-[var(--sidebar-width)] overflow-x-clip">
        <div className="max-w-[1200px] mx-auto px-4 pt-20 pb-8 md:pt-6 md:px-6 lg:px-8">
          {children}
        </div>
      </main>
    </div>
  )
}
