import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { bestaandeFacturatie, planFacturenUitContract, voegFacturenToe, voorstelFacturen } from '@/lib/facturatie/contract-plan-server'
import { leesOnderhoud } from '@/lib/facturatie/onderhoud-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Facturen uit het getekende contract.
 *  GET  → de laatste poging (gepland, onvolledig of fout) en of er al facturen zijn.
 *  GET  ?voorstel=1 → Slim invullen: het contract lezen en de facturen voorstellen
 *         (ook vóór ondertekening of als er al facturen zijn; wat er al staat is aangeduid).
 *  GET  ?onderhoud=1 → enkel wat het contract over onderhoud en hosting zegt.
 *  POST → nu (opnieuw) plannen. Nooit dubbels: heeft het contract al facturen,
 *         dan gebeurt er niets.
 *  POST { facturen: [...] } → de gekozen (en eventueel aangepaste) facturen toevoegen als Te factureren.
 * Rechten: contracts.bekijken (GET), contracts.aanpassen (POST).
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await magIk('contracts', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!(await magRijZien(actor.userId, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (req.nextUrl.searchParams.get('onderhoud') === '1') return NextResponse.json(await leesOnderhoud(admin, id))
    if (req.nextUrl.searchParams.get('voorstel') === '1') return NextResponse.json(await voorstelFacturen(admin, id))
    // Dezelfde telling als bij het plannen: ook een maandreeks of een samengevoegde factuur telt, en de facturen uit
    // de brandingofferte of van de deal als ze heel het contract dekken.
    const [log, facturen] = await Promise.all([
      admin.from('contract_facturatie_log').select('sync_status, fout, details, created_at').eq('contract_id', id).eq('gebeurtenis', 'facturen_plannen').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      bestaandeFacturatie(admin, id, { heelContract: true }),
    ])
    return NextResponse.json({ laatste: rijOfFout(log), facturen })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await magIk('contracts', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om facturen aan een contract toe te voegen.' }, { status: 403 })
    const { id } = await params
    if (!(await magRijZien(actor.userId, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const b = await req.json().catch(() => null) as { facturen?: unknown } | null
    if (b && Array.isArray(b.facturen)) return NextResponse.json(await voegFacturenToe(createAdminSupabaseClient(), id, b.facturen, { door: actor.email ?? null, userId: actor.userId }))
    const r = await planFacturenUitContract(createAdminSupabaseClient(), id, { door: actor.email ?? null, userId: actor.userId })
    return NextResponse.json(r)
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
