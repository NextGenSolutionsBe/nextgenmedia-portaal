import { NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesFactuurLink } from '@/lib/facturen/factuur-mail-server'

export const dynamic = 'force-dynamic'

/** De QR-code "Scan & betaal" (EPC-QR) van een factuur die per mail vertrok: de afbeelding in de mail en op de pagina. */
export async function GET(_req: Request, { params }: { params: { token: string } }) {
  try {
    const l = await leesFactuurLink(createAdminSupabaseClient(), params.token)
    if (!l || !l.info?.qr) return new NextResponse('Niet gevonden', { status: 404 })
    const png = await QRCode.toBuffer(l.info.qr, { errorCorrectionLevel: 'M', margin: 2, width: 360, color: { dark: '#000000', light: '#ffffff' } })
    return new NextResponse(new Uint8Array(png), { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400', 'X-Robots-Tag': 'noindex' } })
  } catch {
    return new NextResponse('Fout', { status: 500 })
  }
}
