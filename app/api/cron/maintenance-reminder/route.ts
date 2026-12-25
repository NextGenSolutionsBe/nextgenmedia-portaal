import { NextRequest, NextResponse } from 'next/server'
import { gelijk } from '@/lib/mcp/oauth'
import { runMaintenanceReminders } from '@/lib/maintenance-report'
import { pruneRateLimits } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Dagelijkse check: welke onderhoudspakketten lopen binnen een maand af?
// INTERN (alleen naar NextGenMedia). Beveiligd met CRON_SECRET — Vercel Cron
// stuurt Authorization: Bearer <secret>; handmatig testen kan met dezelfde header.
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  // Enkel in de header: een geheim in de url belandt in de logs.
  return !!secret && gelijk(req.headers.get('authorization') ?? '', `Bearer ${secret}`)
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const res = await runMaintenanceReminders()
  // Meteen de oude rate-limit-tellers opruimen (>24u) zodat die tabel klein blijft.
  const pruned = await pruneRateLimits()
  return NextResponse.json({ ok: true, ...res, rateLimitsPruned: pruned })
}
