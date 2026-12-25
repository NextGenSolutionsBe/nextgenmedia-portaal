import { safeMessage } from '@/lib/api-error'
import { NextResponse } from 'next/server'
import { requireAdmin, createAdminSupabaseClient } from '@/lib/supabase/server'
import { stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/**
 * Keuzelijst voor Projecten → Instellingen: in welke lijst van de Agenda de
 * taken en afspraken van een merk komen (versie 3: vroeger een ClickUp-lijst).
 * ADMIN-ONLY. Enkel lijsten die niet in een privéruimte staan.
 */
export async function GET() {
  try {
    if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [l, m, s] = await Promise.all([
      admin.from('ag_lijsten').select('id, naam, map_id, space_id, prive').is('verwijderd_op', null),
      admin.from('ag_mappen').select('id, naam, prive').is('verwijderd_op', null),
      admin.from('ag_spaces').select('id, naam, prive').is('verwijderd_op', null),
    ])
    // Zonder de mappen en spaces weten we niet wat privé is: dan geen lijsten.
    stopBijLeesfout(l, m, s)
    const mappen = new Map(((m.data ?? []) as { id: string; naam: string; prive: boolean | null }[]).map((x) => [x.id, x]))
    const spaces = new Map(((s.data ?? []) as { id: string; naam: string; prive: boolean | null }[]).map((x) => [x.id, x]))
    const lijsten = ((l.data ?? []) as { id: string; naam: string; map_id: string | null; space_id: string | null; prive: boolean | null }[])
      .filter((x) => !x.prive && !(x.map_id && mappen.get(x.map_id)?.prive) && !(x.space_id && spaces.get(x.space_id)?.prive))
      .map((x) => ({ id: x.id, pad: [x.space_id ? spaces.get(x.space_id)?.naam : null, x.map_id ? mappen.get(x.map_id)?.naam : null, x.naam].filter(Boolean).join(' › ') }))
      .sort((a, b) => a.pad.localeCompare(b.pad))
    return NextResponse.json({ ingesteld: true, leden: [], lijsten })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
