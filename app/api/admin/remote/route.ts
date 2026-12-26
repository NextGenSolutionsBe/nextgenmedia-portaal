import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { laadOverzicht } from '@/lib/remote/server'
import { foutAntwoord, ikOfFout, GEEN_CACHE, UUID } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/** Remote control: mijn laptops, die van anderen waar ik toegang toe heb (admins zien de status van alle). ?apparaat=<id> = één laptop. */
export async function GET(req: NextRequest) {
  const ik = await ikOfFout()
  if (ik instanceof NextResponse) return ik
  try {
    const apparaat = req.nextUrl.searchParams.get('apparaat')
    if (apparaat && !UUID.test(apparaat)) return NextResponse.json({ error: 'Onbekende laptop' }, { status: 400 })
    const o = await laadOverzicht(createAdminSupabaseClient(), ik, apparaat ? { apparaat } : {})
    if (apparaat) {
      const a = o.apparaten[0]
      if (!a) return NextResponse.json({ error: 'Laptop niet gevonden' }, { status: 404 })
      return NextResponse.json({ ik: o.ik, versie: o.versie, apparaat: a }, { headers: GEEN_CACHE })
    }
    return NextResponse.json(o, { headers: GEEN_CACHE })
  } catch (err) {
    return foutAntwoord(err)
  }
}
