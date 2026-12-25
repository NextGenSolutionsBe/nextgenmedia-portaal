export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { resolveKantoorSessie } from '@/lib/kantoor/auth'
import { getSessionUser, requireStaff } from '@/lib/supabase/server'
import { KantoorClient } from './kantoor-client'

/**
 * Het Kantoor voor PARTNERS: een eigen, kale schil buiten de adminshell.
 * Wie hier geen lidmaatschap heeft, hoort hier niet — dan terug naar login.
 */
export default async function KantoorPage() {
  const sessie = await resolveKantoorSessie()
  // Sessie weg: gewoon inloggen. Van ons team maar geen lid van het Kantoor: naar de eigen omgeving.
  if (!sessie) redirect(!(await getSessionUser()) ? '/login' : (await requireStaff()) ? '/' : '/login?reden=geen_toegang')

  return (
    <div className="min-h-screen">
      <div className="max-w-[1100px] mx-auto px-4 py-8">
        <KantoorClient />
      </div>
    </div>
  )
}
