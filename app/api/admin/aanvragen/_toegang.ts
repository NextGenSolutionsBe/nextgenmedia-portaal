import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'
import { rijOfFout } from '@/lib/leesfout'

/** Mag deze gebruiker deze aanvraag zien? Enkel wie aan één bedrijf vastzit, krijgt een controle. */
export async function magAanvraag(userId: string, id: string): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  const rij = rijOfFout(await createAdminSupabaseClient().from('klant_aanvragen').select('bedrijf').eq('id', id).maybeSingle())
  return !!rij && vanVast(vast, (rij as { bedrijf: string | null }).bedrijf)
}

export const nietGevonden = () => NextResponse.json({ error: 'Aanvraag niet gevonden.' }, { status: 404 })
