import { peppolTeller, type PeppolTelRij } from '@/lib/facturen/peppol-teller'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { stopBijLeesfout } from '@/lib/leesfout'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { bereidFactuur, isVoorbereid } from '@/lib/facturen/factuur-server'
import { docWoord, factuurBestandsnaam, landCodeVan, MERK_INFO } from '@/lib/facturen/factuur-document'
import { maakFactuurPdf } from '@/lib/facturen/factuur-pdf'
import { kiesPeppolBijlagen, peppolAdres, recommandCreditnota, recommandFactuur, verzendSleutel, waaromGeenPeppol } from '@/lib/facturen/peppol'
import { isGekoppeld, laatsteVerzending, opPeppol, recommandBedrijf, verstuurViaPeppol } from '@/lib/facturen/peppol-server'
import { normalizeBtw } from '@/lib/btw'
import { clearfactsStand, clearfactsVerkoopAdres } from '@/lib/facturen/clearfacts-verkoop-server'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { VOORWAARDEN_BESTAND } from '@/lib/facturen/voorwaarden'
import { voorwaardenPdf } from '@/lib/facturen/voorwaarden-server'
import { factuurMails, peppolBevestiging } from '@/lib/facturen/factuur-mail-server'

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
 * Na een geslaagde verzending vertrekt vanzelf de bevestigingsmail met de factuur
 * naar de klant, met invoices@ in bcc (peppolBevestiging, op vraag 21 dec 2026).
 * Die gaat niet naar Clearfacts: via Peppol staat de factuur daar al (een kopie
 * van ons erbij gaf een dubbel). GET zegt naar welk adres die mail zou gaan.
 */
type Admin = ReturnType<typeof createAdminSupabaseClient>
/** De bijlagen van de factuur (Facturen → Bijlagen) en welke mee kunnen via Peppol. Lukt het lezen niet, dan een fout: nooit een factuur zonder haar bijlagen. */
async function bijlagenVan(admin: Admin, invoiceId: string | null) {
  if (!invoiceId) return { rijen: [] as { id: string; naam: string; pad: string; grootte: number | null }[], keuze: kiesPeppolBijlagen([]) }
  const { data, error } = await admin.from('invoice_bijlagen').select('id, naam, pad, grootte').eq('invoice_id', invoiceId).order('created_at')
  stopBijLeesfout({ error })
  const rijen = (data ?? []) as { id: string; naam: string; pad: string; grootte: number | null }[]
  return { rijen, keuze: kiesPeppolBijlagen(rijen) }
}

