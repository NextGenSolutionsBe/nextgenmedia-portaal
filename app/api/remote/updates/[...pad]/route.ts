import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { apparaatUitVerzoek, updateBestand } from '@/lib/remote/server'
import { foutAntwoord } from '@/lib/remote/route'

export const dynamic = 'force-dynamic'

/**
 * Feed voor electron-updater (generic provider), enkel voor een gekoppelde
 * laptop: latest.yml / latest-mac.yml als tekst, installers en zips via een
 * link van 5 minuten.
 */
export async function GET(req: NextRequest, { params }: { params: { pad: string[] } }) {
  try {
    const admin = createAdminSupabaseClient()
    await apparaatUitVerzoek(admin, req)
    if (!params.pad || params.pad.length !== 1) return NextResponse.json({ error: 'Niet gevonden' }, { status: 404 })
    const r = await updateBestand(admin, decodeURIComponent(params.pad[0]))
    if ('yml' in r) return new NextResponse(r.yml, { headers: { 'Content-Type': 'text/yaml; charset=utf-8', 'Cache-Control': 'no-store' } })
    return NextResponse.redirect(r.url, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return foutAntwoord(err)
  }
}
