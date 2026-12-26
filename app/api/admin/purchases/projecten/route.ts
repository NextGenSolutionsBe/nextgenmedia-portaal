import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { stopBijLeesfout } from '@/lib/leesfout'
import { bedrijfVanKaart, projectNaam } from '@/lib/opdrachten-kanban'
import { magKlantZien, vanVast, vastVoor } from '@/lib/bedrijven/afscherming-server'

export const dynamic = 'force-dynamic'

/**
 * De projecten (kaarten op Projecten) van één klant, om een aankoop of kost
 * aan een project te hangen (verbeterplan fase 7, punt 80). Enkel id en naam.
 * Wie aan één bedrijf vastzit: enkel zijn klanten, en van een gedeelde klant enkel zijn kaarten.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('client_id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ projecten: [] })
    const vast = await vastVoor(actor.id)
    if (vast && !(await magKlantZien(actor.id, id))) return NextResponse.json({ projecten: [] })
    const admin = createAdminSupabaseClient()
    const [kaarten, klant] = await Promise.all([
      admin.from('opdrachten').select('id, titel, diensten, status, merk, bedrijf, created_at').eq('client_id', id).order('created_at', { ascending: false }).limit(50),
      admin.from('clients').select('company_name').eq('id', id).maybeSingle(),
    ])
    stopBijLeesfout(kaarten, klant)
    const projecten = ((kaarten.data ?? []) as { id: string; titel: string | null; diensten: string[] | null; status: string | null; merk: string | null; bedrijf: string | null }[])
      .filter((p) => vanVast(vast, vast && bedrijfVanKaart(p)))
      .map((p) => ({ id: p.id, naam: projectNaam(klant.data?.company_name ?? null, p.diensten, p.titel), status: p.status }))
    return NextResponse.json({ projecten })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}
