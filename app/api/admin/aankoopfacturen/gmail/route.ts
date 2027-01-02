import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { requireAdmin } from '@/lib/supabase/server'
import { googleConfigured } from '@/lib/sales/google-calendar'
import { GMAIL_COOKIE, gmailAuthUrl } from '@/lib/aankoopfacturen/gmail'
import { baseUrl } from '@/lib/email'

export const dynamic = 'force-dynamic'

/**
 * GET — start de Google-koppeling om een Gmail te lezen voor aankoopfacturen
 * (enkel leesrecht, enkel zaakvoerders). Een eenmalige code in een cookie
 * bewijst bij de terugkeer dat de koppeling hier begon.
 */
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.redirect(`${baseUrl()}/admin`)
  if (!googleConfigured()) return NextResponse.redirect(`${baseUrl()}/admin/aankoopfacturen?gmail=mislukt`)
  const nonce = randomUUID()
  const res = NextResponse.redirect(gmailAuthUrl(nonce))
  res.cookies.set(GMAIL_COOKIE, nonce, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 15 * 60 })
  return res
}
