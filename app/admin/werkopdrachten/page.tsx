import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { Overzicht } from './overzicht'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Werkopdrachten' }

/** Werkopdrachten voor medewerkers (lib/werkopdrachten). */
export default async function WerkopdrachtenPagina() {
  const ik = await magIk('werkopdrachten', 'bekijken')
  if (!ik) redirect('/admin')
  const toevoegen = !!(await magIk('werkopdrachten', 'toevoegen'))
  return <Overzicht magToevoegen={toevoegen} />
}
