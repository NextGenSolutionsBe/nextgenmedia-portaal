import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { logContractEvent } from '@/lib/contract-audit'
import { UitvoeringFout, zetContractSoort } from '@/lib/uitvoering/server'
import { ngsSoortLabel } from '@/lib/uitvoering/model'

export const dynamic = 'force-dynamic'

/**
 * POST { soort: 'audit' | 'implementatie' | 'anders' | null } — de soort van een
 * contract van NextGenSolutions (30 nov 2026). Bepaalt welke kaart er op Projecten
 * komt zodra het project in uitvoering gaat. Verandert niets aan het contract zelf.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  if (!(await magRijZien(user.id, 'contracts', params.id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
  try {
    const b = (await req.json().catch(() => ({}))) as { soort?: unknown }
    const admin = createAdminSupabaseClient()
    await zetContractSoort(admin, params.id, b.soort ?? null)
    await logContractEvent(admin, params.id, 'soort_gewijzigd', { actor: user.email ?? user.id, meta: { ngs_soort: b.soort ?? null, regel: `Soort: ${ngsSoortLabel(String(b.soort ?? '')) ?? 'niet gekozen'}` } }).catch(() => null)
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof UitvoeringFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'contract-soort') }, { status: 500 })
  }
}
