import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { Detail } from './detail'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Werkopdracht' }

export default async function WerkopdrachtPagina({ params }: { params: { id: string } }) {
  const ik = await magIk('werkopdrachten', 'bekijken')
  if (!ik) redirect('/admin')
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) redirect('/admin/werkopdrachten')
  const aanpassen = !!(await magIk('werkopdrachten', 'aanpassen'))
  return <Detail id={params.id} magAanpassen={aanpassen} />
}
