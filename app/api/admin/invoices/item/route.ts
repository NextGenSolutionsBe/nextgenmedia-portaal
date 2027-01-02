import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { laadFactuurItem } from '@/lib/facturatie/item-server'
import { magItemZien } from '@/lib/facturatie/afscherming-server'

export const dynamic = 'force-dynamic'

/**
 * GET ?id=<inv:… | rec:…:YYYY-MM> — alles van één facturatie-item: klant met
 * facturatiegegevens, artikelen, mededeling, interne notitie, bijlagen en wat
 * er nog ontbreekt. Eén bron voor het detailvenster én de facturatieronde
 * (het laden zelf staat in lib/facturatie/item-server.ts, ook voor de pdf).
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!(await magItemZien(actor.id, id))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const r = await laadFactuurItem(createAdminSupabaseClient(), id)
    return NextResponse.json(r.body, { status: r.status })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
