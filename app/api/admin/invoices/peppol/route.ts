import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { bereidFactuur, isVoorbereid } from '@/lib/facturen/factuur-server'
import { factuurBestandsnaam, landCodeVan, MERK_INFO } from '@/lib/facturen/factuur-document'
import { maakFactuurPdf } from '@/lib/facturen/factuur-pdf'
import { peppolAdres, recommandFactuur, verzendSleutel, waaromGeenPeppol } from '@/lib/facturen/peppol'
import { isGekoppeld, laatsteVerzending, opPeppol, recommandBedrijf, verstuurViaPeppol } from '@/lib/facturen/peppol-server'
import { normalizeBtw } from '@/lib/btw'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Verkoopfacturen via Peppol (Recommand, lib/facturen/peppol*.ts).
 *
 * GET ?id=<item>: is Peppol gekoppeld, kan deze factuur via Peppol (Belgische
 * onderneming met btw-nummer), staat de klant op Peppol, en de laatste verzending.
 * POST { id, nummer, merk }: verstuurt de factuur (dezelfde als de pdf, met de
 * pdf als bijlage). Enkel op een klik, enkel bij Te factureren. Markeren als
 * gefactureerd blijft de gewone knop. Geen enkele factuur wordt hier aangepast.
 */
export async function GET(req: NextRequest) {
  try {
    if (!(await magIk('invoices', 'bekijken'))) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    const v = await bereidFactuur(admin, { id })
    if (!isVoorbereid(v)) return NextResponse.json(v.body, { status: v.status })
    const k = v.item.detail.klant
    const land = landCodeVan(k)
    const reden = !k ? 'Er is geen klant gekoppeld.' : waaromGeenPeppol({ klant: { landCode: land, btwRuw: normalizeBtw(k.btw) || null }, regime: land === 'BE' ? 'binnenland' : land ? 'buiten_eu' : 'onbekend' })
    const ontvanger = k ? peppolAdres(k.btw) : null
    const gekoppeld = isGekoppeld()
    const [bedrijf, bereikbaar, verzending] = await Promise.all([
      gekoppeld ? recommandBedrijf() : Promise.resolve(null),
      gekoppeld && !reden && ontvanger ? opPeppol(ontvanger) : Promise.resolve(null),
      laatsteVerzending(admin, [id, v.item.id]),
    ])
    return NextResponse.json({
      gekoppeld,
      koppeling: bedrijf ? ('fout' in bedrijf ? { fout: bedrijf.fout } : { naam: bedrijf.naam, geverifieerd: bedrijf.geverifieerd }) : null,
      reden, ontvanger, bereikbaar, verzending,
    })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.peppol.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet versturen.' }, { status: 403 })
    if (!isGekoppeld()) return NextResponse.json({ error: 'Peppol is nog niet gekoppeld: de API-sleutel van Recommand staat nog niet in Vercel.' }, { status: 409 })
    const b = (await req.json().catch(() => ({}))) as { id?: unknown; nummer?: unknown; merk?: unknown }
    const admin = createAdminSupabaseClient()
    const v = await bereidFactuur(admin, { id: String(b.id ?? ''), veld: typeof b.nummer === 'string' ? b.nummer : null, merk: typeof b.merk === 'string' ? b.merk : null })
    if (!isVoorbereid(v)) return NextResponse.json(v.body, { status: v.status })
    if (v.gefactureerd) return NextResponse.json({ error: 'Dit item staat al op Gefactureerd. Een factuur die al vertrok, stuur je niet nog eens.' }, { status: 409 })
    if (!v.merk) return NextResponse.json({ error: 'Kies of de factuur in de huisstijl van NextGenMedia of NextGenSolutions komt.', code: 'merk' }, { status: 400 })
    if (v.fouten.length > 0 || !v.doc) return NextResponse.json({ error: v.fouten[0] ?? 'De factuur kan niet gemaakt worden.', fouten: v.fouten }, { status: 422 })
    const reden = waaromGeenPeppol(v.doc)
    if (reden) return NextResponse.json({ error: reden }, { status: 409 })

    const pdf = await maakFactuurPdf(v.doc)
    const bestandsnaam = factuurBestandsnaam(v.doc)
    const body = recommandFactuur(v.doc, { base64: Buffer.from(pdf).toString('base64'), bestandsnaam })
    const u = await verstuurViaPeppol(admin, {
      itemId: v.item.id, invoiceId: v.item.invoice_id, recurringId: v.item.invoice_id ? null : v.item.recurring_id, maand: v.item.invoice_id ? null : v.item.maand,
      nummer: v.nummer, merk: v.doc.merk, ontvanger: body.recipient, totaalIncl: v.doc.totalen.incl, door: actor.email ?? null,
      sleutel: verzendSleutel(v.item.id, v.nummer), body,
    })
    await logAudit({
      action: u.ok ? 'invoice.peppol' : 'invoice.peppol.mislukt', entityType: 'invoice', entityId: v.item.invoice_id ?? v.item.recurring_id ?? null,
      summary: u.ok ? `Factuur ${v.nummer} via Peppol verstuurd naar ${body.recipient} (${MERK_INFO[v.doc.merk].naam})` : `Factuur ${v.nummer} niet via Peppol verstuurd: ${u.fout}`,
      actorUserId: actor.userId, actorEmail: actor.email, metadata: { item: v.item.id, nummer: v.nummer, ontvanger: body.recipient, totaal_incl: v.doc.totalen.incl }, ...requestMeta(req),
    }).catch(() => {})
    if (!u.ok) return NextResponse.json({ error: u.fout, fouten: u.fouten ?? [], verzending: u.verzending ?? null }, { status: u.status })
    return NextResponse.json({ ok: true, verzending: u.verzending, nummer: v.nummer })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.peppol.POST') }, { status: 500 })
  }
}
