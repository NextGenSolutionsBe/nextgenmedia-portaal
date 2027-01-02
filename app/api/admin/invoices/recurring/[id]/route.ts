import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesGetal } from '@/lib/getal'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'
import { INVOICE_DAYS, DEFAULT_VAT, inclFromExcl, normalizeInvoiceStatus } from '@/lib/invoices'
import { stopRecurring } from '@/lib/facturatie/recurring'
import { reeksMetBtw, zetReeksLijnen, zetReeksOpNul, zetReeksMaandenOpBtw } from '@/lib/facturatie/reeks-server'
import { legMaandenVast } from '@/lib/facturatie/maand-vastleggen'
import { OnderhoudFout, schuifOnderhoud } from '@/lib/facturatie/onderhoud-server'
import { heeftMaand } from '@/lib/facturatie/maanden'
import { reeksMaandVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { klantBtwVerlegd } from '@/lib/facturen/btw-klant-server'
import { koppelFout } from '@/lib/facturatie/afscherming-server'
import { klantenVoor, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'

export const dynamic = 'force-dynamic'

const YM = /^\d{4}-\d{2}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ververs = (clientId?: string | null) => {
  try {
    revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner'); revalidatePath('/admin/revenue'); revalidatePath('/admin/revenue/omzet')
    if (clientId) revalidatePath(`/admin/clients/${clientId}`)
  } catch { /* */ }
}

/** GET — de terugkerende facturatie met keuzelijsten, om ze te bewerken. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    if (!(await magRijZien(actor.id, 'recurring_invoices', id))) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const vast = await vastVoor(actor.id)
    const [{ data: rec, error: recFout }, { data: maanden, error: maandFout }, { data: alleKlanten, error: klantFout }, { data: alleContracten, error: contractFout }, mijnKlanten] = await Promise.all([
      admin.from('recurring_invoices').select('*').eq('id', id).maybeSingle(),
      admin.from('recurring_invoice_months').select('month, status, invoice_id').eq('recurring_id', id),
      admin.from('clients').select('id, company_name').order('company_name').limit(2000),
      admin.from('contracts').select('id, title, client_id, bedrijf, created_by').order('created_at', { ascending: false }).limit(1000),
      vast ? klantenVoor(actor.id, vast) : null,
    ])
    nietTeLezen(recFout)
    if (!rec) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
    // Zonder de maanden zou het scherm "nog niets verstuurd" tonen, zonder de lijsten "geen klant" en "geen contract".
    if (maandFout) throw new Error(maandFout.message)
    stopBijLeesfout({ error: klantFout }, { error: contractFout })
    const uitgevoerd = (maanden ?? []).filter((m) => normalizeInvoiceStatus(m.status) === 'verstuurd' || m.invoice_id).length
    const klanten = (alleKlanten ?? []).filter((k) => !mijnKlanten || mijnKlanten.has(k.id))
    const contracten = (alleContracten ?? []).filter((c) => rijVanVast(vast, actor.id, c)).map((c) => ({ id: c.id, title: c.title, client_id: c.client_id }))
    return NextResponse.json({ reeks: rec, uitgevoerd, klanten, contracten })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/**
 * PATCH — alle velden van een terugkerende facturatie aanpassen: klant,
 * contract, dienst, omschrijving, bedrag, btw, start- en eindmaand, factuurdag,
 * verantwoordelijke en betaaltermijn. Verstuurde maanden behouden hun eigen
 * momentopname; de rest volgt de nieuwe waarden.
 */
async function patchHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: oud, error: oudFout } = await admin.from('recurring_invoices').select('*').eq('id', id).maybeSingle()
    if (oudFout) throw new Error(oudFout.message)
    if (!oud || !(await magRijZien(actor.id, 'recurring_invoices', id))) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const heeft = (k: string) => Object.prototype.hasOwnProperty.call(b, k)
    const tekst = (v: unknown, max = 500) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null }
    const patch: Record<string, unknown> = {}

    if (heeft('client_id')) patch.client_id = UUID.test(String(b.client_id ?? '')) ? b.client_id : null
    if (heeft('contract_id')) patch.contract_id = UUID.test(String(b.contract_id ?? '')) ? b.contract_id : null
    if (heeft('service_slug')) patch.service_slug = tekst(b.service_slug, 100)
    if (heeft('description')) patch.description = tekst(b.description, 2000)
    if (heeft('klant_referentie')) patch.klant_referentie = tekst(b.klant_referentie, 200)
    if (heeft('verantwoordelijke')) patch.verantwoordelijke = tekst(b.verantwoordelijke, 120)
    if (heeft('payment_term_days')) {
      const d = b.payment_term_days === '' || b.payment_term_days == null ? null : leesGetal(b.payment_term_days)
      if (d !== null && (d < 0 || d > 365)) return NextResponse.json({ error: 'Betaaltermijn moet tussen 0 en 365 dagen liggen.' }, { status: 400 })
      patch.payment_term_days = d === null ? null : Math.round(d)
    }
    if (heeft('invoice_day')) patch.invoice_day = (INVOICE_DAYS as readonly string[]).includes(String(b.invoice_day)) ? b.invoice_day : 'last'
    if (heeft('start_month')) {
      const s = String(b.start_month ?? '').slice(0, 7)
      if (!YM.test(s)) return NextResponse.json({ error: 'Kies een geldige startmaand.' }, { status: 400 })
      patch.start_month = s
    }
    if (heeft('end_month')) {
      const e = b.end_month ? String(b.end_month).slice(0, 7) : null
      if (e && !YM.test(e)) return NextResponse.json({ error: 'Kies een geldige eindmaand.' }, { status: 400 })
      patch.end_month = e
    }
    // De editor stuurt altijd alles mee: enkel een andere klant of een ander contract nakijken.
    const fout = await koppelFout(actor.id, { client_id: patch.client_id !== oud.client_id ? patch.client_id : null, contract_id: patch.contract_id !== oud.contract_id ? patch.contract_id : null })
    if (fout) return fout
    const start = String(patch.start_month ?? oud.start_month ?? '').slice(0, 7)
    const eind = (heeft('end_month') ? patch.end_month : oud.end_month) as string | null
    if (eind && start && eind.slice(0, 7) < start) return NextResponse.json({ error: 'De eindmaand ligt vóór de startmaand.' }, { status: 400 })
    // Onderneming in het buitenland: geen Belgische btw, ook als de reeks nu pas naar die klant gaat. Gaat ze terug naar een gewone klant, dan komt de btw er weer op.
    const verlegd = (heeft('amount_excl') || heeft('vat_pct') || (heeft('client_id') && patch.client_id !== oud.client_id)) && await klantBtwVerlegd(admin, heeft('client_id') ? patch.client_id : oud.client_id)
    const terugNaarBtw = !verlegd && !heeft('vat_pct') && heeft('client_id') && patch.client_id !== oud.client_id && Number(oud.vat_pct) === 0 && await klantBtwVerlegd(admin, oud.client_id)
    const metBtw = verlegd ? await reeksMetBtw(admin, id) : null
    if (heeft('amount_excl') || heeft('vat_pct') || verlegd || terugNaarBtw) {
      const excl = heeft('amount_excl') ? leesGetal(b.amount_excl) : Number(oud.amount_excl)
      const vat = verlegd ? 0 : terugNaarBtw ? DEFAULT_VAT : heeft('vat_pct') ? leesGetal(b.vat_pct) : Number(oud.vat_pct ?? DEFAULT_VAT)
      if (excl === null || !Number.isFinite(excl) || excl < 0) return NextResponse.json({ error: 'Geef een geldig bedrag (bv. 1250,50).' }, { status: 400 })
      if (vat === null || vat < 0 || vat > 100) return NextResponse.json({ error: 'Btw moet tussen 0 en 100 % liggen.' }, { status: 400 })
      patch.amount_excl = excl; patch.vat_pct = vat; patch.amount_incl = inclFromExcl(excl, vat)
    }
    if (heeft('active')) patch.active = !!b.active
    if (!Object.keys(patch).length) return NextResponse.json({ ok: true })
    // Een maand die de klant al kreeg maar die nog niet gemarkeerd is, volgt nog de reeks: eerst markeren, dan pas iets anders op de factuur.
    // Bij een andere start of een ander einde telt dat enkel voor de maanden die daardoor wegvallen.
    const anders = (k: string) => k in patch && String(patch[k]) !== String((oud as Record<string, unknown>)[k])
    // Staat er een maand in de titel of de artikelen, dan telt die vanaf de start: een andere start geeft elke maand een andere tekst.
    let schuift = false
    if (anders('start_month')) {
      const lijnen = await admin.from('invoice_lines').select('artikel, omschrijving').eq('recurring_id', id).is('invoice_id', null)
      stopBijLeesfout(lijnen)
      schuift = heeftMaand([oud.description, oud.mededeling, ...(lijnen.data ?? []).flatMap((l) => [l.artikel, l.omschrijving])].filter(Boolean).join(' '))
    }
    const opFactuur = schuift || !!metBtw || ['amount_excl', 'vat_pct', 'description', 'klant_referentie', 'payment_term_days'].some(anders)
    const alle = opFactuur || anders('invoice_day') || (patch.active === false && oud.active !== false)
    if (alle || anders('start_month') || anders('end_month')) {
      const vertrokken = await reeksMaandVertrokken(admin, id, (m) => alle || (!!start && m < start) || (!!eind && m > eind.slice(0, 7)))
      if (vertrokken) return NextResponse.json({ error: vertrokken }, { status: 409 })
    }
    // Een gefactureerde maand zonder eigen factuur leest haar klant bij de reeks: die zou dan mee veranderen.
    if (oud.client_id && anders('client_id')) {
      const [maanden, vertrokken] = await Promise.all([admin.from('recurring_invoice_months').select('status, invoice_id').eq('recurring_id', id), reeksMaandVertrokken(admin, id)])
      stopBijLeesfout(maanden)
      if (vertrokken || (maanden.data ?? []).some((m) => !m.invoice_id && normalizeInvoiceStatus(m.status) === 'verstuurd')) {
        return NextResponse.json({ error: 'Van deze reeks zijn al maanden gefactureerd. Zet ze stop en maak een nieuwe reeks voor de andere klant.' }, { status: 409 })
      }
    }
    // Onderhoud dat op het contract ingesteld is, met een andere start: alle open maanden en hun facturen schuiven mee, zoals op het contract.
    if (anders('start_month') && oud.soort === 'onderhoud' && !oud.deleted_at) {
      try { await schuifOnderhoud(admin as never, id, { naar: start, eind: heeft('end_month') ? patch.end_month as string | null : undefined }, { userId: actor.id, email: actor.email ?? null }) } catch (e) {
        if (e instanceof OnderhoudFout) return NextResponse.json({ error: e.message }, { status: 409 })
        throw e
      }
      delete patch.start_month; delete patch.end_month
      if (!Object.keys(patch).length) { ververs(oud.client_id); return NextResponse.json({ ok: true }) }
    }
    // Wat al gefactureerd is, houdt zijn titel, artikelen, referentie en termijn.
    if (opFactuur) await legMaandenVast(admin, id)
    // De artikelen komen op de factuur: die gaan mee met een nieuw bedrag of tarief.
    if (typeof patch.amount_excl === 'number') {
      const uitleg = await zetReeksLijnen(admin, id, verlegd ? { ...oud, vat_pct: 0 } : oud, { excl: patch.amount_excl, btw: Number(patch.vat_pct) })
      if (uitleg) return NextResponse.json({ error: uitleg }, { status: 409 })
      if (metBtw) await zetReeksOpNul(admin, metBtw)
      if (terugNaarBtw) await zetReeksMaandenOpBtw(admin, id, DEFAULT_VAT)
    }
    patch.updated_at = new Date().toISOString()
    const { error } = await admin.from('recurring_invoices').update(patch).eq('id', id)
    if (error) throw new Error(error.message)

    const oudeWaarden = Object.fromEntries(Object.keys(patch).filter((k) => k !== 'updated_at').map((k) => [k, (oud as Record<string, unknown>)[k] ?? null]))
    const meta = requestMeta(req)
    await logAudit({
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', action: 'recurring_gewijzigd', entityType: 'recurring_invoice', entityId: id,
      summary: `Terugkerende facturatie aangepast (${Object.keys(oudeWaarden).join(', ')})`, metadata: { oud: oudeWaarden, nieuw: patch }, ip: meta.ip, userAgent: meta.userAgent,
    }).catch(() => {})
    ververs((patch.client_id as string | null) ?? oud.client_id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/**
 * DELETE — standaard STOPZETTEN (toekomstige maanden geannuleerd, historiek blijft).
 * DELETE ?definitief=1 — volledig verwijderen, enkel zolang er nog geen maand
 * verstuurd, betaald of aan een factuur gekoppeld is. De bijhorende lijnen,
 * kosten en de automatisch aangemaakte prognose gaan mee.
 */
async function deleteHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)
    const { data: rec, error: recFout } = await admin.from('recurring_invoices').select('*').eq('id', id).maybeSingle()
    nietTeLezen(recFout)
    if (!rec || !(await magRijZien(actor.id, 'recurring_invoices', id))) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })

    if (req.nextUrl.searchParams.get('definitief') !== '1') {
      const r = await stopRecurring(admin, id, { id: actor.id, email: actor.email ?? null }, meta.ip, meta.userAgent)
      ververs(rec.client_id)
      return NextResponse.json(r)
    }

    // Enkel verwijderen als zeker is dat er niets verstuurd werd: lukt het lezen niet, dan stopt het hier.
    const { data: maanden, error: maandFout } = await admin.from('recurring_invoice_months').select('month, status, invoice_id').eq('recurring_id', id)
    if (maandFout) throw new Error(maandFout.message)
    const uitgevoerd = (maanden ?? []).filter((m) => normalizeInvoiceStatus(m.status) === 'verstuurd' || m.invoice_id)
    if (uitgevoerd.length) {
      return NextResponse.json({ error: `Er zijn al ${uitgevoerd.length} maand(en) verstuurd of gefactureerd. Die horen in de historiek: zet de reeks stop in plaats van ze te verwijderen.` }, { status: 409 })
    }
    const vertrokken = await reeksMaandVertrokken(admin, id)
    if (vertrokken) return NextResponse.json({ error: vertrokken }, { status: 409 })
    // De maanden, lijnen en kosten gaan in de databank mee weg met de reeks: alles of niets.
    const { error } = await admin.from('recurring_invoices').delete().eq('id', id)
    if (error) throw new Error(error.message)
    // De prognose die er automatisch bij aangemaakt werd, enkel als zeker is dat niets anders ze gebruikt.
    if (rec.revenue_id) {
      const [facturen, reeksen] = await Promise.all([
        admin.from('invoices').select('id', { count: 'exact', head: true }).eq('revenue_id', rec.revenue_id),
        admin.from('recurring_invoices').select('id', { count: 'exact', head: true }).eq('revenue_id', rec.revenue_id),
      ])
      if (facturen.count === 0 && reeksen.count === 0) await admin.from('revenue_entries').delete().eq('id', rec.revenue_id)
    }
    await logAudit({
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', action: 'recurring_verwijderd', entityType: 'recurring_invoice', entityId: id,
      summary: `Terugkerende facturatie definitief verwijderd (${rec.description ?? rec.service_slug ?? id})`, metadata: { oud: rec }, ip: meta.ip, userAgent: meta.userAgent,
    }).catch(() => {})
    ververs(rec.client_id)
    return NextResponse.json({ ok: true, verwijderd: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Na elke wijziging volgen de taken "Factuur sturen" in de agenda (op de achtergrond).
export const PATCH = metFactuurTaken(patchHandler)
export const DELETE = metFactuurTaken(deleteHandler)
