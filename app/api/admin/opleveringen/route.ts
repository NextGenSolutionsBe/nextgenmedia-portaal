import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { vastVoor, klantenVoor, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { bedrijfVanKaart } from '@/lib/opdrachten-kanban'
import { laadOpleveringen } from '@/lib/opleveringen-server'
import { MAX_REVISIES_STANDAARD, soortVan } from '@/lib/opleveringen'
import { brandingKoppeling } from '@/lib/branding/server'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

const MIST = /oplevering|does not exist|could not find/i
const HINT = 'De tabellen voor opleveringen bestaan nog niet. Draai supabase/migrations/99999999_SYNC_ALL.sql.'

/** GET — alle opleveringen (?archief=1 ook de gearchiveerde), plus klanten en opdrachten om te koppelen. */
export async function GET(req: NextRequest) {
  try {
    const persoon = await magIk('opleveringen', 'bekijken')
    if (!persoon) return NextResponse.json({ error: 'Geen toegang.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const archief = req.nextUrl.searchParams.get('archief') === '1'
    const vast = await vastVoor(persoon.userId)
    const [lijst, alleKlanten, alleOpdrachten, mijn] = await Promise.all([
      laadOpleveringen(admin, { archief }).catch((e) => { if (MIST.test(String(e?.message))) return null; throw e }),
      admin.from('clients').select('id, company_name, contact_name, email').is('archived_at', null).order('company_name'),
      admin.from('opdrachten').select('id, titel, client_id, status, merk, bedrijf, diensten').not('client_id', 'is', null).order('created_at', { ascending: false }).limit(500),
      vast ? klantenVoor(persoon.userId, vast) : null,
    ])
    stopBijLeesfout(alleKlanten, alleOpdrachten)
    // Wie aan één bedrijf vastzit, ziet enkel de opleveringen, klanten en kaarten van dat bedrijf.
    const klanten = (alleKlanten.data ?? []).filter((k) => !mijn || mijn.has(k.id))
    const opdrachten = (alleOpdrachten.data ?? []).filter((o) => !vast || bedrijfVanKaart(o) === vast)
      .map((o) => ({ id: o.id, titel: o.titel, client_id: o.client_id, status: o.status }))
    const zichtbaar = lijst?.filter((o) => rijVanVast(vast, persoon.userId, o) || (!o.bedrijf && !!mijn?.has(o.client_id)))
    if (!zichtbaar) return NextResponse.json({ opleveringen: [], klanten, opdrachten: [], hint: HINT })
    return NextResponse.json({ opleveringen: zichtbaar, klanten, opdrachten }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'opleveringen.GET') }, { status: 500 }) }
}

/**
 * POST { client_id, titel, soort?, omschrijving?, opdracht_id?, max_revisies?, branding_offerte_id?, branding_fase? }
 * Nieuwe oplevering met een lege eerste versie. Met een brandingofferte van
 * dezelfde klant hoort ze bij dat traject (concept of eindoplevering).
 */
export async function POST(req: NextRequest) {
  try {
    const persoon = await magIk('opleveringen', 'toevoegen')
    if (!persoon) return NextResponse.json({ error: 'Je mag geen opleveringen toevoegen.' }, { status: 403 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const titel = String(b.titel ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!titel) return NextResponse.json({ error: 'Geef de oplevering een titel, bv. "Aftermovie zomerfeest".' }, { status: 400 })
    const clientId = String(b.client_id ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(clientId)) return NextResponse.json({ error: 'Kies de klant.' }, { status: 400 })
    if (!(await magKlantZien(persoon.userId, clientId))) return NextResponse.json({ error: 'Die klant bestaat niet.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: k, error: kFout } = await admin.from('clients').select('id').eq('id', clientId).maybeSingle()
    nietTeLezen(kFout)
    if (!k) return NextResponse.json({ error: 'Die klant bestaat niet.' }, { status: 400 })
    const opdracht = /^[0-9a-f-]{36}$/i.test(String(b.opdracht_id ?? '')) ? String(b.opdracht_id) : null
    const max = Number.isInteger(Number(b.max_revisies)) ? Math.max(0, Math.min(10, Number(b.max_revisies))) : MAX_REVISIES_STANDAARD
    const rij: Record<string, unknown> = {
      client_id: clientId, opdracht_id: opdracht, titel, omschrijving: String(b.omschrijving ?? '').trim().slice(0, 4000) || null,
      max_revisies: max, aangemaakt_door: persoon.naam || persoon.email || null, soort: soortVan(b.soort),
    }
    const branding = await brandingKoppeling(admin, clientId, b)
    if ('fout' in branding) return NextResponse.json({ error: branding.fout }, { status: 400 })
    Object.assign(rij, branding.velden)
    let { data: o, error } = await admin.from('opleveringen').insert(rij).select('id').single()
    // Vóór de migratie bestaan de kolommen soort of branding nog niet: dan zonder.
    if (error && /branding/.test(error.message)) { delete rij.branding_offerte_id; delete rij.branding_fase; ({ data: o, error } = await admin.from('opleveringen').insert(rij).select('id').single()) }
    if (error && /soort/.test(error.message)) { delete rij.soort; ({ data: o, error } = await admin.from('opleveringen').insert(rij).select('id').single()) }
    if (error) throw new Error(MIST.test(error.message) ? HINT : error.message)
    const { error: ev } = await admin.from('oplevering_versies').insert({ oplevering_id: (o as { id: string }).id, nummer: 1 })
    if (ev) throw new Error(ev.message)
    return NextResponse.json({ id: (o as { id: string }).id })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'opleveringen.POST') }, { status: 500 }) }
}

