import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { schrijfWerkmap } from '@/lib/excel/xlsx-schrijf'
import { xlsxAntwoord } from '@/lib/excel/antwoord'
import { MAX_EXPORT_BYTES, valideerWerkmap } from '@/lib/excel/van-scherm'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Excel-export van een dashboard dat zijn cijfers al in de browser heeft.
 *
 * Het scherm stuurt de werkmap-beschrijving (bladen, tabellen, formules) die
 * het uit zijn eigen, al geladen data opbouwt — dus exact de cijfers en de
 * filters die de gebruiker voor zich ziet, zonder een tweede rekenpad. De
 * server zet dat om naar een echt .xlsx. Wie hier komt, heeft die data al:
 * de route rendert enkel wat de aanroeper zelf aanlevert en leest niets bij.
 */

export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const lengte = Number(req.headers.get('content-length') ?? 0)
    if (lengte > MAX_EXPORT_BYTES) return NextResponse.json({ error: 'De export is te groot om in één keer te maken.' }, { status: 413 })

    const body = await req.json() as { werkmap?: unknown }
    const werkmap = valideerWerkmap(body.werkmap)
    const uit = schrijfWerkmap(werkmap)

    const meta = requestMeta(req)
    await logAudit({
      action: 'export.xlsx', entityType: 'export', entityId: null,
      summary: `Excel-export: ${uit.bestandsnaam} (${werkmap.bladen.length} bladen)`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return xlsxAntwoord(uit.buffer, uit.bestandsnaam, uit.mime)
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
