import 'server-only'
import { cache } from 'react'
import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen } from '@/lib/alle-rijen'
import { vastBedrijfVan } from './weergave'
import { MEDIA, SOLUTIONS } from './model'
import { rijVanVast, meetingVanVast, netteId } from './afscherming'

/**
 * Wie aan één bedrijf vastzit (staff_members.bedrijven, 2 dec 2026) ziet enkel
 * wat zeker van dat bedrijf is. Strenger dan de weergave in de zijbalk: wat
 * Algemeen is of nog geen bedrijf heeft, ziet hij niet (tenzij het van hem is,
 * dat beslist elke plek zelf). Hoofdbeheerders en wie bij beide bedrijven
 * hoort: geen afscherming (vast = null).
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>
type Vast = typeof MEDIA | typeof SOLUTIONS

/** Lukt het lezen niet, dan een fout: nooit "geen beperking". */
export const vastVoor = cache(async (userId?: string | null): Promise<Vast | null> => {
  const v = await vastBedrijfVan(userId)
  return v === MEDIA || v === SOLUTIONS ? v : null
})

/** Strikt: enkel wat exact van het vaste bedrijf is. Zonder vast bedrijf altijd ja. */
export function vanVast(vast: string | null | undefined, bedrijf: string | null | undefined): boolean {
  return !vast || bedrijf === vast
}

/**
 * Klanten van een bedrijf: een kaart in de Pipeline, een contract, offerte of
 * factuur van dat bedrijf; bij Solutions ook een deal of de aanduiding op de klant; bij Media ook lopende
 * diensten (social media, website …). Per verzoek één keer gelezen. Lukt het lezen niet, dan een fout:
 * met een halve lijst zou iemand klanten van het andere bedrijf kunnen zien.
 */
export const klantenVanBedrijf = cache(async (bedrijf: Vast): Promise<Set<string>> => {
  const admin: Admin = createAdminSupabaseClient()
  const lees = async (tabel: string) =>
    (await alleRijen<{ client_id: string }>((a, b) => admin.from(tabel).select('client_id').eq('bedrijf', bedrijf).not('client_id', 'is', null).order('id').range(a, b))).map((r) => r.client_id)
  const extra = async (): Promise<string[]> => {
    if (bedrijf === SOLUTIONS) {
      const [deals, aangeduid] = await Promise.all([
        alleRijen<{ client_id: string }>((a, b) => admin.from('ngs_deals').select('client_id').not('client_id', 'is', null).is('verwijderd_op', null).order('id').range(a, b)),
        // Aangeduid als klant van NextGenSolutions (13 dec 2026).
        alleRijen<{ id: string; ngs_diensten: string[] | null }>((a, b) => admin.from('clients').select('id, ngs_diensten').order('id').range(a, b)),
      ])
      return [...deals.map((r) => r.client_id), ...aangeduid.filter((c) => (c.ngs_diensten ?? []).length > 0).map((c) => c.id)]
    }
    return (await alleRijen<{ client_id: string; active: boolean | null }>((a, b) => admin.from('client_services').select('client_id, active').order('id').range(a, b)))
      .filter((r) => r.active !== false).map((r) => r.client_id)
  }
  const delen = await Promise.all([lees('opdrachten'), lees('contracts'), lees('offertes'), lees('invoices'), extra()])
  return new Set(delen.flat().filter(Boolean))
})

/**
 * De klanten die DEZE gebruiker mag zien: die van zijn vaste bedrijf, en wie hij zelf aanmaakte of (bij Media) wie op Planning Media staat
 * zolang die klant niet bij het andere bedrijf hoort (een nieuwe klant heeft nog geen kaart).
 */
export const klantenVoor = cache(async (userId: string, vast: Vast): Promise<Set<string>> => {
  const [mijn, andere, zelf, planning] = await Promise.all([
    klantenVanBedrijf(vast),
    klantenVanBedrijf(vast === MEDIA ? SOLUTIONS : MEDIA),
    alleRijen<{ id: string }>((a, b) => createAdminSupabaseClient().from('clients').select('id').eq('created_by', userId).order('id').range(a, b)),
    vast === MEDIA ? alleRijen<{ client_id: string }>((a, b) => createAdminSupabaseClient().from('cp_klanten').select('client_id').eq('actief', true).order('client_id').range(a, b)) : [],
  ])
  return new Set([...mijn, ...[...zelf.map((r) => r.id), ...planning.map((r) => r.client_id)].filter((id) => !andere.has(id))])
})

