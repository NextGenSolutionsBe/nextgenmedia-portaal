import 'server-only'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { leesVoorkeurRij } from '@/lib/instellingen/laden'
import { isBedrijfFilter, BEDRIJF_COOKIE, type BedrijfFilter } from './model'
import { getStaffRow, getUserRole } from '@/lib/supabase/server'
import { vastBedrijf } from '@/lib/team/rollen'

/**
 * Is deze werknemer beperkt tot één bedrijf (fase 4)? Dan is dat altijd de
 * weergave, wat de cookie of de voorkeur ook zegt. Hoofdbeheerders nooit.
 */
export const vastBedrijfVan = cache(async (userId?: string | null): Promise<BedrijfFilter | null> => {
  if (!userId) return null
  if ((await getUserRole(userId)) === 'admin') return null
  return vastBedrijf((await getStaffRow(userId))?.bedrijven ?? null)
})

/**
 * De eigen weergave Alles / Media / Solutions. Eerst de cookie (snel, geen
 * databank), anders de keuze in de voorkeuren (volgt je naar een ander
 * toestel), anders Alles.
 */
export const leesBedrijfFilter = cache(async (userId?: string | null): Promise<BedrijfFilter> => {
  const vast = await vastBedrijfVan(userId)
  if (vast) return vast
  try {
    const c = cookies().get(BEDRIJF_COOKIE)?.value
    if (isBedrijfFilter(c)) return c
  } catch { /* buiten een verzoek */ }
  if (userId) {
    const v = (await leesVoorkeurRij(userId)).bedrijfFilter
    if (isBedrijfFilter(v)) return v
  }
  return 'alles'
})

/**
 * De filter van een lijst (Klantcontracten, Offertes): standaard de weergave,
 * maar `?bedrijf=alle` toont alle bedrijven (2 dec 2026). Wie aan één bedrijf
 * vastzit, krijgt altijd dat bedrijf.
 */
export async function lijstWeergave(userId: string | null | undefined, vraag: string | null | undefined): Promise<{ filter: BedrijfFilter; weergave: BedrijfFilter; vast: boolean; alle: boolean }> {
  const vast = await vastBedrijfVan(userId)
  if (vast) return { filter: vast, weergave: vast, vast: true, alle: false }
  const weergave = await leesBedrijfFilter(userId)
  const alle = vraag === 'alle' && weergave !== 'alles'
  return { filter: alle ? 'alles' : weergave, weergave, vast: false, alle }
}
