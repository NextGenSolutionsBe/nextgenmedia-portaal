import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, getSessionUser } from '@/lib/supabase/server'
import { interneRol } from '@/lib/twofa/server'
import { safeMessage } from '@/lib/api-error'
import { vandaagBrussel } from '@/lib/content/deadline-model'
import { bevestigShoot, ShootFout } from '@/lib/shoots/server'

export const dynamic = 'force-dynamic'

/**
 * POST: wie het shootplan per mail kreeg, bevestigt de shoot (enkel met de
 * persoonlijke link: eigen controle op de token, niet verlopen). Eén keer per
 * link; opnieuw klikken geeft het eerste moment terug. Iemand van het team die
 * de link opent, bevestigt niet in naam van de ontvanger.
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  try {
    const ik = await getSessionUser().catch(() => null)
    // Niet te lezen of je van het team bent is een fout (hieronder): bevestigen kan maar één keer en blijft staan.
    if (ik && (await interneRol(ik.id))) {
      return NextResponse.json({ error: 'Je bekijkt dit als team. Enkel de ontvanger kan de shoot bevestigen.' }, { status: 403 })
    }
    const r = await bevestigShoot(createAdminSupabaseClient(), token, vandaagBrussel())
    return NextResponse.json({ ok: true, ...r }, { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
  } catch (e) {
    if (e instanceof ShootFout) return NextResponse.json({ error: e.status < 500 ? e.message : safeMessage(e, 'shoot.bevestigen') }, { status: e.status })
    return NextResponse.json({ error: 'Bevestigen lukte niet. Probeer het zo opnieuw.' }, { status: 500 })
  }
}
