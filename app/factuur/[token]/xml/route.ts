import { NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesFactuurLink } from '@/lib/facturen/factuur-mail-server'
import { BESTAND_HAPERT, haalBestand } from '@/lib/opslag-lezen'

export const dynamic = 'force-dynamic'

/** De UBL-xml zoals de factuur via Peppol vertrok (enkel als ze zo vertrok). */
export async function GET(_req: Request, { params }: { params: { token: string } }) {
  try {
    const admin = createAdminSupabaseClient()
    const l = await leesFactuurLink(admin, params.token)
    if (!l || !l.xml_pad) return new NextResponse('Niet gevonden', { status: 404 })
    const data = await haalBestand(admin.storage.from('documenten').download(l.xml_pad))
    if (!data) return new NextResponse('Document niet beschikbaar', { status: 404 })
    const naam = `${l.info?.credit ? 'Creditnota' : 'Factuur'} ${l.nummer}.xml`.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')
    return new NextResponse(new Uint8Array(await data.arrayBuffer()), {
      status: 200,
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${naam}"`, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
    })
  } catch {
    return new NextResponse(BESTAND_HAPERT, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}