export async function GET(req: NextRequest) {
  try {
    const actor = await magIk('invoices', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet bekijken.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    // Teller: hoeveel facturen deze maand via Peppol vertrokken (Recommand laat er 25 per maand toe).
    const teller = req.nextUrl.searchParams.get('teller')
    if (teller !== null) {
      if (!/^\d{4}-\d{2}$/.test(teller)) return NextResponse.json({ error: 'Ongeldige maand' }, { status: 400 })
      const [y, m] = teller.split('-').map(Number)
      // Ruim rond de maand lezen (tijdzone), de maand zelf telt peppolTeller in Belgische tijd.
      const van = new Date(Date.UTC(y, m - 1, 1) - 2 * 86_400_000).toISOString()
      const tot = new Date(Date.UTC(y, m, 1) + 2 * 86_400_000).toISOString()
      const { data, error } = await admin.from('factuur_peppol').select('status, verstuurd_op, created_at')
        .in('status', ['bezig', 'verstuurd']).gte('created_at', van).lt('created_at', tot)
      if (error) throw new Error(error.message)
      return NextResponse.json(peppolTeller((data ?? []) as PeppolTelRij[], teller))
    }
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!(await magItemZien(actor.userId, id))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const v = await bereidFactuur(admin, { id })
    if (!isVoorbereid(v)) return NextResponse.json(v.body, { status: v.status })
    const k = v.item.detail.klant
    const land = landCodeVan(k)
    const reden = !k ? 'Er is geen klant gekoppeld.' : waaromGeenPeppol({ klant: { landCode: land, btwRuw: normalizeBtw(k.btw) || null }, regime: land === 'BE' ? 'binnenland' : land ? 'buiten_eu' : 'onbekend' })
    const ontvanger = k ? peppolAdres(k.btw) : null
    const gekoppeld = isGekoppeld()
    const [bedrijf, bereikbaar, verzending, cfAdres, cf, bij, mails] = await Promise.all([
      gekoppeld ? recommandBedrijf() : Promise.resolve(null),
      gekoppeld && !reden && ontvanger ? opPeppol(ontvanger) : Promise.resolve(null),
      laatsteVerzending(admin, [id, v.item.id]),
      clearfactsVerkoopAdres(admin),
      clearfactsStand(admin, { nummer: v.gefactureerd ? v.nummer : null, itemIds: [id, v.item.id] }),
      bijlagenVan(admin, v.item.invoice_id),
      factuurMails(admin, [id, v.item.id]),
    ])
    return NextResponse.json({
      gekoppeld,
      koppeling: bedrijf ? ('fout' in bedrijf ? { fout: bedrijf.fout } : { naam: bedrijf.naam, geverifieerd: bedrijf.geverifieerd }) : null,
      reden, ontvanger, bereikbaar, verzending,
      clearfacts: { adres: !!cfAdres, kopie: cf },
      bevestigingAan: v.doc?.klant.email ?? null,
      bijlagen: { mee: [...bij.keuze.mee.map((b) => b.naam), VOORWAARDEN_BESTAND], niet: bij.keuze.niet },
      mails,
    })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.peppol.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    // Versturen is afwerken: hetzelfde recht als markeren als gefactureerd.
    const actor = await magIk('invoices', 'goedkeuren')
    if (!actor) return NextResponse.json({ error: 'Je mag facturen niet versturen.' }, { status: 403 })
    if (!isGekoppeld()) return NextResponse.json({ error: 'Peppol is nog niet gekoppeld: de API-sleutel van Recommand staat nog niet in Vercel.' }, { status: 409 })
    const b = (await req.json().catch(() => ({}))) as { id?: unknown; nummer?: unknown; merk?: unknown }
    if (!(await magItemZien(actor.userId, String(b.id ?? '')))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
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
    // Bijlagen van de factuur die Peppol toelaat, mee als extra bijlage.
    const { rijen, keuze } = await bijlagenVan(admin, v.item.invoice_id)
    const bijlagen: { naam: string; mime: string; base64: string }[] = []
    if (keuze.mee.length) {
      const padVan = new Map(rijen.map((r) => [r.id, r.pad]))
      for (const b of keuze.mee) {
        const pad = padVan.get(b.id)
        const dl = pad ? await admin.storage.from('documenten').download(pad) : null
        if (!dl?.data) return NextResponse.json({ error: `De bijlage ${b.naam} kon niet gelezen worden. Er is niets verstuurd.` }, { status: 409 })
        bijlagen.push({ naam: b.naam, mime: b.mime, base64: Buffer.from(await dl.data.arrayBuffer()).toString('base64') })
      }
    }
    // De algemene voorwaarden gaan altijd mee (nooit een factuur zonder).
    const av = await voorwaardenPdf()
    if (!av) return NextResponse.json({ error: 'De algemene voorwaarden konden niet gelezen worden. Er is niets verstuurd; probeer zo opnieuw.' }, { status: 409 })
    bijlagen.push({ naam: VOORWAARDEN_BESTAND, mime: 'application/pdf', base64: Buffer.from(av).toString('base64') })
    const body = (v.doc.credit ? recommandCreditnota : recommandFactuur)(v.doc, { base64: Buffer.from(pdf).toString('base64'), bestandsnaam }, bijlagen)
    const u = await verstuurViaPeppol(admin, {
      itemId: v.item.id, invoiceId: v.item.invoice_id, recurringId: v.item.invoice_id ? null : v.item.recurring_id, maand: v.item.invoice_id ? null : v.item.maand,
      nummer: v.nummer, merk: v.doc.merk, ontvanger: body.recipient, totaalIncl: v.doc.totalen.incl, door: actor.email ?? null,
      sleutel: verzendSleutel(v.item.id, v.nummer), body,
    })
    await logAudit({
      action: u.ok ? 'invoice.peppol' : 'invoice.peppol.mislukt', entityType: 'invoice', entityId: v.item.invoice_id ?? v.item.recurring_id ?? null,
      summary: u.ok ? `${docWoord(v.doc)} ${v.nummer} via Peppol verstuurd naar ${body.recipient} (${MERK_INFO[v.doc.merk].naam})` : `${docWoord(v.doc)} ${v.nummer} niet via Peppol verstuurd: ${u.fout}`,
      actorUserId: actor.userId, actorEmail: actor.email, metadata: { item: v.item.id, nummer: v.nummer, ontvanger: body.recipient, totaal_incl: v.doc.totalen.incl }, ...requestMeta(req),
    }).catch(() => {})
    if (!u.ok) return NextResponse.json({ error: u.fout, fouten: u.fouten ?? [], verzending: u.verzending ?? null }, { status: u.status })
    // De bevestigingsmail naar de klant (invoices@ in bcc, niet naar Clearfacts). Mislukt die, dan blijft Peppol gewoon verstuurd.
    const ident = await leesAdminIdentiteit().catch(() => null)
    const bevestiging = await peppolBevestiging(admin, {
      id: v.item.id, nummer: v.nummer, merk: v.doc.merk, verzendingId: u.verzending.id,
      door: { id: actor.userId, email: actor.email ?? null }, naam: ident?.naam ?? null,
    }).catch((e) => { console.error('[peppol:bevestiging]', e); return { ok: false as const, reden: 'De bevestigingsmail kon niet vertrekken.' } })
    if (!bevestiging.ok) console.error('[peppol:bevestiging]', v.nummer, bevestiging.reden)
    return NextResponse.json({ ok: true, verzending: u.verzending, nummer: v.nummer, bevestiging })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'invoices.peppol.POST') }, { status: 500 })
  }
}
