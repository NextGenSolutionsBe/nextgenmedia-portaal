import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { bewaarPlanning, bewaarBoekjaar, bewaarHandFactuur, zetHandFactuurWeg } from '@/lib/financieel/planning/server'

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
      await bewaarBoekjaar({ eerste_start: b.eerste_start, eerste_einde: b.eerste_einde, einde: b.einde, gezien: b.gezien && typeof b.gezien === 'object' ? b.gezien : null })
      await logAudit({ action: 'fiscaal.boekjaar', entityType: 'app_settings', entityId: 'fiscaal', actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req), metadata: { eerste_start: b.eerste_start, eerste_einde: b.eerste_einde, einde: b.einde } }).catch(() => null)
      try { revalidatePath('/admin/financiele-planning'); revalidatePath('/admin/fiscaal') } catch { }
      return NextResponse.json({ ok: true })
    }
    if (b.actie === 'factuur.bewaar') {
      // Een factuur van vóór de app (oude boekhouding) zelf invoeren. Raakt geen factuur in Facturen.
      const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null
      const rij = await bewaarHandFactuur(id, b.factuur, { id: ik.id, email: ik.email ?? null })
      await logAudit({ action: id ? 'financiele_planning.factuur_aangepast' : 'financiele_planning.factuur_ingevoerd', entityType: 'financiele_planning_facturen', entityId: rij.id, actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req), metadata: { factuurnummer: rij.factuurnummer, factuurdatum: rij.factuurdatum, bedrag_excl: rij.bedrag_excl } }).catch(() => null)
      try { revalidatePath('/admin/financiele-planning') } catch { }
      return NextResponse.json({ ok: true, factuur: rij })
    }
    if (b.actie === 'factuur.weg' || b.actie === 'factuur.terug') {
      const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null
      if (!id) return NextResponse.json({ error: 'Onbekende factuur' }, { status: 400 })
      const weg = b.actie === 'factuur.weg'
      await zetHandFactuurWeg(id, weg, ik.email ?? null)
      await logAudit({ action: weg ? 'financiele_planning.factuur_weg' : 'financiele_planning.factuur_terug', entityType: 'financiele_planning_facturen', entityId: id, actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req) }).catch(() => null)
      try { revalidatePath('/admin/financiele-planning') } catch { }
      return NextResponse.json({ ok: true })
    }
    if (b.actie !== 'instellingen') return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
    const waarde = await bewaarPlanning(b.instellingen, b.gezien)
    await logAudit({ action: 'financiele_planning.instellingen', entityType: 'app_settings', entityId: 'financiele_planning', actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ...requestMeta(req) }).catch(() => null)
    try { revalidatePath('/admin/financiele-planning') } catch { }
    return NextResponse.json({ ok: true, instellingen: waarde })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}
