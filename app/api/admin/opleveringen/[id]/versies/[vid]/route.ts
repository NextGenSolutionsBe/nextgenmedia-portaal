import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { magOpleveringZien } from '@/lib/opleveringen-toegang'
import { wisBestanden } from '@/lib/opleveringen-server'
import { nieuweVervaldatum } from '@/lib/opleveringen'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { controleVoor } from '@/lib/team/medewerkers-server'

export const dynamic = 'force-dynamic'
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v)

/**
 * PATCH { bericht?, is_finaal?, publiceer?, verleng? }
 * Publiceren deelt de versie met de klant: vanaf dan 3 dagen beschikbaar.
 * Verlengen zet de termijn opnieuw op 3 dagen vanaf nu (zolang de bestanden er nog zijn).
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; vid: string }> }) {
  try {
    const persoon = await magIk('opleveringen', 'aanpassen')
    if (!persoon) return NextResponse.json({ error: 'Je mag dit niet aanpassen.' }, { status: 403 })
    const { id, vid } = await params
    if (!isUuid(id) || !isUuid(vid)) return NextResponse.json({ error: 'Onbekende versie.' }, { status: 400 })
    if (!(await magOpleveringZien(persoon.userId, id))) return NextResponse.json({ error: 'Oplevering niet gevonden.' }, { status: 404 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const admin = createAdminSupabaseClient()
    const { data: v, error: vFout } = await admin.from('oplevering_versies').select('id, gepubliceerd_op, verwijderd_op').eq('id', vid).eq('oplevering_id', id).maybeSingle()
    nietTeLezen(vFout)
    if (!v) return NextResponse.json({ error: 'Versie niet gevonden.' }, { status: 404 })
    const versie = v as { gepubliceerd_op: string | null; verwijderd_op: string | null }
    const patch: Record<string, unknown> = {}
    if ('bericht' in b) patch.bericht = String(b.bericht ?? '').trim().slice(0, 4000) || null
    if ('is_finaal' in b) patch.is_finaal = b.is_finaal === true
    // De bewaartermijn komt uit Instellingen → Werking → Opleveringen.
    const bewaarDagen = b.publiceer === true || b.verleng === true ? (await leesInstellingen(true)).werking.opleveringen.bewaar_dagen : undefined
    if (b.publiceer === true) {
      if (versie.gepubliceerd_op) return NextResponse.json({ error: 'Deze versie is al gedeeld.' }, { status: 400 })
      // De eerste keren nakijken (versie 3, fase 4): zolang de teller van de medewerker onder de drempel staat, eerst Ter controle.
      // Welke teller telt, zegt het bedrijf: niet te lezen is dus een fout, nooit "Media".
      const o = rijOfFout(await admin.from('opleveringen').select('titel, bedrijf').eq('id', id).maybeSingle()) as { titel?: string; bedrijf?: string | null } | null
      const controle = await controleVoor(persoon.userId, { soort: o?.bedrijf === 'nextgensolutions' ? 'solutions_oplevering' : 'media_oplevering', ref: `oplevering:${vid}`, titel: o?.titel ?? 'Oplevering', href: `/admin/opleveringen?oplevering=${id}` })
      if (controle) return NextResponse.json(controle.body, { status: controle.status })
      const { data: bs } = await admin.from('oplevering_bestanden').select('status').eq('versie_id', vid)
      const lijst = (bs ?? []) as { status: string }[]
      if (!lijst.some((x) => x.status === 'klaar')) return NextResponse.json({ error: 'Laad eerst minstens één bestand op.' }, { status: 400 })
      if (lijst.some((x) => x.status !== 'klaar')) return NextResponse.json({ error: 'Er wordt nog een bestand opgeladen. Wacht tot alles klaar is.' }, { status: 400 })
      Object.assign(patch, { gepubliceerd_op: new Date().toISOString(), gepubliceerd_door: persoon.naam || persoon.email || null, verloopt_op: nieuweVervaldatum(new Date(), bewaarDagen) })
    }
    if (b.verleng === true) {
      if (!versie.gepubliceerd_op) return NextResponse.json({ error: 'Deel de versie eerst.' }, { status: 400 })
      if (versie.verwijderd_op) return NextResponse.json({ error: 'De bestanden zijn al weggehaald. Laad ze opnieuw op in een nieuwe versie.' }, { status: 400 })
      patch.verloopt_op = nieuweVervaldatum(new Date(), bewaarDagen)
    }
    if (!Object.keys(patch).length) return NextResponse.json({ ok: true })
    const { error } = await admin.from('oplevering_versies').update(patch).eq('id', vid)
    if (error) throw new Error(error.message)
    await admin.from('opleveringen').update({ updated_at: new Date().toISOString() }).eq('id', id)
    // De finale versie gedeeld: hoort de oplevering bij een brandingtraject, dan komt de factuur van die fase vrij (versie 3, fase 6a).
    if (b.publiceer === true) await import('@/lib/branding/server').then((m) => m.brandingNaOplevering(admin, id, persoon.email ?? null)).catch((e) => console.warn('[branding] na delen:', e instanceof Error ? e.message : e))
    return NextResponse.json({ ok: true, verloopt_op: patch.verloopt_op ?? null })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'oplevering.versie.PATCH') }, { status: 500 }) }
}

/** DELETE — een concept-versie (nog niet gedeeld) met haar bestanden weghalen. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; vid: string }> }) {
  try {
    const persoon = await magIk('opleveringen', 'verwijderen')
    if (!persoon) return NextResponse.json({ error: 'Je mag dit niet verwijderen.' }, { status: 403 })
    const { id, vid } = await params
    if (!isUuid(id) || !isUuid(vid)) return NextResponse.json({ error: 'Onbekende versie.' }, { status: 400 })
    if (!(await magOpleveringZien(persoon.userId, id))) return NextResponse.json({ error: 'Oplevering niet gevonden.' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const { data: v, error: vFout } = await admin.from('oplevering_versies').select('gepubliceerd_op').eq('id', vid).eq('oplevering_id', id).maybeSingle()
    nietTeLezen(vFout)
    if (!v) return NextResponse.json({ error: 'Versie niet gevonden.' }, { status: 404 })
    if ((v as { gepubliceerd_op: string | null }).gepubliceerd_op) return NextResponse.json({ error: 'Een gedeelde versie blijft in de geschiedenis staan.' }, { status: 400 })
    await wisBestanden(admin, { versie_id: vid })
    const { error } = await admin.from('oplevering_versies').delete().eq('id', vid)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'oplevering.versie.DELETE') }, { status: 500 }) }
}
