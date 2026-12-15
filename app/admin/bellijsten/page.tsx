export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { BellijstenClient } from './bellijsten-client'

export const metadata: Metadata = { title: 'Bellijsten' }

/** Verkoop: bellijsten. Leads importeren, bellen vanuit de lijst of in focus mode, afspraak of terugbellen via de agenda. */
export default async function BellijstenPagina() {
  if (!(await magIk('sales', 'bekijken'))) redirect('/admin')
  return <BellijstenClient />
}
