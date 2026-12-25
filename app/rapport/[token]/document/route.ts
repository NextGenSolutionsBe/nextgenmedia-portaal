import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { BEDRIJF } from '@/lib/offerte-afzender'
import { contentDisposition } from '@/lib/contract-archief-model'
import { maakRapportPdf } from '@/lib/ngs/rapport-pdf'
import { rapportVanToken, akkoordVoorPdf } from '@/lib/ngs/rapport-link-server'

export const dynamic = 'force-dynamic'

/**
 * Het auditrapport als pdf voor wie de persoonlijke link heeft. Enkel wat de
 * klant mag zien (klantWorkflow); na de handtekening met het akkoord achteraan.
 */
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const admin = createAdminSupabaseClient()
    const r = await rapportVanToken(admin, params.token)
    if (!r) return new NextResponse('Niet gevonden', { status: 404 })
    const { data: b } = await admin.from('bedrijven').select('handelsnaam').eq('slug', 'nextgensolutions').maybeSingle()
    const handels = (b as { handelsnaam?: string | null } | null)?.handelsnaam || 'NextGenSolutions'
    const bytes = await maakRapportPdf({
      klant: r.rapport.bedrijf,
      datum: new Date(r.rapport.afgerond_op ?? Date.now()).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' }),
      workflows: r.rapport.workflows.map(({ id: _i, gekozen: _g, ...w }) => { void _i; void _g; return w }),
      handelsnaam: `${BEDRIJF.vennootschap}, handelsnaam ${handels}`,
      nazorgWeken: r.rapport.nazorgWeken,
      akkoord: await akkoordVoorPdf(admin, r.deal, r.rapport.workflows).catch(() => null),
    })
    const naam = `Auditrapport ${r.rapport.bedrijf}`.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 80)
    const download = req.nextUrl.searchParams.get('download') === '1'
    return new NextResponse(Buffer.from(bytes), {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': contentDisposition(`${naam}.pdf`, download ? 'attachment' : 'inline'), 'Cache-Control': 'private, no-store' },
    })
  } catch {
    return new NextResponse('Het document kon even niet geladen worden. Probeer het zo opnieuw.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}
