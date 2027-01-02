export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { ContentplanningClient } from './contentplanning-client'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

/**
 * Planning Media: de Maandplanning uitgebreid tot één werkruimte voor de
 * contentworkflow (Dag · Week · Maand · Klantenbord). Module "Informatief".
 */
export default async function ContentplanningPage() {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  if (!(await magIk('info', 'bekijken'))) redirect('/admin')
  return <ContentplanningClient />
}
