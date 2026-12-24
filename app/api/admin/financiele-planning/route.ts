import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { bewaarPlanning, bewaarBoekjaar } from '@/lib/financieel/planning/server'

export const dynamic = 'force-dynamic'

/**
 * Financiële planning (enkel zaakvoerders): de instellingen bewaren (netto-
 * lonen per vennoot met hun startmaand, het doel per maand, gemeentebelasting,
 * beheerskost van het sociaal verzekeringsfonds, VVPR-bis ja of nee). De
 * cijfers zelf komen uit Facturen en Kosten; hier verandert niets daaraan.
 */
export async function POST(req: NextRequest) {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  try {
    if (b.actie === 'boekjaar') {
      // Het boekjaar staat in Boekhouding & Fiscaal (één plek); de fiscale taken volgen mee.
      await bewaarBoekjaar({ eerste_start: b.eerste_start, eerste_einde: b.eerste_einde, einde: b.einde })
      await logAudit({ action: 'fiscaal.boekjaar', entityType: 'app_settings', entityId: 'fiscaal', actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req), metadata: { eerste_start: b.eerste_start, eerste_einde: b.eerste_einde, einde: b.einde } }).catch(() => null)
      try { revalidatePath('/admin/financiele-planning'); revalidatePath('/admin/fiscaal') } catch { }
      return NextResponse.json({ ok: true })
    }
    if (b.actie !== 'instellingen') return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
    const waarde = await bewaarPlanning(b.instellingen)
    await logAudit({ action: 'financiele_planning.instellingen', entityType: 'app_settings', entityId: 'financiele_planning', actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req) }).catch(() => null)
    try { revalidatePath('/admin/financiele-planning') } catch { }
    return NextResponse.json({ ok: true, instellingen: waarde })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}
