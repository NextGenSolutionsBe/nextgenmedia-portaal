export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { leesRelease, wieBenIk } from '@/lib/remote/server'
import { KoppelClient } from './koppel-client'

export const metadata = { title: 'Laptop koppelen' }

/** Op de laptop zelf openen: installer downloaden en de laptop met één klik aan je account koppelen. */
export default async function KoppelPagina({ searchParams }: { searchParams?: { agent?: string } }) {
  const user = await requireStaff()
  if (!user) redirect('/admin')
  const ik = await wieBenIk(user)
  if (!ik) redirect('/admin')
  const r = await leesRelease(createAdminSupabaseClient(), true)
  return (
    <KoppelClient
      naam={ik.naam}
      vanAgent={searchParams?.agent === '1'}
      beschikbaar={{ mac: r.mac?.versie ?? null, windows: r.windows?.versie ?? null }}
    />
  )
}
