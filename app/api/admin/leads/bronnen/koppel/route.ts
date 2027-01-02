import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { requireAdmin } from '@/lib/supabase/server'
import { googleConfigured } from '@/lib/sales/google-calendar'
import { sheetAuthUrl, SHEET_COOKIE } from '@/lib/leads/google-sheets-server'
import { baseUrl } from '@/lib/email'

export const dynamic = 'force-dynamic'

/**
 * GET ?id=<blad> — start de Google-koppeling voor een blad met leads (enkel
 * leesrecht op spreadsheets). Een eenmalige code in een cookie bewijst bij de
 * terugkeer dat de koppeling hier begon.
 */
export async function GET(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.redirect(`${baseUrl()}/admin/opdrachten`)
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(id) || !googleConfigured()) return NextResponse.redirect(`${baseUrl()}/admin/opdrachten?leads=mislukt`)
  const nonce = randomUUID()
  const res = NextResponse.redirect(sheetAuthUrl(id, nonce))
  res.cookies.set(SHEET_COOKIE, `${id}:${nonce}`, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 15 * 60 })
  return res
}
