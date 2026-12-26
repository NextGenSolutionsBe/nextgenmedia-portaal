export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { magIk } from '@/lib/instellingen/laden'
import { StatistiekenClient } from './statistieken-client'

export const metadata: Metadata = { title: 'Verkoopstatistieken' }

/** Verkoopstatistieken: uren gebeld, belletjes, afspraken, closes en klantwaarde, per jaar en per maand. */
export default async function VerkoopstatistiekenPagina() {
  if (!(await magIk('verkoop_statistieken', 'bekijken'))) redirect('/admin')
  return <StatistiekenClient />
}
