import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { AcFout, laadOverzicht, mapActie } from '@/lib/algemene-contracten/server'

export const dynamic = 'force-dynamic'

/** POST { actie: maak | hernoem | verwijder, id?, naam?, parent_id? }: mappen beheren (bij hernoem enkel wat verandert). Verwijderen laat de contracten staan, zonder map. */
export async function POST(req: NextRequest) {
  const user = await requireAdmin()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const admin = createAdminSupabaseClient()
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    // Enkel verplaatst: de map houdt haar naam zoals die nu is.
    if (b.actie === 'hernoem' && !('naam' in b)) {
      const m = rijOfFout(await admin.from('algemene_contract_mappen').select('naam').eq('id', String(b.id ?? '')).maybeSingle())
      if (!m) throw new AcFout('Deze map bestaat niet meer. Herlaad de pagina.', 404)
      b.naam = m.naam
    }
    await mapActie(admin, b, user.email ?? null)
    // De map is al bewaard: lukt het opnieuw lezen niet, dan is dat geen fout (het scherm ververst zelf).
    return NextResponse.json({ ok: true, ...(await laadOverzicht(admin).catch(() => null)) })
  } catch (e) {
    return e instanceof AcFout ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: safeMessage(e, 'mappen') }, { status: 500 })
  }
}
