import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { eisPersoneel, audit } from '@/lib/personeel/server'
import { isUuid } from '@/lib/personeel/invoer'
import { controleerProfiel, LEEG_PROFIEL } from '@/lib/team/rollen'
import { functieprofielVan, bewaarFunctieprofiel, studentUren } from '@/lib/team/rollen-server'
import { opNieuwste } from '@/lib/op-nieuwste'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/** GET — functieprofiel en, voor een student, de uren van dit kalenderjaar tegenover 650. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const g = await eisPersoneel('bekijken'); if (!g.ok) return g.response
    const { data: p, error: pFout } = await g.admin.from('personeel').select('type').eq('id', id).maybeSingle()
    nietTeLezen(pFout)
    if (!p) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
    const [profiel, student] = await Promise.all([
      functieprofielVan(g.admin, id),
      (p as { type: string | null }).type === 'student' ? studentUren(g.admin, id) : Promise.resolve(null),
    ])
    return NextResponse.json({ profiel, student })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** PUT { profiel, gezien } — het functieprofiel bewaren (gelogd in de geschiedenis van het dossier). `gezien` = wat het formulier toonde. */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const g = await eisPersoneel('aanpassen'); if (!g.ok) return g.response
    const b = (await req.json().catch(() => null)) as { profiel?: unknown; gezien?: unknown } | null
    const oud = await functieprofielVan(g.admin, id)
    const nieuw = controleerProfiel(opNieuwste(b?.profiel, b?.gezien, oud ?? LEEG_PROFIEL))
    await bewaarFunctieprofiel(g.admin, id, nieuw)
    await audit(g.admin, { personeel_id: id, entiteit: 'functieprofiel', actie: 'bijgewerkt', oud, nieuw, actor_email: g.persoon.email, actor_id: g.persoon.userId })
    return NextResponse.json({ ok: true, profiel: nieuw })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
