export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/supabase/server'
import { FiscaalClient } from './fiscaal-client'

/**
 * Boekhouding & Fiscaal: de fiscale kalender en takenlijst van de eenmanszaak
 * en NextGen Agency BV, met dezelfde taken als in de space "Boekhouding & Fiscaal"
 * van de agenda. Enkel zaakvoerders.
 */
export default async function FiscaalPagina({ searchParams }: { searchParams?: { taak?: string; tab?: string } }) {
  const ik = await requireAdmin()
  if (!ik) redirect('/admin')
  const taak = /^[0-9a-f-]{36}$/i.test(searchParams?.taak ?? '') ? searchParams!.taak! : null
  const tab = ['overzicht', 'lijst', 'kalender', 'instellingen'].includes(searchParams?.tab ?? '') ? (searchParams!.tab as 'overzicht' | 'lijst' | 'kalender' | 'instellingen') : 'overzicht'
  return <FiscaalClient openTaak={taak} beginTab={tab} />
}
