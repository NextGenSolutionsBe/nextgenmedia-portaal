import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { vastVoor, vanVast } from '@/lib/bedrijven/afscherming-server'
import { KlantDocFout, klantUitBron, leesDocBron } from '@/lib/clients/uit-document-server'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST { soort, pad | id } — de klant uit een contract of offerte laten lezen
 * (naam, btw, contactpersoon, e-mail, telefoon, adres). Enkel een voorstel voor
 * de klantkiezer: er wordt niets bewaard.
 *  - contract_upload: een net opgeladen contract (`opladen/<uuid>.pdf`), recht Klantovereenkomsten toevoegen
 *  - offerte_upload: een eigen offerte-pdf (`offertes/<uuid>/<naam>.pdf`), recht Offertes toevoegen
 *  - contract: de pdf van een bestaand contract, recht Klantovereenkomsten aanpassen
 *  - algemeen_contract: een contract uit de Contractbibliotheek, enkel zaakvoerders
 */
export async function POST(req: NextRequest) {
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const bron = leesDocBron(b)
    if (!bron) return NextResponse.json({ error: 'Onbekend document.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (bron.soort === 'algemeen_contract') {
      if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.json({ klant: await klantUitBron(admin, bron) })
    }
    const persoon = bron.soort === 'offerte_upload' ? await magIk('offertes', 'toevoegen')
      : await magIk('contracts', bron.soort === 'contract' ? 'aanpassen' : 'toevoegen')
    if (!persoon) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (bron.soort === 'contract' && !persoon.isAdmin) {
      // Wie aan één bedrijf vastzit, leest enkel contracten van dat bedrijf.
      const vast = await vastVoor(persoon.userId)
      if (vast) {
        const { data: c, error: cFout } = await admin.from('contracts').select('bedrijf').eq('id', bron.id).maybeSingle()
        nietTeLezen(cFout)
        if (!c || !vanVast(vast, (c as { bedrijf?: string | null }).bedrijf)) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
      }
    }
    const klant = await klantUitBron(admin, bron)
    return NextResponse.json({ klant })
  } catch (e) {
    if (e instanceof KlantDocFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'clients.uit-document') }, { status: 500 })
  }
}
