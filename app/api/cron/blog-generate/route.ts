import { NextRequest, NextResponse } from 'next/server'
import { gelijk } from '@/lib/mcp/oauth'
import { runBlogScheduler } from '@/lib/blog-generate'
import { publishScheduledBlogs } from '@/lib/blog-publish'
import { markCronRun, runWebsiteMonitor } from '@/lib/blog-automation'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Dagelijkse bloggeneratie. Beveiligd met CRON_SECRET (Vercel Cron stuurt dit
// als Authorization: Bearer <secret>). Genereert blogs voor klanten die vandaag
// aan de beurt zijn, mailt admins en schuift de volgende generatiedatum op.
function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  // Enkel in de header: een geheim in de url belandt in de logs.
  return !!secret && gelijk(req.headers.get('authorization') ?? '', `Bearer ${secret}`)
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const res = await runBlogScheduler()
  const scheduled = await publishScheduledBlogs()
  // Wekelijks per account (zelf-throttled); lukt het niet, dan de volgende ronde.
  const monitor = await runWebsiteMonitor().catch((e) => { console.error('[blog-generate]', e); return { checked: 0, changed: 0 } })
  await markCronRun()
  return NextResponse.json({ ok: true, ...res, scheduledPublished: scheduled.published, scheduledFailed: scheduled.failed, monitorChecked: monitor.checked, monitorChanged: monitor.changed })
}
