import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin, requireStaff } from '@/lib/supabase/server'
import { andersBedrijfFout, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { MEDIA } from '@/lib/bedrijven/model'
import { framerConfigured, framerApiKey, diagnoseFramer, probeWriteFramer } from '@/lib/framer-cms'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Adres en sleutel van de Framer-site van deze klant, of het antwoord waarom het niet kan. */
async function koppeling(id: string): Promise<{ url: string; key: string } | NextResponse> {
  const { data: client, error } = await createAdminSupabaseClient()
    .from('clients').select('id, framer_project_url, framer_api_key').eq('id', id).maybeSingle()
  nietTeLezen(error)
  if (!client) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
  if (!framerConfigured(client)) return NextResponse.json({ error: 'Framer nog niet geconfigureerd' }, { status: 400 })
  return { url: client.framer_project_url as string, key: framerApiKey(client) }
}

// GET — diagnose: ruwe Framer-respons (collecties + velden + 1-2 items) zodat we
// de exacte veldshapes kunnen bevestigen. Admin/staff-only, enkel lezen.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    const anders = await andersBedrijfFout(actor.id, MEDIA)
    if (anders) return anders
    if (!(await magKlantZien(actor.id, id))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const k = await koppeling(id)
    if (k instanceof NextResponse) return k
    const result = await diagnoseFramer(k.url, k.key)
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST — schrijftest (voegt tijdelijk 1 testitem toe + ruimt op) om te bepalen
// welke fieldData-vorm Framer accepteert. ?collection=<id> optioneel. Nooit via
// GET: een gewone link zou dan al in de site van de klant schrijven.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    const k = await koppeling(id)
    if (k instanceof NextResponse) return k
    const probe = await probeWriteFramer(k.url, k.key, req.nextUrl.searchParams.get('collection') ?? undefined)
    return NextResponse.json({ ok: true, probe })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
