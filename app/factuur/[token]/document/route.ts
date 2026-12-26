import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesFactuurLink } from '@/lib/facturen/factuur-mail-server'
import { BESTAND_HAPERT, haalBestand } from '@/lib/opslag-lezen'

export const dynamic = 'force-dynamic'

/** De pdf van een factuur die per mail vertrok (persoonlijke link; exact de pdf van die mail). */
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const admin = createAdminSupabaseClient()
    const l = await leesFactuurLink(admin, params.token)
    if (!l) return new NextResponse('Niet gevonden', { status: 404 })
    const data = await haalBestand(admin.storage.from('documenten').download(l.pdf_pad))
    if (!data) return new NextResponse('Document niet beschikbaar', { status: 404 })
    const download = req.nextUrl.searchParams.get('download') === '1'
    const naam = l.pdf_naam.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '')
    return new NextResponse(new Uint8Array(await data.arrayBuffer()), {
      status: 200,
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${naam}"`, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
    })
  } catch {
    return new NextResponse(BESTAND_HAPERT, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}
