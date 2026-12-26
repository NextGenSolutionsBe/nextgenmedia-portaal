import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { contentkalenderVan, syncContentNaarAgenda } from '@/lib/content/agenda-sync-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Contentkalender → Agenda (lib/content/agenda-sync-server.ts).
 * GET ?client_id= : waar de kalender in de agenda komt, of waarom het niet kan.
 * POST { client_id } : nu overzetten (gebeurt ook vanzelf na elke wijziging en in de planner).
 * Nooit een map of lijst aanmaken, nooit iets verwijderen.
 */
export async function GET(req: NextRequest) {
  if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const clientId = req.nextUrl.searchParams.get('client_id') ?? ''
    if (!UUID.test(clientId)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const l = await contentkalenderVan(createAdminSupabaseClient(), clientId)
    return NextResponse.json(l.ok ? { ok: true, pad: l.pad } : { ok: false, fout: l.fout })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as { client_id?: unknown }
    const clientId = typeof b.client_id === 'string' && UUID.test(b.client_id) ? b.client_id : null
    if (!clientId) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const r = await syncContentNaarAgenda(createAdminSupabaseClient(), clientId)
    if (!r.ok) return NextResponse.json({ ok: false, fout: r.fout }, { status: 409 })
    return NextResponse.json(r)
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
