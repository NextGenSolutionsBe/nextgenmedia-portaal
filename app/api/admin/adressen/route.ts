import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/supabase/server'
import { zoekAdressen } from '@/lib/facturen/afstand-server'
import { safeMessage } from '@/lib/api-error'

export const dynamic = 'force-dynamic'

/**
 * Adressen opzoeken terwijl je typt (2 dec 2026): voor afspraken op locatie en
 * locaties van een shoot. Zelfde bron als de kilometervergoeding (Photon,
 * OpenStreetMap, gratis, zonder sleutel). Enkel de getypte tekst gaat naar
 * buiten; niets wordt bewaard. Elke interne gebruiker.
 */
export async function GET(req: NextRequest) {
  if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 200)
  try {
    return NextResponse.json({ voorstellen: await zoekAdressen(q) })
  } catch (e) {
    safeMessage(e, 'adressen')
    return NextResponse.json({ voorstellen: [], fout: 'Adressen opzoeken lukt nu niet. Typ het adres volledig.' })
  }
}
