import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesPersoon } from '@/lib/instellingen/laden'
import { lijstOfFout } from '@/lib/leesfout'
import { NAAM_MAX, PER_LIJST_MAX, isLijst, leesNaam, leesStand } from '@/lib/weergaven'

export const dynamic = 'force-dynamic'

/** Eigen weergaven van wie ingelogd is. Elke vraag staat vast op het eigen account; die van een ander bestaan hier niet. */
const KOLOMMEN = 'id, naam, stand'
const fout = (tekst: string, status = 400) => NextResponse.json({ error: tekst }, { status })
const isUuid = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)

export async function GET(req: NextRequest) {
  try {
    const persoon = await leesPersoon()
    if (!persoon) return fout('Geen toegang', 403)
    const lijst = req.nextUrl.searchParams.get('lijst')
    if (!isLijst(lijst)) return fout('Onbekende lijst')
    const weergaven = await lijstOfFout(createAdminSupabaseClient().from('eigen_weergaven').select(KOLOMMEN)
      .eq('auth_user_id', persoon.userId).eq('lijst', lijst).order('created_at').order('id').limit(PER_LIJST_MAX))
    return NextResponse.json({ weergaven })
  } catch (err) { return fout(safeMessage(err)) }
}

/** Bewaren (nieuw) of hernoemen. */
export async function POST(req: NextRequest) {
  try {
    const persoon = await leesPersoon()
    if (!persoon) return fout('Geen toegang', 403)
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const naam = leesNaam(b?.naam)
    if (!naam) return fout(`Geef een naam van hoogstens ${NAAM_MAX} tekens.`)
    const t = createAdminSupabaseClient().from('eigen_weergaven')
    if (b?.actie === 'hernoem') {
      if (!isUuid(b.id)) return fout('Deze weergave bestaat niet meer.', 404)
      const { data, error } = await t.update({ naam }).eq('id', b.id).eq('auth_user_id', persoon.userId).select(KOLOMMEN)
      if (error?.code === '23505') return fout('Je hebt al een weergave met die naam.', 409)
      if (error) throw error
      return data?.length ? NextResponse.json({ weergave: data[0] }) : fout('Deze weergave bestaat niet meer.', 404)
    }
    const stand = leesStand(b?.stand)
    if (!isLijst(b?.lijst) || !stand) return fout('Deze filters kunnen niet bewaard worden.')
    const { count, error: telFout } = await t.select('id', { count: 'exact', head: true }).eq('auth_user_id', persoon.userId).eq('lijst', b.lijst)
    if (telFout) throw telFout
    if ((count ?? 0) >= PER_LIJST_MAX) return fout(`Je hebt hier al ${PER_LIJST_MAX} weergaven. Haal er eerst een weg.`)
    const { data, error } = await createAdminSupabaseClient().from('eigen_weergaven')
      .insert({ auth_user_id: persoon.userId, lijst: b.lijst, naam, stand }).select(KOLOMMEN).single()
    if (error?.code === '23505') return fout('Je hebt al een weergave met die naam.', 409)
    if (error) throw error
    return NextResponse.json({ weergave: data })
  } catch (err) { return fout(safeMessage(err)) }
}

export async function DELETE(req: NextRequest) {
  try {
    const persoon = await leesPersoon()
    if (!persoon) return fout('Geen toegang', 403)
    const id = req.nextUrl.searchParams.get('id')
    if (!isUuid(id)) return fout('Deze weergave bestaat niet meer.', 404)
    const { error } = await createAdminSupabaseClient().from('eigen_weergaven').delete().eq('id', id).eq('auth_user_id', persoon.userId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) { return fout(safeMessage(err)) }
}
