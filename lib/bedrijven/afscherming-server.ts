import 'server-only'
import { cache } from 'react'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { vastBedrijfVan } from './weergave'
import { MEDIA, SOLUTIONS } from './model'

/**
 * Wie aan één bedrijf vastzit (staff_members.bedrijven, 2 dec 2026) ziet enkel
 * wat zeker van dat bedrijf is. Strenger dan de weergave in de zijbalk: wat
 * Algemeen is of nog geen bedrijf heeft, ziet hij niet (tenzij het van hem is,
 * dat beslist elke plek zelf). Hoofdbeheerders en wie bij beide bedrijven
 * hoort: geen afscherming (vast = null).
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>
type Vast = typeof MEDIA | typeof SOLUTIONS

export const vastVoor = cache(async (userId?: string | null): Promise<Vast | null> => {
  const v = await vastBedrijfVan(userId).catch(() => null)
  return v === MEDIA || v === SOLUTIONS ? v : null
})

/** Strikt: enkel wat exact van het vaste bedrijf is. Zonder vast bedrijf altijd ja. */
export function vanVast(vast: string | null | undefined, bedrijf: string | null | undefined): boolean {
  return !vast || bedrijf === vast
}

/**
 * Klanten van een bedrijf: een kaart in de Pipeline, een contract, offerte of
 * factuur van dat bedrijf; bij Solutions ook een deal of de aanduiding op de klant; bij Media ook lopende
 * diensten (social media, website …). Per verzoek één keer gelezen.
 */
export const klantenVanBedrijf = cache(async (bedrijf: Vast): Promise<Set<string>> => {
  const admin: Admin = createAdminSupabaseClient()
  const lees = async (tabel: string) => {
    try {
      const { data } = await admin.from(tabel).select('client_id').eq('bedrijf', bedrijf).not('client_id', 'is', null).limit(10000)
      return ((data ?? []) as { client_id: string }[]).map((r) => r.client_id)
    } catch { return [] }
  }
  const extra = async (): Promise<string[]> => {
    try {
      if (bedrijf === SOLUTIONS) {
        const [{ data }, { data: aangeduid }] = await Promise.all([
          admin.from('ngs_deals').select('client_id').not('client_id', 'is', null).is('verwijderd_op', null).limit(5000),
          // Aangeduid als klant van NextGenSolutions (13 dec 2026).
          admin.from('clients').select('id, ngs_diensten').limit(5000).then((r: { data: unknown }) => r, () => ({ data: [] })),
        ])
        return [
          ...((data ?? []) as { client_id: string }[]).map((r) => r.client_id),
          ...((aangeduid ?? []) as { id: string; ngs_diensten: string[] | null }[]).filter((c) => (c.ngs_diensten ?? []).length > 0).map((c) => c.id),
        ]
      }
      const { data } = await admin.from('client_services').select('client_id, active').limit(10000)
      return ((data ?? []) as { client_id: string; active: boolean | null }[]).filter((r) => r.active !== false).map((r) => r.client_id)
    } catch { return [] }
  }
  const delen = await Promise.all([lees('opdrachten'), lees('contracts'), lees('offertes'), lees('invoices'), extra()])
  return new Set(delen.flat().filter(Boolean))
})

/** Mag deze gebruiker deze klant zien? Zonder vast bedrijf altijd. */
export async function magKlantZien(userId: string | null | undefined, clientId: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  if (!clientId) return false
  return (await klantenVanBedrijf(vast)).has(clientId)
}

/**
 * Mag deze gebruiker deze pipelinekaart zien? Zelfde regel als de Pipeline
 * (bedrijfVanKaart: merk, bedrijfsveld, diensten). Een kaart die niet bestaat: ja (de route
 * zegt dan zelf dat ze niet bestaat).
 */
export async function magKaartZien(userId: string | null | undefined, opdrachtId: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast || !opdrachtId) return true
  const { bedrijfVanKaart } = await import('@/lib/opdrachten-kanban')
  const { data } = await createAdminSupabaseClient().from('opdrachten').select('merk, bedrijf, diensten').eq('id', opdrachtId).maybeSingle()
  if (!data) return true
  return bedrijfVanKaart(data as { merk: string | null; bedrijf: string | null; diensten: string[] | null }) === vast
}
