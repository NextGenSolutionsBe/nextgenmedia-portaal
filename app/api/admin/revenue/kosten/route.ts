import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { laadKosten } from '@/lib/boekhouding/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const isDag = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

/**
 * GET ?van=YYYY-MM-DD&tot=YYYY-MM-DD — kosten per categorie voor de
 * Omzetrapportage (tab Kosten). Enkel lezen. Bron: de boekhouding zodra die
 * gekoppeld is (lib/boekhouding), anders Kosten, Aankopen en kosten bij facturen.
 */
export async function GET(req: NextRequest) {
  try {
    if (!(await magIk('finance', 'bekijken'))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const van = req.nextUrl.searchParams.get('van'), tot = req.nextUrl.searchParams.get('tot')
    if (!isDag(van) || !isDag(tot) || van > tot) return NextResponse.json({ error: 'Geef een geldige periode (van/tot).' }, { status: 400 })
    if (Number(tot.slice(0, 4)) - Number(van.slice(0, 4)) > 15) return NextResponse.json({ error: 'De periode is te lang.' }, { status: 400 })
    return NextResponse.json(await laadKosten(createAdminSupabaseClient(), van, tot))
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}
