export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { laadOverzicht, wieBenIk } from '@/lib/remote/server'
import { RemoteClient } from './remote-client'

export const metadata: Metadata = {
  title: 'Remote control',
  manifest: '/remote.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'NGM Remote' },
}

/** Remote control: je eigen laptop overnemen vanaf je gsm. Live status per laptop, gegroepeerd per account. */
export default async function RemotePagina() {
  const user = await requireStaff()
  if (!user) redirect('/admin')
  const ik = await wieBenIk(user)
  if (!ik) redirect('/admin')
  const begin = await laadOverzicht(createAdminSupabaseClient(), ik)
  return <RemoteClient begin={begin} />
}
