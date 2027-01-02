import { NextRequest, NextResponse } from 'next/server'
import { resolveKantoorSessie } from '@/lib/kantoor/auth'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { schrijfWerkmap } from '@/lib/excel/xlsx-schrijf'
import { xlsxAntwoord } from '@/lib/excel/antwoord'
import { MAX_EXPORT_BYTES, valideerWerkmap } from '@/lib/excel/van-scherm'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * De Excel van het Kantoor, ook voor een partner (die mag nergens onder /api/admin). Zelfde werking als
 * /api/admin/export/xlsx: het scherm stuurt wat het al toont, de server leest zelf niets bij.
 */
export async function POST(req: NextRequest) {
  try {
    const sessie = await resolveKantoorSessie()
    if (!sessie) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (Number(req.headers.get('content-length') ?? 0) > MAX_EXPORT_BYTES) return NextResponse.json({ error: 'De export is te groot om in één keer te maken.' }, { status: 413 })
    const werkmap = valideerWerkmap(((await req.json()) as { werkmap?: unknown }).werkmap)
    const uit = schrijfWerkmap(werkmap)
    const meta = requestMeta(req)
    await logAudit({
      action: 'export.xlsx', entityType: 'export', entityId: null, summary: `Excel-export: ${uit.bestandsnaam} (${werkmap.bladen.length} bladen)`,
      actorUserId: sessie.userId, actorEmail: sessie.email, actorRole: sessie.isAdmin ? 'admin' : 'partner', ip: meta.ip, userAgent: meta.userAgent,
    })
    return xlsxAntwoord(uit.buffer, uit.bestandsnaam, uit.mime)
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
