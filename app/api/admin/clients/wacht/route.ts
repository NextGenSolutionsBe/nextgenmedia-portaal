import { NextResponse } from 'next/server'
import { vastVoor, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { wachtOpKlanten } from '@/lib/klant-wacht-server'

export const dynamic = 'force-dynamic'

/** Wat bij klanten vastzit (fase 6, punt 70). Module Klanten (middleware); enkel lezen. */
export async function GET() {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  // Wie aan één bedrijf vastzit (2 dec 2026): dit overzicht gaat over alle klanten, dus niet.
  if (await vastVoor(user.id)) return NextResponse.json({ rijen: [] })
  try {
    return NextResponse.json({ rijen: await wachtOpKlanten(createAdminSupabaseClient()) })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 500 }) }
}
