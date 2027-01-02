import type { Metadata, Viewport } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getSessionUser, getStaffRow, getUserRole, isActiveStaff, requireStaff } from '@/lib/supabase/server'
import { canSeeModule } from '@/lib/staff'
import { SessieClient } from './sessie-client'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Remote control',
  manifest: '/remote.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'NGM Remote' },
}

// Enkel hier: niet inzoomen (de bediening doet dat zelf), tot in de hoeken van de notch.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#000000',
}

/**
 * Het sessiescherm van Remote control (13 dec 2026): je eigen laptop overnemen
 * vanaf je gsm. Buiten /admin, dus zonder zijbalk. Enkel voor het team met de
 * module remote (beheerders altijd); eigenaar en toegang per laptop kijkt de API na.
 */
export default async function RemotePagina({ params }: { params: { id: string } }) {
  const id = params.id
  const pad = `/remote/${encodeURIComponent(id)}`
  const user = await getSessionUser()
  if (!user) redirect(`/login?redirect=${encodeURIComponent(pad)}`)
  if (!(await requireStaff())) {
    // Wel een teamaccount, maar de tweede stap is in deze sessie nog niet gedaan.
    const intern = (await getUserRole(user.id)) === 'admin' || (await isActiveStaff(user.id))
    redirect(intern ? `/login/verify?redirect=${encodeURIComponent(pad)}` : '/')
  }
  if ((await getUserRole(user.id)) !== 'admin') {
    const staff = await getStaffRow(user.id)
    if (!canSeeModule(staff?.permissions, 'remote')) redirect('/admin')
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  return <SessieClient apparaatId={id} />
}
