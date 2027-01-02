export const dynamic = 'force-dynamic'

import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/supabase/server'
import { laadPlanning } from '@/lib/financieel/planning/server'
import { PlanningClient } from './planning-client'

const TABS = ['overzicht', 'facturen', 'kosten', 'lonen', 'belastingen', 'advies', 'instellingen'] as const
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
  const gevraagd = Number(sp.jaar) || null
  const tab = (TABS as readonly string[]).includes(sp.tab ?? '') ? (sp.tab as PlanTab) : 'overzicht'
  const data = await laadPlanning(gevraagd)
  const maand = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.maand ?? '') && data.boekjaar.maanden.includes(sp.maand!) ? sp.maand! : null
  return <PlanningClient key={data.jaar} data={data} beginTab={tab} beginMaand={maand} />
}
