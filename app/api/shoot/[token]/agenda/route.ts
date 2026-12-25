import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { baseUrl } from '@/lib/email'
import { vindLink } from '@/lib/shoots/server'
import { bouwShootIcs, icsBestandsnaam } from '@/lib/shoots/agenda'
import { volgnummer } from '@/lib/meetings/uitnodiging'

export const dynamic = 'force-dynamic'

/**
 * De shoot als agendabestand (.ics) om aan je eigen agenda toe te voegen,
 * enkel met de persoonlijke link (eigen controle: token, niet verlopen). Altijd
 * de laatste versie; dezelfde id als de uitnodiging in de mail, dus geen tweede afspraak.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const l = await vindLink(createAdminSupabaseClient(), token).catch(() => undefined)
  if (l === undefined) return NextResponse.json({ error: 'Dit lukte even niet. Probeer het opnieuw.' }, { status: 503 })
  if (!l) return NextResponse.json({ error: 'Deze link werkt niet meer.' }, { status: 404 })
  const link = `${baseUrl().replace(/\/$/, '')}/shoot/${token}`
  const ics = bouwShootIcs(l.shoot, { methode: 'PUBLISH', link, volgnummer: volgnummer() })
  if (!ics) return NextResponse.json({ error: 'Deze shoot heeft nog geen datum.' }, { status: 404 })
  const naam = icsBestandsnaam(l.shoot)
  return new NextResponse(ics, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex',
      'Content-Disposition': `attachment; filename="${naam.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(naam)}`,
    },
  })
}
