import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { controleerGithubToken } from '@/lib/remote/github-oidc'
import { releaseKlaar, releaseUploads } from '@/lib/remote/server'
import { foutAntwoord, leesJson, GEEN_CACHE } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/**
 * Enkel voor de GitHub-workflow remote-agent-release.yml van deze repo, met een
 * OIDC-token van GitHub (geen opslagsleutel in GitHub nodig).
 * { actie: 'start', versie, platform, bestanden } → uploadlinks
 * { actie: 'klaar', versie, platform, installer, bestanden } → nieuwe versie in de app
 */
export async function POST(req: NextRequest) {
  const h = req.headers.get('authorization') ?? ''
  const token = h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : ''
  const gh = token ? await controleerGithubToken(token) : null
  if (!gh) return NextResponse.json({ error: 'Geen toegang' }, { status: 401 })
  try {
    const admin = createAdminSupabaseClient()
    const body = await leesJson(req)
    if (body.actie === 'start') {
      return NextResponse.json(await releaseUploads(admin, body.versie, body.platform, body.bestanden), { headers: GEEN_CACHE })
    }
    if (body.actie === 'klaar') {
      return NextResponse.json(await releaseKlaar(admin, body.versie, body.platform, body.installer, body.bestanden, `github:${gh.actor ?? 'workflow'}`))
    }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (err) {
    return foutAntwoord(err)
  }
}
