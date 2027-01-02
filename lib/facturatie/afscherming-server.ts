import 'server-only'
import { NextResponse } from 'next/server'
import { magKlantKoppelen, magRijZien } from '@/lib/bedrijven/afscherming-server'
import { ontleedSleutel } from './planner-model'

/** Mag deze gebruiker dit facturatie-item (inv:… of rec:…:YYYY-MM) zien? Wie aan één bedrijf vastzit enkel dat van zijn bedrijf. */
export async function magItemZien(userId: string, id: string): Promise<boolean> {
  const s = ontleedSleutel(id)
  if (s?.bron === 'invoice') return magRijZien(userId, 'invoices', s.bronId)
  if (s?.bron === 'recurring') return magRijZien(userId, 'recurring_invoices', s.bronId)
  return true
}

/** Een klant of contract op een factuur zetten: nooit een van het andere bedrijf. Null = in orde. */
export async function koppelFout(userId: string, o: { client_id?: unknown; contract_id?: unknown }): Promise<NextResponse | null> {
  const [klant, contract] = await Promise.all([
    o.client_id ? magKlantKoppelen(userId, String(o.client_id)) : true,
    o.contract_id ? magRijZien(userId, 'contracts', String(o.contract_id)) : true,
  ])
  if (!klant) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 404 })
  if (!contract) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 404 })
  return null
}
