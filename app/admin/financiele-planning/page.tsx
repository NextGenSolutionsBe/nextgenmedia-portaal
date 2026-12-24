export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/supabase/server'
import { laadPlanning } from '@/lib/financieel/planning/server'
import { PlanningClient } from './planning-client'

const TABS = ['overzicht', 'kosten', 'lonen', 'belastingen', 'advies', 'instellingen'] as const
export type PlanTab = (typeof TABS)[number]

/**
 * Financiële planning (24 dec 2026): omzet uit de facturen, kosten uit Kosten
 * en bij de facturen, de lonen van de vennoten (netto → wat het de BV kost),
 * winst tegenover het doel, vennootschapsbelasting, sociale bijdragen, btw en
 * wat uitkeren oplevert. Enkel zaakvoerders.
 */
export default async function FinancielePlanningPagina({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const ik = await requireAdmin()
  if (!ik) redirect('/admin')
  const sp = await searchParams
  const ditJaar = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 4))
  const jaren = Array.from({ length: Math.max(4, ditJaar + 3 - 2026 + 1) }, (_, i) => 2026 + i)
  const gevraagd = Number(sp.jaar)
  const jaar = jaren.includes(gevraagd) ? gevraagd : Math.max(2027, ditJaar)
  const tab = (TABS as readonly string[]).includes(sp.tab ?? '') ? (sp.tab as PlanTab) : 'overzicht'
  const data = await laadPlanning(jaar)
  return <PlanningClient key={jaar} data={data} jaren={jaren} beginTab={tab} />
}
