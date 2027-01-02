import { redirect } from 'next/navigation'
import { Meldingen } from '@/components/ui/meldingen'
import { AppGevoel } from '@/components/app-gevoel'
import { leesTeamLid } from '@/lib/personeel/server'
import { getSessionUser, getStaffRow, getUserRole } from '@/lib/supabase/server'
import { TeamShell } from './team-shell'

export const dynamic = 'force-dynamic'

/**
 * De persoonlijke werkomgeving van een medewerker uit Personeel. Enkel eigen
 * gegevens; geen loon, kosten of gegevens van collega's. De middleware laat
 * hier enkel actieve medewerkers met een niet-geblokkeerde login binnen.
 */
export default async function TeamLayout({ children }: { children: React.ReactNode }) {
  const lid = await leesTeamLid()
  // Sessie weg (elders uitgelogd, nieuw wachtwoord): gewoon inloggen, zonder "geen toegang".
  if (!lid) redirect((await getSessionUser()) ? '/login?reden=geen_toegang' : '/login')
  // Werknemers met portaaltoegang (bv. content) houden een knop terug naar het portaal.
  const staff = (await getStaffRow(lid.auth_user_id)) as { active?: boolean } | null
  const portaal = (!!staff && staff.active !== false) || (await getUserRole(lid.auth_user_id)) === 'admin'
  return (
    <>
      <Meldingen plek="top-center" />
      <AppGevoel />
      <TeamShell voornaam={lid.voornaam} portaal={portaal}>{children}</TeamShell>
    </>
  )
}
