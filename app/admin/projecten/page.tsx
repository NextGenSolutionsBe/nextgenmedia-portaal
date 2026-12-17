import { redirect } from 'next/navigation'
import { getSessionUser } from '@/lib/supabase/server'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'

export const dynamic = 'force-dynamic'

/** /admin/projecten: naar het bord van het bedrijf uit de weergave (Solutions), anders Media. */
export default async function ProjectenStart() {
  const user = await getSessionUser()
  const filter = await leesBedrijfFilter(user?.id ?? null).catch(() => 'alles')
  redirect(filter === 'nextgensolutions' ? '/admin/projecten/solutions' : '/admin/projecten/media')
}
