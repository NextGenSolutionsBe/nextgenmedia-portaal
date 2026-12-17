import { RapportageClient } from './rapportage-client'
import { getSessionUser } from '@/lib/supabase/server'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'

export const dynamic = 'force-dynamic'

export default async function RapportagePage() {
  // Start op de weergave uit de zijbalk (Alles / Media / Solutions); hier even aan te passen.
  const weergave = await leesBedrijfFilter((await getSessionUser().catch(() => null))?.id)
  return <RapportageClient startBedrijf={weergave === 'alles' ? '' : weergave} />
}
