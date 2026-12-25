import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magKlantZien, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { urenVerslag, urenFacturenVan } from '@/lib/uitvoering/tijd-server'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Het urenverslag van facturen per uur (9 dec 2026, lib/uitvoering/tijd-server.ts). Enkel lezen.
 *  GET ?invoice_id=<id>   → elke registratie op die factuur: dag, wie, van-tot, duur en wat er gedaan werd
 *  GET ?contract_id=<id>  → de facturen met uren van dat contract, per maand
 *  GET ?client_id=<id>    → idem voor een klant
 * Wie Facturen mag zien.
 */
export async function GET(req: NextRequest) {
  try {
    const ik = await magIk('invoices', 'bekijken')
    if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const sp = req.nextUrl.searchParams
    const admin = createAdminSupabaseClient()
    const invoiceId = sp.get('invoice_id')
    if (invoiceId) {
      if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'Onbekende factuur.' }, { status: 400 })
      if (!(await magRijZien(ik.userId, 'invoices', invoiceId))) return NextResponse.json({ error: 'Onbekende factuur.' }, { status: 404 })
      return NextResponse.json({ verslag: await urenVerslag(admin, invoiceId) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const contractId = sp.get('contract_id'), clientId = sp.get('client_id')
    if ((contractId && !UUID.test(contractId)) || (clientId && !UUID.test(clientId)) || (!contractId && !clientId)) return NextResponse.json({ error: 'Kies een contract of klant.' }, { status: 400 })
    if (contractId ? !(await magRijZien(ik.userId, 'contracts', contractId)) : !(await magKlantZien(ik.userId, clientId))) return NextResponse.json({ error: contractId ? 'Contract niet gevonden.' : 'Klant niet gevonden.' }, { status: 404 })
    let facturen = await urenFacturenVan(admin, { contractId, clientId })
    // Een klant kan bij beide bedrijven horen: wie aan één bedrijf vastzit ziet enkel die facturen.
    const vast = await vastVoor(ik.userId)
    if (vast && facturen.length) {
      const { data, error } = await admin.from('invoices').select('id, bedrijf, created_by').in('id', facturen.map((f) => f.invoice_id))
      if (error) throw new Error(error.message)
      const mag = new Set((data ?? []).filter((f) => rijVanVast(vast, ik.userId, f)).map((f) => f.id))
      facturen = facturen.filter((f) => mag.has(f.invoice_id))
    }
    return NextResponse.json({ facturen }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.uren') }, { status: 500 })
  }
}
