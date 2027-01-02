import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { leesVoorkeurRij } from '@/lib/instellingen/laden'
import { isBedrijfFilter, BEDRIJF_COOKIE, type BedrijfFilter } from './model'
import { createAdminSupabaseClient, getStaffRow, getUserRole } from '@/lib/supabase/server'
import { vastBedrijf } from '@/lib/team/rollen'

/**
 * Is deze werknemer beperkt tot één bedrijf (fase 4)? Dan is dat altijd de
 * weergave, wat de cookie of de voorkeur ook zegt. Hoofdbeheerders nooit.
 *
 * De middleware zocht het in dit verzoek meestal al op (header, een meegestuurde
 * gooit ze weg). Lukt het lezen niet, dan een fout: "niet gevonden" zou de
 * beperking anders stil laten wegvallen.
 */
export const vastBedrijfVan = cache(async (userId?: string | null): Promise<BedrijfFilter | null> => {
  if (!userId) return null
  try {
    const h = headers().get('x-ngm-vast')
    if (h?.startsWith(`${userId}:`)) return vastBedrijf([h.slice(userId.length + 1)])
  } catch { /* buiten een verzoek: gewoon opzoeken */ }
  if ((await getUserRole(userId)) === 'admin') return null
  const rij = await getStaffRow(userId)
  if (rij) return vastBedrijf(rij.bedrijven ?? null)
  const { data, error } = await createAdminSupabaseClient().from('staff_members').select('bedrijven').eq('auth_user_id', userId).maybeSingle()
  if (error) throw new Error('Je toegang kon even niet nagekeken worden. Probeer het zo opnieuw.')
  return vastBedrijf((data as { bedrijven?: unknown } | null)?.bedrijven ?? null)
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
