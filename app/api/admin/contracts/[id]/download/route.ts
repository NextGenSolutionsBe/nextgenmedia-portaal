import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { logContractEvent } from '@/lib/contract-audit'
import { documentBestandsnaam, contentDisposition } from '@/lib/contract-archief-model'
import { contractPdf } from '@/lib/contracten/pdf-herstel'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET ?type=original|signed — logt de download en stuurt het bestand door met
 * een leesbare bestandsnaam: "Getekend_contract_[klant]_[contract]_[JJJJ-MM-DD].pdf".
 * `?weergave=inline` opent het in de browser i.p.v. te downloaden.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const inline = req.nextUrl.searchParams.get('weergave') === 'inline'
  // In het voorbeeld staat dit antwoord zelf op het scherm: dan gewone tekst, geen code.
  const nee = (tekst: string, status: number) => inline
    ? new NextResponse(tekst, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
    : NextResponse.json({ error: tekst }, { status })
  try {
    const { id } = await params
    const user = await requireStaff()
    if (!user) return nee('Geen toegang', 403)
    if (!(await magRijZien(user.id, 'contracts', id))) return nee('Contract niet gevonden', 404)

    const type = req.nextUrl.searchParams.get('type') === 'signed' ? 'signed' : 'original'
    const admin = createAdminSupabaseClient()
    const contract = rijOfFout(await admin.from('contracts').select('*').eq('id', id).maybeSingle())
    if (!contract) return nee('Contract niet gevonden', 404)

    const path = type === 'signed'
      ? (contract.signed_pdf_path || `signed/${id}.pdf`)
      : contract.pdf_path
    if (!path) return nee('Geen bestand beschikbaar', 404)

    const bestand = await contractPdf(admin, id, path)
    if (!bestand) return nee('Bestand niet gevonden', 404)

    const klantNaam = contract.client_id
      ? ((await admin.from('clients').select('company_name').eq('id', contract.client_id).maybeSingle()).data?.company_name ?? null)
      : null
    const bestandsnaam = documentBestandsnaam(type === 'signed' ? 'getekend_contract' : 'origineel', klantNaam, contract.title, type === 'signed' ? contract.signed_at : contract.created_at)

    // Het voorbeeld op de contractpagina laadt het bestand ook via deze route;
    // dat is geen download en hoort dus niet in de tijdlijn.
    if (req.nextUrl.searchParams.get('voorbeeld') !== '1') {
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? req.headers.get('x-real-ip') ?? null
      await logContractEvent(admin, id, type === 'signed' ? 'downloaded_signed' : 'downloaded_original', {
        actor: user.email ?? user.id, ip, ua: req.headers.get('user-agent'),
      })
    }

    return new NextResponse(await bestand.arrayBuffer(), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': contentDisposition(bestandsnaam, inline ? 'inline' : 'attachment'),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (err) {
    return nee(safeMessage(err), 400)
  }
}
