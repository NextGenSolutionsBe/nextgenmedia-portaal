import { NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { stopBijLeesfout } from '@/lib/leesfout'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { canonicalStatus, statusInfo } from '@/lib/contract-status'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { klantenVoor, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'

export const dynamic = 'force-dynamic'

/** Keuzelijsten voor de factuureditor en de invoerstappen: klanten, contracten en de standaardwaarden. */
export async function GET() {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const vast = await vastVoor(actor.id)
    const [klantenVan, contractenVan, inst, mijnKlanten] = await Promise.all([
      admin.from('clients').select('id, company_name, btw_nummer, adres_land').is('archived_at', null).order('company_name'),
      admin.from('contracts').select('id, title, status, client_id, created_at, bestelbon_nummer, bedrijf, created_by').neq('status', 'template').order('created_at', { ascending: false }).limit(400),
      leesInstellingen(),
      vast ? klantenVoor(actor.id, vast) : null,
    ])
    // Zonder de lijst lijkt elke klant nieuw en een factuur zonder contract.
    stopBijLeesfout(klantenVan, contractenVan)
    const alleKlanten = klantenVan.data, alleContracten = contractenVan.data
    // Wie aan één bedrijf vastzit, kiest enkel uit de klanten en contracten van dat bedrijf.
    const klanten = mijnKlanten ? (alleKlanten ?? []).filter((k) => mijnKlanten.has(k.id)) : alleKlanten
    const contracten = vast ? (alleContracten ?? []).filter((c) => rijVanVast(vast, actor.id, c)) : alleContracten
    return NextResponse.json({
      klanten: ((klanten ?? []) as { id: string; company_name: string | null; btw_nummer: string | null; adres_land?: string | null }[]).map((k) => ({ id: k.id, naam: k.company_name ?? '(zonder naam)', btw: k.btw_nummer ?? null, land: k.adres_land ?? null })),
      contracten: ((contracten ?? []) as { id: string; title: string | null; status: string | null; client_id: string | null; bestelbon_nummer?: string | null }[])
        .map((c) => ({ id: c.id, titel: c.title ?? '(zonder titel)', status: canonicalStatus(c.status), label: statusInfo(c.status).label, client_id: c.client_id, bestelbon: c.bestelbon_nummer ?? null })),
      instellingen: {
        standaard_btw_pct: inst.facturatie.standaard_btw_pct, betalingstermijn_dagen: inst.facturatie.betalingstermijn_dagen,
        km_tarief_excl: inst.facturatie.km_tarief_excl ?? 0, km_btw_pct: inst.facturatie.km_btw_pct ?? 21,
      },
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
