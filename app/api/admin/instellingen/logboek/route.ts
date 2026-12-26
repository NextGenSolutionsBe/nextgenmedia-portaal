import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { eisBeheer, schoonMetadata } from '@/lib/instellingen/api'
import { LOGBOEK_ENKEL_HOOFDBEHEERDERS } from '@/lib/instellingen/model'
import { dagGrenzen } from '@/lib/instellingen/logboek'

export const dynamic = 'force-dynamic'

const PER_PAGINA = 50

/** Beschikbare actiegroepen (eerste segment vóór de punt) voor de filter, uit het hele logboek. */
async function actiegroepen(admin: ReturnType<typeof createAdminSupabaseClient>, verborgen: readonly string[]): Promise<string[]> {
  const { data, error } = await admin.rpc('logboek_groepen', { p_verborgen: [...verborgen] })
  if (!error) return [...((data ?? []) as string[])].sort()
  // Zolang die functie nog niet in de databank staat: enkel uit de recentste regels.
  let groepQuery = admin.from('audit_log').select('action')
  for (const p of verborgen) groepQuery = groepQuery.not('action', 'like', `${p}%`)
  const { data: recent } = await groepQuery.order('created_at', { ascending: false }).limit(2000)
  return [...new Set(((recent ?? []) as { action: string }[]).map((r) => r.action.split('.')[0]))].sort()
}

/**
 * GET — activiteitenlogboek (audit_log), doorzoekbaar en filterbaar.
 *   ?q=tekst&actie=prefix&actor=email&van=YYYY-MM-DD&tot=YYYY-MM-DD&pagina=1
 * Gevoelige velden in de metadata worden vóór het antwoord weggehaald. Een beheerder
 * die geen hoofdbeheerder is, ziet de regels van de zaakvoerders niet.
 */
export async function GET(req: NextRequest) {
  try {
    const g = await eisBeheer(); if (!g.ok) return g.response
    const sp = req.nextUrl.searchParams
    const q = (sp.get('q') ?? '').trim().replace(/[,()%]/g, ' ').slice(0, 100)
    const actie = (sp.get('actie') ?? '').trim().slice(0, 80)
    const actor = (sp.get('actor') ?? '').trim().replace(/[,()%]/g, ' ').slice(0, 120)
    const van = (sp.get('van') ?? '').trim()
    const tot = (sp.get('tot') ?? '').trim()
    const pagina = Math.max(1, Number(sp.get('pagina') ?? '1') || 1)
    const { vanaf: vanIso, voor: totIso } = dagGrenzen(van, tot)
    const verborgen = g.persoon.isAdmin ? [] : LOGBOEK_ENKEL_HOOFDBEHEERDERS

    const admin = createAdminSupabaseClient()
    let query = admin.from('audit_log')
      .select('id, action, entity_type, entity_id, summary, actor_email, actor_role, metadata, ip, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
    if (q) query = query.or(`summary.ilike.%${q}%,action.ilike.%${q}%,entity_id.ilike.%${q}%,actor_email.ilike.%${q}%`)
    if (actie) query = query.like('action', `${actie}%`)
    if (actor) query = query.ilike('actor_email', `%${actor}%`)
    if (vanIso) query = query.gte('created_at', vanIso)
    if (totIso) query = query.lt('created_at', totIso)
    for (const p of verborgen) query = query.not('action', 'like', `${p}%`)
    const vanaf = (pagina - 1) * PER_PAGINA
    const [{ data, count, error }, groepen] = await Promise.all([query.range(vanaf, vanaf + PER_PAGINA - 1), actiegroepen(admin, verborgen)])
    if (error) throw new Error(error.message)

    const rijen = ((data ?? []) as Record<string, unknown>[]).map((r) => ({ ...r, metadata: schoonMetadata(r.metadata ?? {}) }))
    return NextResponse.json({ rijen, totaal: count ?? rijen.length, pagina, perPagina: PER_PAGINA, groepen })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
