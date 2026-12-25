import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { bereidFactuur, isVoorbereid } from '@/lib/facturen/factuur-server'
import { factuurBestandsnaam } from '@/lib/facturen/factuur-document'
import { maakFactuurPdf } from '@/lib/facturen/factuur-pdf'
import { naarClearfacts } from '@/lib/facturen/clearfacts-verkoop-server'
import { laatsteVerzending } from '@/lib/facturen/peppol-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST { id, merk }: een gefactureerde verkoopfactuur met de hand naar
 * Clearfacts (verkoopadres uit Instellingen → Facturatie). Voor facturen die
 * niet via Peppol gingen en niet met Per mail sturen vertrokken (die gaan
 * vanzelf). Via Peppol staat de factuur al in Clearfacts: dan niets (geen dubbel).
 * Eén keer per factuurnummer. Geen enkele factuur wordt hier aangepast.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet versturen.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as { id?: unknown; merk?: unknown }
    if (!(await magItemZien(actor.userId, String(b.id ?? '')))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const v = await bereidFactuur(admin, { id: String(b.id ?? ''), veld: null, merk: typeof b.merk === 'string' ? b.merk : null })
    if (!isVoorbereid(v)) return NextResponse.json(v.body, { status: v.status })
    if (!v.gefactureerd) return NextResponse.json({ error: 'Enkel een factuur die al gefactureerd is, gaat naar Clearfacts.' }, { status: 409 })
    if (!v.merk) return NextResponse.json({ error: 'Kies of de factuur in de huisstijl van NextGenMedia of NextGenSolutions komt.', code: 'merk' }, { status: 400 })
    if (v.fouten.length > 0 || !v.doc) return NextResponse.json({ error: v.fouten[0] ?? 'De factuur kan niet gemaakt worden.', fouten: v.fouten }, { status: 422 })

    const peppol = await laatsteVerzending(admin, [v.item.id])
    const viaPeppol = peppol?.status === 'verstuurd' && peppol.nummer === v.nummer
    if (viaPeppol) return NextResponse.json({ error: 'Deze factuur ging via Peppol en staat daardoor al in Clearfacts. Een kopie erbij geeft een dubbel.' }, { status: 409 })
    const pdf = await maakFactuurPdf(v.doc)
    const u = await naarClearfacts(admin, {
      nummer: v.nummer, itemId: v.item.id, invoiceId: v.item.invoice_id, klant: v.doc.klant.naam,
      kanaal: 'pdf', peppolId: null,
      pdf, bestandsnaam: factuurBestandsnaam(v.doc), door: actor.email ?? 'onbekend',
    })
    await logAudit({
      action: u.ok ? 'invoice.clearfacts' : 'invoice.clearfacts.mislukt', entityType: 'invoice', entityId: v.item.invoice_id ?? v.item.recurring_id ?? null,
      summary: u.ok ? (u.overgeslagen ? `Factuur ${v.nummer}: ${u.overgeslagen}` : `Factuur ${v.nummer} naar Clearfacts gestuurd`) : `Factuur ${v.nummer} niet naar Clearfacts: ${u.fout}`,
      actorUserId: actor.userId, actorEmail: actor.email, metadata: { item: v.item.id, nummer: v.nummer }, ...requestMeta(req),
    }).catch(() => {})
    if (!u.ok) return NextResponse.json({ error: u.fout, kopie: u.rij ?? null }, { status: 422 })
    return NextResponse.json({ ok: true, kopie: u.rij, overgeslagen: u.overgeslagen ?? null })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.clearfacts.POST') }, { status: 500 })
  }
}
