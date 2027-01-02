import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { mijnContractIds } from '@/lib/contracten/zicht-server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { bepaalBuren } from '@/lib/contract-navigatie'

export const dynamic = 'force-dynamic'

/**
 * GET ?id= — vorige/volgende contract in de standaardvolgorde van het overzicht
 * (nieuwste eerst). Enkel de terugval wanneer de detailpagina rechtstreeks
 * geopend werd (geen overzichtscontext in de sessie). Laadt alleen id's.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const [{ data, error }, mijn] = await Promise.all([
      admin.from('contracts').select('id').order('created_at', { ascending: false }).limit(1000),
      mijnContractIds(user.id),
    ])
    if (error) throw new Error(error.message)
    const ids = ((data ?? []) as { id: string }[]).map((c) => c.id).filter((x) => !mijn || mijn.has(x))
    return NextResponse.json({ ...bepaalBuren(ids, id), bron: 'standaard' })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
