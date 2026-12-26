import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { leesOfferteInspraak } from '@/lib/offerte-inspreken-server'
import { fout } from '../_fout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Een ingesproken of getypte offerte laten lezen (2 dec 2026).
 *  POST { tekst } → { voorstel } voor de offerte-editor. Bewaart niets.
 * Module offertes (middleware op /api/admin/offertes).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const body = await req.json().catch(() => ({})) as { tekst?: unknown }
    const meta = (user.user_metadata ?? {}) as { voornaam?: unknown }
    const spreker = typeof meta.voornaam === 'string' && meta.voornaam.trim() ? meta.voornaam.trim().slice(0, 40) : null
    const voorstel = await leesOfferteInspraak(createAdminSupabaseClient(), body.tekst, { userId: user.id, spreker })
    return NextResponse.json({ voorstel }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fout(e, 'offertes.inspreken.POST') }
}
