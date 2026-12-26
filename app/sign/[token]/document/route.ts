import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { isNietDoorgegaan } from '@/lib/contract-status'
import { rijOfFout } from '@/lib/leesfout'
import { BESTAND_HAPERT, haalBestand } from '@/lib/opslag-lezen'
import { dagBrussel } from '@/lib/personeel/tijd'

export const dynamic = 'force-dynamic'

// Streamt het contract-PDF server-side (service-role) op basis van de publieke
// tekentoken. Vervangt de ingesloten Supabase signed-URL (die verliep → InvalidJWT):
// geen vervaltijd, geen cache-probleem. Token-gated: enkel via een geldig
// access_token bereikbaar.
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  try {
    const admin = createAdminSupabaseClient()
    // Lukt het lezen niet, dan een fout (probeer opnieuw) en geen "Niet gevonden": de link klopt dan gewoon.
    const contract = rijOfFout(await admin
      .from('contracts')
      .select('id, status, pdf_path, signed_pdf_path, expires_at')
      .eq('access_token', params.token)
      .maybeSingle())
    if (!contract) return new NextResponse('Niet gevonden', { status: 404 })

    const signed = contract.status === 'signed' || contract.status === 'getekend'
    // Zoals de tekenpagina: niet meer geldig of verlopen = ook het document niet meer.
    const verlopen = !!contract.expires_at && String(contract.expires_at).slice(0, 10) < dagBrussel(new Date())
    if (!signed && (isNietDoorgegaan(contract.status) || verlopen)) return new NextResponse('Niet beschikbaar', { status: 404 })
    const path = (signed && contract.signed_pdf_path) ? contract.signed_pdf_path : contract.pdf_path
    if (!path) return new NextResponse('Geen document', { status: 404 })

    const data = await haalBestand(admin.storage.from('contracts').download(path))
    if (!data) return new NextResponse('Document niet beschikbaar', { status: 404 })

    const buf = Buffer.from(await data.arrayBuffer())
    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'inline; filename="contract.pdf"',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch {
    return new NextResponse(BESTAND_HAPERT, { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  }
}
