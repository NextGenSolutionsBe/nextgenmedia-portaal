export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { laadAankoopFacturen } from '@/lib/aankoopfacturen/server'
import { AankoopfacturenClient } from './aankoopfacturen-client'

/**
 * Aankoopfacturen: pdf's van leveranciers uit info@ en invoices@, om te
 * downloaden voor Clearfacts en af te vinken. Enkel zaakvoerders.
 */
export default async function AankoopfacturenPagina() {
  const ik = await requireAdmin()
  if (!ik) redirect('/admin')
  const begin = await laadAankoopFacturen(createAdminSupabaseClient(), { status: 'te_verwerken' })
  return <AankoopfacturenClient begin={begin} />
}
