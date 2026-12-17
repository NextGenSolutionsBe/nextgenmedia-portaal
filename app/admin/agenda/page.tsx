import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { AgendaApp } from './agenda-app'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Agenda' }

/** Agenda: spaces, mappen, lijsten, taken, meetings en docs (zie lib/agenda). */
export default async function AgendaPagina() {
  const persoon = await magIk('agenda', 'bekijken')
  if (!persoon) redirect('/admin')
  // De zwevende knoppen rechtsboven staan er enkel voor admins (zie app/admin/layout.tsx).
  // De weergave Alles / Media / Solutions uit de zijbalk is de startfilter op bedrijf.
  // Wie aan één bedrijf vastzit, krijgt geen keuze: de server toont enkel dat bedrijf.
  const [start, vast] = await Promise.all([leesBedrijfFilter(persoon.userId), persoon.isAdmin ? null : vastVoor(persoon.userId)])
  return <AgendaApp metTopbalk={persoon.isAdmin} startBedrijf={start} bedrijfVast={!!vast} />
}
