import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { leesOfferte, pdfVan } from '@/lib/offertes-server'
import { offerteBestandsnaam } from '@/lib/offertes'
import { BESTAND_HAPERT } from '@/lib/opslag-lezen'
import { magOfferte } from '../../_toegang'

export const dynamic = 'force-dynamic'

/** De pdf van een offerte bekijken als team (telt niet als "geopend door de klant"). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const { id } = await params
  let o, buf
  try {
    if (!(await magOfferte(user.id, id))) return new NextResponse('Niet gevonden', { status: 404 })
    const admin = createAdminSupabaseClient()
    o = await leesOfferte(admin, id)
    if (!o) return new NextResponse('Niet gevonden', { status: 404 })
    buf = await pdfVan(admin, o, req.nextUrl.searchParams.get('origineel') === '1')
  } catch (e) {
    console.error('[offertes] pdf:', e instanceof Error ? e.message : e)
    return new NextResponse(BESTAND_HAPERT, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
  if (!buf) return new NextResponse('Document niet beschikbaar', { status: 404 })
  return new NextResponse(new Uint8Array(buf), { status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": `${req.nextUrl.searchParams.get('download') === '1' ? 'attachment' : 'inline'}; filename="${offerteBestandsnaam(o)}"`, "Cache-Control": "private, no-store" } })
}
