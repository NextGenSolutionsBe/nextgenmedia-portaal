import { redirect } from 'next/navigation'
import { MijnOpdracht } from './detail'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Opdracht' }

export default function Page({ params }: { params: { id: string } }) {
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) redirect('/team/opdrachten')
  return <MijnOpdracht id={params.id} />
}