/** Voor een lijst met klanten: wie aan één bedrijf vastzit krijgt enkel deze, null = geen beperking. */
export async function mijnKlanten(userId: string | null | undefined): Promise<Set<string> | null> {
  const vast = await vastVoor(userId)
  return vast ? (userId ? klantenVoor(userId, vast) : new Set()) : null
}

/** Mag deze gebruiker deze klant zien? Zonder vast bedrijf altijd. */
export async function magKlantZien(userId: string | null | undefined, clientId: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  const id = netteId(clientId)
  if (!id || !userId) return false
  return (await klantenVoor(userId, vast)).has(id)
}

/**
 * Mag deze gebruiker iets nieuws (kaart, deal, offerte, meeting) aan deze klant hangen? Een klant van
 * zijn vaste bedrijf, of een die nog bij geen bedrijf hoort (net aangemaakt). Nooit een klant die enkel
 * bij het andere bedrijf hoort: door hem te koppelen zou hij hem anders zelf zichtbaar maken.
 */
export async function magKlantKoppelen(userId: string | null | undefined, clientId: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast || !clientId) return true
  // De databank aanvaardt een id ook in hoofdletters; hier zou zo'n id bij geen enkel bedrijf lijken te horen.
  const id = netteId(clientId)
  if (!id) return false
  const [mijn, andere] = await Promise.all([klantenVanBedrijf(vast), klantenVanBedrijf(vast === MEDIA ? SOLUTIONS : MEDIA)])
  return mijn.has(id) || !andere.has(id)
}

const MAKER: Record<string, string> = { contracts: 'created_by', offertes: 'merk, created_by', invoices: 'created_by', recurring_invoices: 'created_by', shoot_briefings: 'created_by', opleveringen: 'aangemaakt_door' }

/**
 * Mag deze gebruiker dit contract, deze offerte, factuur, maandreeks, shoot of oplevering zien?
 * Zonder vast bedrijf altijd, zonder iets te lezen. Bestaat de rij niet: ja (de route zegt dat dan
 * zelf). Lukt het lezen niet: nee.
 */
export async function magRijZien(userId: string | null | undefined, tabel: 'contracts' | 'offertes' | 'invoices' | 'recurring_invoices' | 'shoot_briefings' | 'opleveringen', id: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast) return true
  if (!id) return false
  const { data, error } = await createAdminSupabaseClient().from(tabel).select(`bedrijf, ${MAKER[tabel]}`).eq('id', id).maybeSingle()
  if (error) return false
  return !data || rijVanVast(vast, userId, data as unknown as Parameters<typeof rijVanVast>[2])
}

/** Mag deze gebruiker deze meeting zien (de volledige rij uit klant_meetings)? Zelfde regel als de lijst in de Meeting Inplanner. */
export async function magMeetingZien(ik: { id: string; email?: string | null }, meeting: Parameters<typeof meetingVanVast>[2]): Promise<boolean> {
  return meetingVanVast(await vastVoor(ik.id), ik, meeting)
}

/** Voor een route die enkel bij één bedrijf hoort (zoals een pagina met vastBlok): een 403 voor wie aan het andere vastzit, anders null. */
export async function andersBedrijfFout(userId: string | null | undefined, bedrijf: Vast): Promise<NextResponse | null> {
  const vast = await vastVoor(userId)
  if (!vast || vast === bedrijf) return null
  return NextResponse.json({ error: `Dit hoort bij ${bedrijf === SOLUTIONS ? 'NextGenSolutions' : 'NextGenMedia'}.` }, { status: 403 })
}

/**
 * Mag deze gebruiker deze pipelinekaart zien? Zelfde regel als de Pipeline
 * (bedrijfVanKaart: merk, bedrijfsveld, diensten). Een kaart die niet bestaat: ja (de route
 * zegt dan zelf dat ze niet bestaat). Lukt het lezen niet: nee.
 */
export async function magKaartZien(userId: string | null | undefined, opdrachtId: string | null | undefined): Promise<boolean> {
  const vast = await vastVoor(userId)
  if (!vast || !opdrachtId) return true
  const { bedrijfVanKaart } = await import('@/lib/opdrachten-kanban')
  const { data, error } = await createAdminSupabaseClient().from('opdrachten').select('merk, bedrijf, diensten').eq('id', opdrachtId).maybeSingle()
  if (error) return false
  if (!data) return true
  return bedrijfVanKaart(data as { merk: string | null; bedrijf: string | null; diensten: string[] | null }) === vast
}
