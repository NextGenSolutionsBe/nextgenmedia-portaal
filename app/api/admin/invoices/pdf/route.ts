import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { bereidFactuur, isVoorbereid } from '@/lib/facturen/factuur-server'
import { docWoord, factuurBestandsnaam, MERK_INFO } from '@/lib/facturen/factuur-document'
import { maakFactuurPdf } from '@/lib/facturen/factuur-pdf'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * De verkoopfactuur als pdf, in de huisstijl van NextGenMedia of NextGenSolutions
 * met de gegevens van NextGen Agency BV (lib/facturen/factuur-document.ts).
 *
 * GET ?id=<inv:… | rec:…:YYYY-MM>&nummer=&merk=[&controle=1][&download=1]
 *  · controle=1: enkel de controles (fouten blokkeren, waarschuwingen niet), als json;
 *  · anders de pdf (fouten = 422 met de lijst).
 * Leest enkel: geen enkele factuur, reeks of nummer wordt aangepast. Het nummer
 * komt uit het veld (Te factureren) of is het bewaarde nummer (Gefactureerd).
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const q = req.nextUrl.searchParams
    if (!(await magItemZien(actor.userId, q.get('id') ?? ''))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const v = await bereidFactuur(createAdminSupabaseClient(), { id: q.get('id') ?? '', veld: q.get('nummer'), merk: q.get('merk') })
    if (!isVoorbereid(v)) return NextResponse.json(v.body, { status: v.status })

    if (q.get('controle') === '1') {
      return NextResponse.json({ fouten: v.fouten, waarschuwingen: v.waarschuwingen, merk: v.standaard, nummer: v.nummer, datum: v.datum, gefactureerd: v.gefactureerd, verleggen: v.verleggen, btw_controle: v.btw_controle })
    }
    if (!v.merk) return NextResponse.json({ error: 'Kies of de factuur in de huisstijl van NextGenMedia of NextGenSolutions komt.', code: 'merk' }, { status: 400 })
    if (v.fouten.length > 0 || !v.doc) return NextResponse.json({ error: v.fouten[0] ?? 'De factuur kan niet gemaakt worden.', fouten: v.fouten }, { status: 422 })

    const bytes = await maakFactuurPdf(v.doc)
    const naam = factuurBestandsnaam(v.doc)
    await logAudit({
      action: 'invoice.pdf', entityType: 'invoice', entityId: v.item.invoice_id ?? v.item.recurring_id ?? null,
      summary: `${docWoord(v.doc)}-pdf ${v.nummer} gemaakt (${MERK_INFO[v.doc.merk].naam})`,
      actorUserId: actor.userId, actorEmail: actor.email, metadata: { item: v.item.id, nummer: v.nummer, datum: v.datum, merk: v.doc.merk, totaal_incl: v.doc.totalen.incl }, ...requestMeta(req),
    }).catch(() => {})
    const ascii = naam.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${q.get('download') === '1' ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(naam)}`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.pdf.GET') }, { status: 500 })
  }
}
