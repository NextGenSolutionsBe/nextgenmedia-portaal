import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { requirePortalPermission, logPortalAction } from '@/lib/portal-auth'
import { portaalPdf } from '@/lib/sparrapport/server'
import { safeMessage } from '@/lib/api-error'

export const dynamic = 'force-dynamic'

/**
 * Klantapp — de pdf van een verstuurd sparrapport (werking versie 3, fase 6b).
 * GET ?pdf=<id> → doorsturen naar een link van 5 minuten. Enkel rapporten van
 * de geresolveerde klant die verstuurd zijn (module consultancy, bekijken). Ook nu
 * consultancy aanvragen uit staat: de mail met het rapport verwijst hiernaar.
 */
export async function GET(req: NextRequest) {
  const g = await requirePortalPermission('consultancy', 'view', { ookVerborgen: true })
  if (!g.ok) return g.response
  const id = req.nextUrl.searchParams.get('pdf')
  let url: string | null
  try { url = await portaalPdf(createAdminSupabaseClient(), g.session.clientId, id) }
  catch (e) { return NextResponse.json({ error: safeMessage(e, 'portal.sparrapport') }, { status: 500 }) }
  if (!url) return NextResponse.json({ error: 'Rapport niet gevonden' }, { status: 404 })
  await logPortalAction(g.session, 'portal.sparrapport.pdf', { type: 'sparrapport', id }, { req }).catch(() => null)
  return NextResponse.redirect(url)
}
