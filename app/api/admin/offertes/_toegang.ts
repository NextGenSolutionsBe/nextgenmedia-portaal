import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magKaartZien, magKlantKoppelen, magRijZien, vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'

/** Zelfde antwoord voor een offerte die niet bestaat en voor een van het andere bedrijf. */
export const nietGevonden = () => NextResponse.json({ error: 'Offerte niet gevonden.' }, { status: 404 })

/** Mag deze gebruiker deze offerte zien? Zonder vast bedrijf altijd, zonder iets te lezen. */
export const magOfferte = (userId: string, id: string) => magRijZien(userId, 'offertes', id)

/** Mag deze gebruiker dit sjabloon gebruiken of aanpassen? Zonder vast bedrijf altijd, zonder iets te lezen. */
export async function magSjabloon(userId: string, id: string): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  const { data } = await createAdminSupabaseClient().from('offerte_sjablonen').select('merk').eq('id', id).maybeSingle()
  return !!data && vanVast(vast, (data as { merk: string | null }).merk)
}

/**
 * Een offerte (of voorbeeld) maken of aanpassen als je aan één bedrijf vastzit: ze is altijd van dat
 * bedrijf, op een kaart die je ziet, en nooit voor een klant die enkel bij het andere bedrijf hoort.
 * null = in orde. Zonder vast bedrijf verandert er niets.
 */
export async function controleerInvoer(userId: string, b: Record<string, unknown>): Promise<NextResponse | null> {
  const vast = await vastVoor(userId)
  if (!vast) return null
  b.merk = vast
  // De databank ziet geen verschil tussen hoofdletters en kleine letters in een id, de lijst met klanten wel.
  if (typeof b.client_id === 'string') b.client_id = b.client_id.trim().toLowerCase()
  const tekst = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const sjabloonId = tekst(b.sjabloon_id)
  const [klant, kaart, sjabloon] = await Promise.all([
    magKlantKoppelen(userId, tekst(b.client_id)), magKaartZien(userId, tekst(b.opdracht_id)), sjabloonId ? magSjabloon(userId, sjabloonId) : true,
  ])
  const wat = !klant ? 'Die klant' : !kaart ? 'Dat project' : !sjabloon ? 'Dat sjabloon' : null
  return wat ? NextResponse.json({ error: `${wat} hoort niet bij jouw bedrijf.` }, { status: 403 }) : null
}
