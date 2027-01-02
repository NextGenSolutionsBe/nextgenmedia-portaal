import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signedUrlMap } from '@/lib/supabase/server'
import { BUCKET, LOSSE_BESTANDEN } from '@/lib/client-uploads'
import { lijstOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { alleRijen } from '@/lib/alle-rijen'
import type { AdminUpload } from './uploads-view'

/**
 * Laden van klantuploads voor de admin — één plek voor de klantmap én de
 * map "Niet toegewezen", zodat de terugval zonder kolom map_id (migratie nog
 * niet gedraaid) en het tekenen van links niet twee keer geschreven staan.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any>

const KOLOMMEN = 'id, client_id, titel, beschrijving, bestandspad, bestandsnaam, mimetype, grootte, status, admin_notitie, door_naam, door_email, created_at, map_id'

export const MIST_TABEL = /client_uploads|does not exist|could not find/i

export type Klant = { id: string; naam: string; archived_at: string | null }

/** Alle klanten, met archiefdatum als de kolom bestaat. */
export async function laadKlanten(admin: Admin): Promise<Klant[]> {
  type Rij = { id: string; company_name: string | null; archived_at?: string | null }
  let { data, error } = await admin.from('clients').select('id, company_name, archived_at').order('company_name')
  if (error && /archived_at/i.test(error.message)) {
    const terugval = await admin.from('clients').select('id, company_name').order('company_name')
    data = terugval.data as unknown as typeof data
    error = terugval.error
  }
  stopBijLeesfout({ error })
  return ((data ?? []) as unknown as Rij[])
    .map((c) => ({ id: c.id, naam: c.company_name ?? '(zonder naam)', archived_at: c.archived_at ?? null }))
}

/**
 * Per klant: aantal bestanden en de jongste upload. Enkel twee kolommen,
 * zodat dit ook met duizenden bestanden een lichte vraag blijft.
 */
export async function laadTelling(admin: Admin): Promise<{
  perKlant: Map<string, { aantal: number; laatste: string | null }>
  error: { message: string } | null
}> {
  const perKlant = new Map<string, { aantal: number; laatste: string | null }>()
  // In blokken: de databank geeft er hoogstens 1000 per keer, en dan leek een map met enkel oudere bestanden leeg.
  let rijen: { client_id: string; created_at: string }[]
  try { rijen = await alleRijen((van, tot) => admin.from('client_uploads').select('client_id, created_at').order('id').range(van, tot)) } catch (e) { return { perKlant, error: { message: (e as Error).message } } }
  for (const r of rijen) {
    const huidig = perKlant.get(r.client_id)
    if (!huidig) perKlant.set(r.client_id, { aantal: 1, laatste: r.created_at })
    else { huidig.aantal++; if (!huidig.laatste || r.created_at > huidig.laatste) huidig.laatste = r.created_at }
  }
  return { perKlant, error: null }
}

/**
 * Uploads van één klant (of van een lijst client_id's die nergens meer bij
 * horen), met mapnaam en getekende link. Nieuwste eerst, hooguit 500.
 */
export async function laadUploads(
  admin: Admin,
  filter: { clientId: string } | { clientIds: string[] },
  naamVan: Map<string, string>,
): Promise<{ uploads: AdminUpload[]; error: { message: string } | null }> {
  const haal = (kolommen: string) => {
    let vraag = admin.from('client_uploads').select(kolommen)
    vraag = 'clientId' in filter ? vraag.eq('client_id', filter.clientId) : vraag.in('client_id', filter.clientIds)
    return vraag.order('created_at', { ascending: false }).limit(500)
  }

  if ('clientIds' in filter && filter.clientIds.length === 0) return { uploads: [], error: null }

  let { data, error } = await haal(KOLOMMEN)
  if (error && /map_id/i.test(error.message)) {
    ;({ data, error } = await haal(KOLOMMEN.replace(', map_id', '')))
  }
  if (error) return { uploads: [], error }

  const rijen = (data ?? []) as unknown as Record<string, unknown>[]
  const mapIds = [...new Set(rijen.map((r) => r.map_id).filter(Boolean))] as string[]
  const mapNaam = new Map<string, string>()
  if (mapIds.length > 0) {
    // Niet te lezen is een fout: anders lijkt alles in "Losse bestanden" te staan.
    const mapRijen = await lijstOfFout<{ id: string; naam: string }>(admin.from('client_upload_folders').select('id, naam').in('id', mapIds))
    for (const m of mapRijen) mapNaam.set(m.id, m.naam)
  }

  const urls = await signedUrlMap(admin, BUCKET, rijen.map((r) => String(r.bestandspad)), 60 * 60)

  const uploads = rijen.map((rij) => {
    const { bestandspad: _weg, ...rest } = rij
    void _weg
    return {
      ...rest,
      map_id: rij.map_id ? String(rij.map_id) : null,
      client_naam: naamVan.get(String(rij.client_id)) ?? '(onbekende klant)',
      map_naam: rij.map_id ? mapNaam.get(String(rij.map_id)) ?? LOSSE_BESTANDEN : LOSSE_BESTANDEN,
      url: urls.get(String(rij.bestandspad)) ?? null,
    } as AdminUpload
  })
  return { uploads, error: null }
}

/** Mappen van één klant, voor de mapkeuze bij het uploaden. */
export async function laadMappen(admin: Admin, clientId: string): Promise<{ id: string; naam: string }[]> {
  return lijstOfFout<{ id: string; naam: string }>(admin.from('client_upload_folders').select('id, naam').eq('client_id', clientId).order('naam'))
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

/** Vaste route-naam voor de map met bestanden zonder bestaande klant. */
export const NIET_TOEGEWEZEN = 'niet-toegewezen'
