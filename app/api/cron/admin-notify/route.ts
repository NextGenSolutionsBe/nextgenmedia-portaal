import { NextRequest, NextResponse } from 'next/server'
import { gelijk } from '@/lib/mcp/oauth'
import { runAndSendAdminReport } from '@/lib/admin-report'

export const dynamic = 'force-dynamic'

// Dagelijkse INTERNE samenvatting naar admins (nooit naar klanten).
// Beveiligd met CRON_SECRET (Vercel Cron stuurt Authorization: Bearer <secret>).
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  // Enkel in de header: een geheim in de url belandt in de logs.
  return !!secret && gelijk(req.headers.get('authorization') ?? '', `Bearer ${secret}`)
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const res = await runAndSendAdminReport('auto')
  return NextResponse.json({ ok: true, ...res })
}
