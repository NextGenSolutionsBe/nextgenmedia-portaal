export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { laadNgs } from '@/lib/ngs/server'
import { gefactureerdSolutions } from '@/lib/ngs/levering-server'
import { gemiddeldPerWorkflow } from '@/lib/ngs/audit-server'
import { CijfersClient } from './cijfers-client'
import { solutionsDoelen } from '@/lib/ritme/doelen-server'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'

/** NextGenSolutions: omzet en verkoopcijfers uit de eigen pipeline. Toegang: module nextgensolutions. */
export default async function NgsCijfersPagina() {
  // Hoort enkel bij NextGenSolutions: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgensolutions')
  if (blok) return blok
  const user = await requireStaff()
  if (!user) redirect('/admin')
  const admin = createAdminSupabaseClient()
  // Pipeline = prognose; gefactureerd = de facturen met bedrijf NextGenSolutions (fase 5, punt 29).
  // Trechter en doelcalculator (nieuwe werking fase 8): lukt het niet, dan zonder dat blok.
  const [data, gefactureerd, bespaard, doelen] = await Promise.all([laadNgs(admin, null), gefactureerdSolutions(admin), gemiddeldPerWorkflow(admin), solutionsDoelen(admin).catch(() => null)])
  const vandaag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  return <CijfersClient deals={data.deals} vandaag={vandaag} gefactureerd={gefactureerd} bespaard={bespaard} doelen={doelen} />
}
