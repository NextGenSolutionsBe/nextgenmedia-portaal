import { redirect } from 'next/navigation'
import { getSessionUser, requireStaff } from '@/lib/supabase/server'
import { LosseTimer } from './losse-timer'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Timer' }

/**
 * De losse timer als klein gewoon venster (4 dec 2026), voor browsers zonder
 * Picture-in-Picture (Safari, Firefox). Chrome en Edge openen de timer als
 * zwevend venster vanuit de pil bovenaan. Enkel voor het team; de cijfers komen
 * uit /api/admin/projecten?lopend=1, met dezelfde controles als overal.
 */
export default async function TimerPagina() {
  // Wel ingelogd maar niet van het team: naar de eigen omgeving, anders stuurt de inlogpagina meteen terug naar hier.
  if (!(await requireStaff())) redirect((await getSessionUser()) ? '/' : '/login?redirect=/timer')
  return <LosseTimer />
}
