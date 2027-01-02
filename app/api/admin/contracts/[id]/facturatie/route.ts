import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { inclFromExcl } from '@/lib/invoices'
import { normaliseerVerzendstatus, afgeleideBetaalstatus, isAfgesloten } from '@/lib/facturen/status'
import { normaliseerRegels, berekenTotalen, nieuweRegel } from '@/lib/facturen/regels'
import { maakReeks, valideerReeks, isDoorlopend, factuurdagVan, type ReeksInvoer } from '@/lib/facturatie/reeks'
import { berekenRegel } from '@/lib/facturen/regels'
import { urenItemZelfAangepast } from '@/lib/facturatie/uren-item-server'
import { laadAflettering } from '@/lib/contracten/aflettering-server'
import { isWijzigingSoort, WIJZIGING_LABEL } from '@/lib/contracten/aflettering'
import { logContractEvent } from '@/lib/contract-audit'
import { maakWaardeVoorstel, voorstelVan } from '@/lib/contracten/waarde-voorstel-server'
import { dagBrussel } from '@/lib/personeel/tijd'
import { klantBtwVerlegd, zetInvoerVerlegd } from '@/lib/facturen/btw-klant-server'
import { isBtwVerlegd } from '@/lib/facturen/btw-klant'
import { OnderhoudFout, maakOnderhoud, onderhoudVanContract, schuifLosOnderhoud, schuifOnderhoud, type NieuwOnderhoud } from '@/lib/facturatie/onderhoud-server'
import { isMaand } from '@/lib/facturatie/onderhoud'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Facturen van één contract. De app leidt NIETS automatisch uit het contract
 * af: de medewerker voegt facturen toe (één, meerdere of maandelijks), koppelt
 * bestaande losse facturen, of maakt ze los. Eén bron: de tabellen `invoices`
 * en `recurring_invoices` — dezelfde als Facturen en de planner.
 *
 * Rechten: contracts.bekijken → GET; contracts.aanpassen → POST.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
const UUID = /^[0-9a-f-]{36}$/i
const dag = (v: unknown) => (v ? String(v).slice(0, 10) : null)
const vandaagISO = () => dagBrussel(new Date())

export type ContractFactuurRij = {
  id: string; bron: 'invoice' | 'recurring'; invoice_date: string | null; description: string | null
  amount_excl: number; amount_incl: number; vat_pct: number; status: string; betaalstatus: string | null
  sent_at: string | null; payment_term_days: number | null; verantwoordelijke: string | null; aantal_regels: number
  recurring: { start_month: string; end_month: string | null; invoice_day: string; actief: boolean } | null
}

async function laad(admin: Admin, contractId: string, userId: string) {
  // Wie aan één bedrijf vastzit, ziet bij dezelfde klant geen facturen of contracten van het andere bedrijf.
  const vast = await vastVoor(userId)
  // select('*'): de voorstelkolommen bestaan pas na de migratie.
  const c = rijOfFout<(Record<string, unknown> & { id: string; title: string | null; client_id: string | null; status: string }) | null>(await admin.from('contracts').select('*').eq('id', contractId).maybeSingle())
  if (!c) throw new Error('Contract niet gevonden')
  // Lukt een lezing niet, dan een fout: "geen facturen" zou iemand ze nog eens laten plannen.
  const lijst = (r: { data: unknown[] | null; error?: { message: string } | null }) => { stopBijLeesfout(r); return r.data ?? [] }
  const [facturen, recurring, klant] = await Promise.all([
    admin.from('invoices').select('*').eq('contract_id', contractId).order('invoice_date').then(lijst),
    admin.from('recurring_invoices').select('*').eq('contract_id', contractId).order('start_month').then(lijst),
    c.client_id ? admin.from('clients').select('id, company_name, btw_nummer, adres_land').eq('id', c.client_id).maybeSingle().then(rijOfFout<{ company_name: string | null; btw_nummer: string | null; adres_land: string | null } | null>) : null,
  ]) as [Record<string, unknown>[], Record<string, unknown>[], { company_name: string | null; btw_nummer: string | null; adres_land: string | null } | null]
  const lijnen = facturen.length ? lijst(await admin.from('invoice_lines').select('invoice_id').in('invoice_id', facturen.map((x) => x.id))) : []
  const regelsPer = new Map<string, number>()
  for (const l of lijnen as { invoice_id: string }[]) regelsPer.set(l.invoice_id, (regelsPer.get(l.invoice_id) ?? 0) + 1)
  const vandaag = vandaagISO()
  const rijen: ContractFactuurRij[] = facturen.map((i) => {
    const st = normaliseerVerzendstatus(i.status as string)
    return {
      id: String(i.id), bron: 'invoice', invoice_date: dag(i.invoice_date), description: (i.description as string | null) ?? null,
      amount_excl: Number(i.amount_excl) || 0, amount_incl: Number(i.amount_incl) || 0, vat_pct: Number(i.vat_pct) || 0, status: st,
      betaalstatus: afgeleideBetaalstatus({ verzendstatus: st, betaaldBedrag: Number(i.betaald_bedrag) || 0, totaalIncl: Number(i.amount_incl) || 0, vervaldatum: dag(i.due_date), vandaag }),
      sent_at: dag(i.sent_at), payment_term_days: i.payment_term_days === null || i.payment_term_days === undefined ? null : Number(i.payment_term_days),
      verantwoordelijke: (i.verantwoordelijke as string | null) ?? null, aantal_regels: regelsPer.get(String(i.id)) ?? 0, recurring: null,
    }
  })
  for (const r of recurring) {
    rijen.push({
      id: String(r.id), bron: 'recurring', invoice_date: `${String(r.start_month).slice(0, 7)}-01`, description: (r.description as string | null) ?? null,
      amount_excl: Number(r.amount_excl) || 0, amount_incl: Number(r.amount_incl) || inclFromExcl(Number(r.amount_excl) || 0, Number(r.vat_pct) || 0), vat_pct: Number(r.vat_pct) || 0,
      status: r.deleted_at ? 'geannuleerd' : 'te_versturen', betaalstatus: null, sent_at: null, payment_term_days: r.payment_term_days === null || r.payment_term_days === undefined ? null : Number(r.payment_term_days),
      verantwoordelijke: (r.verantwoordelijke as string | null) ?? null, aantal_regels: 0,
      recurring: { start_month: String(r.start_month).slice(0, 7), end_month: r.end_month ? String(r.end_month).slice(0, 7) : null, invoice_day: String(r.invoice_day ?? 'last'), actief: !r.deleted_at && r.active !== false },
    })
  }
  const actief = rijen.filter((r) => r.bron === 'invoice' && !isAfgesloten(r.status as 'te_versturen'))
  const totalen = {
    aantal: actief.length,
    gepland: Math.round(actief.reduce((t, r) => t + r.amount_excl, 0) * 100) / 100,
    verstuurd: Math.round(actief.filter((r) => r.status === 'verstuurd').reduce((t, r) => t + r.amount_excl, 0) * 100) / 100,
    teFactureren: Math.round(actief.filter((r) => r.status === 'te_versturen').reduce((t, r) => t + r.amount_excl, 0) * 100) / 100,
    terugkerend: rijen.filter((r) => r.bron === 'recurring' && r.recurring?.actief).length,
  }
  // Losse facturen van dezelfde klant die achteraf aan dit contract gekoppeld kunnen worden.
  // Aflettering: contractwaarde ↔ gekoppelde facturen (zelfde bron als de lijst).
  const [afl, onderhoud] = await Promise.all([laadAflettering(admin, [contractId]).then((m) => m.get(contractId) ?? null), onderhoudVanContract(admin as never, contractId)])
  const factuurIds = [...new Set((afl?.items ?? []).map((i) => i.invoice_id).filter((x): x is string => !!x))]
  let kandidaten: { id: string; invoice_date: string | null; description: string | null; amount_excl: number; status: string; factuurnummer: string | null }[] = []
  if (c.client_id) {
    const los = lijst(await admin.from('invoices').select('id, invoice_date, description, amount_excl, status, extern_factuurnummer, reference, bedrijf, created_by').eq('client_id', c.client_id).is('contract_id', null).neq('kind', 'wam').order('invoice_date', { ascending: false }).limit(60))
    // Een maandfactuur van een contractreeks telt al bij dit contract: niet nog eens als "losse factuur" tonen.
    kandidaten = (los as Record<string, unknown>[]).filter((i) => !factuurIds.includes(String(i.id)) && rijVanVast(vast, userId, i)).map((i) => ({
      id: String(i.id), invoice_date: dag(i.invoice_date), description: (i.description as string | null) ?? null, amount_excl: Number(i.amount_excl) || 0,
      status: normaliseerVerzendstatus(i.status as string), factuurnummer: (i.extern_factuurnummer as string | null) || (i.reference as string | null) || null,
    }))
  }
  const alleRegels = factuurIds.length ? lijst(await admin.from('invoice_lines').select('*').in('invoice_id', factuurIds).order('volgnr')) : []
  const regels = (alleRegels as Record<string, unknown>[]).map((r) => ({
    id: String(r.id), invoice_id: String(r.invoice_id), artikel: (r.artikel as string | null) ?? null, omschrijving: (r.omschrijving as string | null) ?? null,
    bedrag_excl: berekenRegel({ aantal: Number(r.aantal) || 0, prijs_excl: Number(r.prijs_excl) || 0, btw_pct: Number(r.btw_pct) || 0, korting_pct: Number(r.korting_pct) || 0, korting_eur: Number(r.korting_eur) || 0 }).excl,
    is_extra: r.is_extra === true, contract_id: (r.contract_id as string | null) ?? null,
  }))
  // Andere contracten van dezelfde klant (voor een factuur die over meerdere contracten gaat).
  let andereContracten: { id: string; title: string | null }[] = []
  let gekoppeldElders: { id: string; invoice_date: string | null; description: string | null; amount_excl: number; status: string; contract_id: string; contract_titel: string | null }[] = []
  if (c.client_id) {
    const ac = lijst(await admin.from('contracts').select('id, title, bedrijf, created_by').eq('client_id', c.client_id).neq('id', contractId).neq('status', 'template'))
    andereContracten = (ac as { id: string; title: string | null; bedrijf: string | null; created_by: string | null }[]).filter((x) => rijVanVast(vast, userId, x)).map((x) => ({ id: x.id, title: x.title }))
    if (andereContracten.length) {
      const el = lijst(await admin.from('invoices').select('id, invoice_date, description, amount_excl, status, contract_id').eq('client_id', c.client_id).in('contract_id', andereContracten.map((x) => x.id)).order('invoice_date', { ascending: false }).limit(40))
      gekoppeldElders = (el as Record<string, unknown>[]).map((i) => ({ id: String(i.id), invoice_date: dag(i.invoice_date), description: (i.description as string | null) ?? null, amount_excl: Number(i.amount_excl) || 0, status: normaliseerVerzendstatus(i.status as string), contract_id: String(i.contract_id), contract_titel: andereContracten.find((x) => x.id === i.contract_id)?.title ?? null }))
        .filter((i) => !factuurIds.includes(i.id))
    }
  }
  return {
    contract: { id: c.id, title: c.title, client_id: c.client_id, status: c.status, klant_naam: klant?.company_name ?? null, btw_verlegd: isBtwVerlegd(klant ? { btw: klant.btw_nummer, land: klant.adres_land } : null) },
    facturen: rijen, totalen, kandidaten, gekoppeldElders, andereContracten, afl, regels, onderhoud,
    // Voorstel voor de contractwaarde (enkel zolang ze ontbreekt); bevestigen = actie 'waarde'.
    waardeVoorstel: c.contract_waarde_excl === null || c.contract_waarde_excl === undefined ? voorstelVan(c) : null,
    kanVoorstellen: !!(c.pdf_path || c.signed_pdf_path || c.expected_invoice_amount_excl),
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await magIk('contracts', 'bekijken')
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    if (!(await magRijZien(actor.userId, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    return NextResponse.json(await laad(createAdminSupabaseClient(), id, actor.userId))
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const actor = await magIk('contracts', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om facturen aan een contract toe te voegen.' }, { status: 403 })
    if (!(await magRijZien(actor.userId, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const b = await req.json().catch(() => ({})) as Record<string, unknown> & { action?: string }
    const meta = requestMeta(req)
    const audit = (summary: string, extra: Record<string, unknown> = {}) => logAudit({
      action: `contract.facturatie.${b.action}`, entityType: 'contract', entityId: id, summary,
      actorUserId: actor.userId, actorEmail: actor.email ?? null, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent, metadata: extra,
    })
    const klaar = async (extra: Record<string, unknown> = {}) => {
      try { revalidatePath(`/admin/contracts/${id}`); revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner') } catch { }
      // Bewaard is bewaard: lukt het opnieuw lezen niet, dan is de actie niet mislukt (anders doet iemand ze nog eens).
      return NextResponse.json({ ok: true, ...extra, ...(await laad(admin, id, actor.userId).catch(() => null)) })
    }
    const { data: c, error: cFout } = await admin.from('contracts').select('id, title, client_id, service_slug').eq('id', id).maybeSingle()
    nietTeLezen(cFout)
    if (!c) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    switch (b.action) {
      // ── Onderhoud en hosting: pas starten als de website loopt (lib/facturatie/onderhoud.ts) ──
      case 'onderhoud.maak': case 'onderhoud.schuif': case 'onderhoud.los': {
        const wie = { userId: actor.userId, email: actor.email ?? null }
        try {
          if (b.action === 'onderhoud.maak') return await klaar(await maakOnderhoud(admin as never, id, b as NieuwOnderhoud, wie))
          if (!isMaand(b.naar)) return NextResponse.json({ error: 'Kies de maand van de eerste factuur.' }, { status: 400 })
          if (b.action === 'onderhoud.los') return await klaar(await schuifLosOnderhoud(admin as never, id, b.naar, wie))
          const reeksId = String(b.reeks_id ?? '')
          const reeks = UUID.test(reeksId) ? rijOfFout<{ contract_id: string | null } | null>(await admin.from('recurring_invoices').select('contract_id').eq('id', reeksId).maybeSingle()) : null
          if (reeks?.contract_id !== id) return NextResponse.json({ error: 'Dit onderhoud hoort niet bij dit contract.' }, { status: 404 })
          const eind = 'eind' in b ? (b.eind ? String(b.eind) : null) : undefined
          const { melding } = await schuifOnderhoud(admin as never, reeksId, { naar: b.naar, eind }, wie)
          return await klaar({ melding })
        } catch (e) {
          if (e instanceof OnderhoudFout) return NextResponse.json({ error: e.message }, { status: 409 })
          throw e
        }
      }
      case 'reeks': {
        // Handmatig ingevulde reeks: één, meerdere, of maandelijks (met of zonder einde).
        if (!c.client_id) return NextResponse.json({ error: 'Koppel eerst een klant aan het contract.' }, { status: 400 })
        if (await klantBtwVerlegd(admin, c.client_id)) { zetInvoerVerlegd(b); b.btw_pct = 0 }
        const inv: ReeksInvoer = {
          type: (['eenmalig', 'meerdere', 'maandelijks'].includes(String(b.type)) ? b.type : 'eenmalig') as ReeksInvoer['type'],
          aantal: b.aantal === null || b.aantal === '' || b.aantal === undefined ? (b.type === 'eenmalig' ? 1 : null) : Number(b.aantal),
          bedrag_excl: Number(b.bedrag_excl) || 0, btw_pct: b.btw_pct === undefined ? 21 : Number(b.btw_pct),
          start_datum: String(b.start_datum ?? ''), interval_maanden: Number(b.interval_maanden) || 1,
          omschrijving: String(b.omschrijving ?? c.title ?? 'Factuur'), betalingstermijn_dagen: b.betalingstermijn_dagen === undefined || b.betalingstermijn_dagen === '' ? 30 : Number(b.betalingstermijn_dagen),
          beschrijving: b.beschrijving ? String(b.beschrijving).slice(0, 2000) : '',
          bestelbon: b.bestelbon ? String(b.bestelbon).trim().slice(0, 200) : '',
        }
        const fouten = valideerReeks(inv)
        if (fouten.length) return NextResponse.json({ error: `Controleer de invoer: ${fouten.join(', ')}.` }, { status: 400 })
        const verantwoordelijke = b.verantwoordelijke ? String(b.verantwoordelijke).slice(0, 120) : null
        const notitie = b.notitie ? String(b.notitie).slice(0, 2000) : null
        const regelsInvoer = normaliseerRegels(b.regels, inv.btw_pct)

        if (isDoorlopend(inv)) {
          const start = inv.start_datum.slice(0, 7)
          const { data: bestaand, error: leesFout } = await admin.from('recurring_invoices').select('id').eq('contract_id', id).eq('start_month', start).eq('amount_excl', inv.bedrag_excl).is('deleted_at', null).limit(1)
          stopBijLeesfout({ error: leesFout }) // anders komt er een tweede reeks naast
          if (bestaand?.length) return NextResponse.json({ error: 'Er bestaat al een maandelijkse facturatie met deze start en dit bedrag voor dit contract.' }, { status: 409 })
          const rij: Record<string, unknown> = {
            client_id: c.client_id, service_slug: c.service_slug ?? null, contract_id: id, start_month: start, end_month: null,
            description: inv.omschrijving.trim(), amount_excl: inv.bedrag_excl, vat_pct: inv.btw_pct, amount_incl: inclFromExcl(inv.bedrag_excl, inv.btw_pct),
            active: true, invoice_day: factuurdagVan(inv.start_datum), created_by: actor.userId, verantwoordelijke, payment_term_days: inv.betalingstermijn_dagen,
            klant_referentie: inv.bestelbon || null,
          }
          const ingevoegd = await insertVeerkrachtig(admin, 'recurring_invoices', rij)
          // Een langere omschrijving wordt de regel van elke maand (de maandnaam schuift mee in Facturen).
          if (inv.beschrijving?.trim() && !regelsInvoer.length) {
            const { error: le } = await admin.from('invoice_lines').insert({ recurring_id: ingevoegd, invoice_id: null, volgnr: 1, artikel: inv.omschrijving.trim().slice(0, 200), omschrijving: inv.beschrijving.trim(), aantal: 1, eenheid: 'forfait', prijs_excl: inv.bedrag_excl, btw_pct: inv.btw_pct, korting_pct: 0, is_extra: false, classificatie: 'dienst' })
            // Zoals bij een gewone factuur (POST /api/admin/invoices): zonder haar omschrijving terugdraaien, het venster houdt wat er ingevuld was.
            if (le) { await admin.from('recurring_invoices').delete().eq('id', ingevoegd); throw new Error('De omschrijving kon niet bewaard worden. Er is niets opgeslagen, probeer het opnieuw.') }
          }
          await audit(`Maandelijkse facturatie toegevoegd vanaf ${start}: € ${inv.bedrag_excl} excl.`, { recurring_id: ingevoegd })
          return klaar({ aangemaakt: 0, recurring_id: ingevoegd })
        }

        const momenten = maakReeks(inv)
        const { data: bestaande, error: leesFout } = await admin.from('invoices').select('invoice_date, amount_excl, description').eq('contract_id', id)
        stopBijLeesfout({ error: leesFout }) // anders komt elke factuur er nog eens bij
        const sleutel = (d: string, a: number, o: string | null) => `${d}|${Number(a).toFixed(2)}|${(o ?? '').trim().toLowerCase()}`
        const alBezet = new Set(((bestaande ?? []) as { invoice_date: string; amount_excl: number; description: string | null }[]).map((x) => sleutel(String(x.invoice_date).slice(0, 10), x.amount_excl, x.description)))
        const ids: string[] = []; let overgeslagen = 0
        for (const m of momenten) {
          if (alBezet.has(sleutel(m.factuurdatum, m.bedrag_excl, m.omschrijving))) { overgeslagen++; continue }   // dubbel klikken → geen dubbele facturen
          const regels = regelsInvoer.length ? regelsInvoer.map((r) => ({ ...r })) : [nieuweRegel({ artikel: m.omschrijving.slice(0, 200), omschrijving: m.beschrijving || m.omschrijving, aantal: 1, eenheid: 'forfait', prijs_excl: m.bedrag_excl }, inv.btw_pct)]
          const t = berekenTotalen(regels)
          const vervaldatum = new Date(m.factuurdatum + 'T12:00:00Z'); vervaldatum.setUTCDate(vervaldatum.getUTCDate() + inv.betalingstermijn_dagen)
          const rij: Record<string, unknown> = {
            client_id: c.client_id, contract_id: id, service_slug: c.service_slug ?? null, invoice_date: m.factuurdatum, invoice_month: m.periode, periode: m.periode,
            description: m.omschrijving, amount_excl: t.excl, vat_pct: inv.btw_pct, amount_incl: t.incl, contract_bedrag_excl: t.contractueel.excl,
            status: 'te_versturen', source: 'contract', currency: 'EUR', payment_term_days: inv.betalingstermijn_dagen, due_date: vervaldatum.toISOString().slice(0, 10),
            verantwoordelijke, note: notitie, created_by: actor.userId, klant_referentie: inv.bestelbon || null,
          }
          const invoiceId = await insertVeerkrachtig(admin, 'invoices', rij)
          const { error: le } = await admin.from('invoice_lines').insert(regels.map((r, i) => ({ invoice_id: invoiceId, volgnr: i + 1, artikel: r.artikel, omschrijving: r.omschrijving, aantal: r.aantal, eenheid: r.eenheid, prijs_excl: r.prijs_excl, btw_pct: r.btw_pct, korting_pct: r.korting_pct, is_extra: r.is_extra, classificatie: r.classificatie })))
          // Geen half opgeslagen factuur achterlaten (zoals POST /api/admin/invoices): een nieuwe poging maakt ze volledig en slaat over wat er al staat.
          if (le) {
            await admin.from('invoices').delete().eq('id', invoiceId)
            throw new Error(`De factuurregels konden niet bewaard worden. ${ids.length ? `${ids.length} van de ${momenten.length} facturen staan er al. ` : ''}Probeer het opnieuw: wat er al staat, komt er niet dubbel bij.`)
          }
          ids.push(invoiceId)
          try { await admin.from('invoice_wijzigingen').insert({ invoice_id: invoiceId, actie: 'aangemaakt', veld: 'contract', oud: null, nieuw: `Handmatig toegevoegd op contract ${c.title ?? id} (${m.volgnr}/${m.aantal})`, actor_email: actor.email ?? null }) } catch { /* */ }
        }
        await audit(`${ids.length} factuur/facturen toegevoegd aan het contract${overgeslagen ? ` (${overgeslagen} bestond al)` : ''}`, { invoice_ids: ids, type: inv.type })
        return klaar({ aangemaakt: ids.length, overgeslagen, invoice_ids: ids })
      }
      case 'koppel': {
        const invoiceId = String(b.invoice_id ?? '')
        if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'invoice_id vereist' }, { status: 400 })
        const { data: inv, error: invFout } = await admin.from('invoices').select('id, client_id, contract_id').eq('id', invoiceId).maybeSingle()
        nietTeLezen(invFout)
        if (!inv || (inv.contract_id !== id && !(await magRijZien(actor.userId, 'invoices', invoiceId)))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
        // Ook bij een contract zonder klant: een factuur van een klant hoort daar niet bij.
        if (inv.client_id && inv.client_id !== c.client_id) return NextResponse.json({ error: 'Deze factuur hoort bij een andere klant.' }, { status: 400 })
        // Al gekoppeld aan een ander contract: nooit stil verhangen (anders telt het bedrag bij het verkeerde contract).
        if (inv.contract_id && inv.contract_id !== id && b.verhangen !== true) return NextResponse.json({ error: 'Deze factuur hangt al aan een ander contract. Verdeel de regels over beide contracten, of verhang de volledige factuur.', code: 'ander_contract' }, { status: 409 })
        const { error } = await admin.from('invoices').update({ contract_id: id, client_id: inv.client_id ?? c.client_id, updated_at: new Date().toISOString() }).eq('id', invoiceId)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: invoiceId, actie: 'aangepast', veld: 'contract', oud: inv.contract_id ?? null, nieuw: id, actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Bestaande factuur aan het contract gekoppeld', { invoice_id: invoiceId })
        return klaar()
      }
      case 'regels_van': {
        // Regels van een factuur van dezelfde klant (om ze over contracten te verdelen) — wijzigt niets.
        const invoiceId = String(b.invoice_id ?? '')
        if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'invoice_id vereist' }, { status: 400 })
        const { data: inv, error: invLeesfout } = await admin.from('invoices').select('id, client_id, contract_id').eq('id', invoiceId).maybeSingle()
        nietTeLezen(invLeesfout)
        // Hangt ze al aan dit contract, dan hoort ze hier, ook als de klant van het contract intussen leeggemaakt werd.
        if (!inv || (inv.contract_id !== id && ((inv.client_id && inv.client_id !== c.client_id) || !(await magRijZien(actor.userId, 'invoices', invoiceId))))) return NextResponse.json({ error: 'Factuur niet gevonden bij deze klant.' }, { status: 404 })
        const l = await lijstOfFout<Record<string, unknown>>(admin.from('invoice_lines').select('*').eq('invoice_id', invoiceId).order('volgnr'))
        return NextResponse.json({ ok: true, factuur_contract_id: inv.contract_id, regels: l.map((r) => ({
          id: String(r.id), artikel: (r.artikel as string | null) ?? null, omschrijving: (r.omschrijving as string | null) ?? null, is_extra: r.is_extra === true, contract_id: (r.contract_id as string | null) ?? null,
          bedrag_excl: berekenRegel({ aantal: Number(r.aantal) || 0, prijs_excl: Number(r.prijs_excl) || 0, btw_pct: Number(r.btw_pct) || 0, korting_pct: Number(r.korting_pct) || 0, korting_eur: Number(r.korting_eur) || 0 }).excl,
        })) })
      }
      case 'waarde_voorstel': {
        // Enkel een voorstel: de contractwaarde zelf verandert niet (dat doet 'waarde' na bevestiging).
        const r = await maakWaardeVoorstel(admin as never, id, b.opnieuw === true)
        if (r.voorstel) await audit(`Voorstel contractwaarde: € ${r.voorstel.waarde} excl. (${r.voorstel.bron})`, { voorstel: r.voorstel })
        return klaar({ voorstel: r.voorstel, reden: r.reden, melding: r.voorstel ? 'Voorstel klaar. Kijk het na en bevestig.' : (r.reden ?? 'Geen voorstel gevonden.') })
      }
      case 'waarde': {
        // Contractwaarde excl. btw: leeg = ontbreekt (≠ € 0). Ondertekenen wordt nooit geblokkeerd.
        const ruw = b.waarde
        const waarde = ruw === null || ruw === '' || ruw === undefined ? null : Math.round(Number(String(ruw).replace(/\s/g, '').replace(',', '.')) * 100) / 100
        if (waarde !== null && (!Number.isFinite(waarde) || waarde < 0 || waarde > 100_000_000)) return NextResponse.json({ error: 'Geef een geldig bedrag excl. btw (of laat leeg).' }, { status: 400 })
        const oud = rijOfFout(await admin.from('contracts').select('contract_waarde_excl').eq('id', id).maybeSingle())
        const nu = new Date().toISOString()
        const { error } = await admin.from('contracts').update({ contract_waarde_excl: waarde, contract_waarde_gewijzigd_op: nu, contract_waarde_gewijzigd_door: actor.naam ?? actor.email ?? null }).eq('id', id)
        if (error) throw new Error(/contract_waarde/.test(error.message) ? 'De databank is nog niet bijgewerkt voor contractwaarden.' : error.message)
        await logContractEvent(admin, id, 'contractwaarde_gewijzigd', { actor: actor.email ?? actor.userId, ip: meta.ip, ua: meta.userAgent, meta: { oud: oud?.contract_waarde_excl ?? null, nieuw: waarde } })
        await audit(waarde === null ? 'Contractwaarde leeggemaakt' : `Contractwaarde: € ${waarde} excl.`, { oud: oud?.contract_waarde_excl ?? null, nieuw: waarde })
        return klaar()
      }
      case 'verdeling': {
        // Oude factuur zonder regels: expliciet vastleggen welk deel binnen de contractwaarde valt.
        const invoiceId = String(b.invoice_id ?? '')
        if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'invoice_id vereist' }, { status: 400 })
        const inv = rijOfFout(await admin.from('invoices').select('id, contract_id, amount_excl, contract_bedrag_excl').eq('id', invoiceId).maybeSingle())
        if (!inv || inv.contract_id !== id) return NextResponse.json({ error: 'Deze factuur hangt niet aan dit contract.' }, { status: 400 })
        const { count, error: telFout } = await admin.from('invoice_lines').select('id', { count: 'exact', head: true }).eq('invoice_id', invoiceId)
        stopBijLeesfout({ error: telFout })
        if (count) return NextResponse.json({ error: 'Deze factuur heeft regels: duid per regel aan wat extra kosten zijn.' }, { status: 400 })
        const bedrag = Math.round(Number(b.contract_bedrag_excl) * 100) / 100
        if (!Number.isFinite(bedrag) || bedrag < 0 || bedrag > Number(inv.amount_excl) + 0.001) return NextResponse.json({ error: 'Het bedrag binnen de contractwaarde ligt tussen € 0 en het factuurbedrag.' }, { status: 400 })
        const { error } = await admin.from('invoices').update({ contract_bedrag_excl: bedrag, updated_at: new Date().toISOString() }).eq('id', invoiceId)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: invoiceId, actie: 'aangepast', veld: 'contract_bedrag_excl', oud: inv.contract_bedrag_excl === null ? null : String(inv.contract_bedrag_excl), nieuw: String(bedrag), reden: 'Verdeling contractwaarde / extra kosten gecontroleerd', actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Verdeling contract / extra van een factuur vastgelegd', { invoice_id: invoiceId, contract_bedrag_excl: bedrag })
        return klaar()
      }
      case 'regel': {
        // Eén factuurregel: binnen contractwaarde ↔ extra kosten, en/of bij welk contract ze hoort.
        const lineId = String(b.line_id ?? '')
        if (!UUID.test(lineId)) return NextResponse.json({ error: 'line_id vereist' }, { status: 400 })
        const { data: l, error: lFout } = await admin.from('invoice_lines').select('id, invoice_id, contract_id, is_extra, classificatie').eq('id', lineId).maybeSingle()
        nietTeLezen(lFout)
        if (!l?.invoice_id) return NextResponse.json({ error: 'Regel niet gevonden.' }, { status: 404 })
        const { data: inv, error: invFout } = await admin.from('invoices').select('id, client_id, contract_id').eq('id', l.invoice_id).maybeSingle()
        nietTeLezen(invFout)
        const hoortHier = (l.contract_id ?? inv?.contract_id) === id
        if (!inv || (!hoortHier && b.contract_id !== id)) return NextResponse.json({ error: 'Deze regel hoort niet bij dit contract.' }, { status: 400 })
        // Een regel hierheen halen kan enkel van een factuur die je mag zien.
        if (!hoortHier && !(await magRijZien(actor.userId, 'invoices', inv.id))) return NextResponse.json({ error: 'Regel niet gevonden.' }, { status: 404 })
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
        if (typeof b.is_extra === 'boolean') { patch.is_extra = b.is_extra; patch.classificatie = b.is_extra ? 'doorgerekende_kost' : 'dienst' }
        if ('contract_id' in b) {
          const doel = b.contract_id === null ? null : String(b.contract_id)
          if (doel !== null && doel !== inv.contract_id) {
            const dc = rijOfFout(await admin.from('contracts').select('id, client_id').eq('id', doel).maybeSingle())
            if (!dc || (inv.client_id && dc.client_id !== inv.client_id) || (doel !== id && !(await magRijZien(actor.userId, 'contracts', doel)))) return NextResponse.json({ error: 'Kies een contract van dezelfde klant.' }, { status: 400 })
          }
          // Gelijk aan het contract van de factuur = gewoon erven (NULL).
          patch.contract_id = doel === inv.contract_id ? null : doel
        }
        // Contractueel deel van de factuur = alle niet-extra regels (zelfde regel als bij bewaren in Facturen). Vooraf gelezen: lukt dat niet, dan verandert er niets.
        const alle = 'is_extra' in patch ? await admin.from('invoice_lines').select('id, aantal, prijs_excl, btw_pct, korting_pct, korting_eur, is_extra').eq('invoice_id', inv.id) : { data: [], error: null }
        stopBijLeesfout(alle)
        // Een maanditem met uren: vanaf nu blijven zijn regels zoals ze zijn, anders gaat deze keuze bij het volgende uur verloren.
        const was = l as Record<string, unknown>
        if (['is_extra', 'classificatie', 'contract_id'].some((k) => k in patch && patch[k] !== (was[k] ?? null))) await urenItemZelfAangepast(admin, inv.id)
        const { error } = await admin.from('invoice_lines').update(patch).eq('id', lineId)
        if (error) throw new Error(/contract_id/.test(error.message) ? 'De databank is nog niet bijgewerkt voor verdeling per regel.' : error.message)
        if ('is_extra' in patch) {
          const som = ((alle.data ?? []) as Record<string, unknown>[]).filter((x) => !(x.id === l.id ? patch.is_extra : x.is_extra)).reduce((t, x) => t + Math.round(berekenRegel({ aantal: Number(x.aantal) || 0, prijs_excl: Number(x.prijs_excl) || 0, btw_pct: Number(x.btw_pct) || 0, korting_pct: Number(x.korting_pct) || 0, korting_eur: Number(x.korting_eur) || 0 }).excl * 100), 0) / 100
          const { error: somFout } = await admin.from('invoices').update({ contract_bedrag_excl: som, updated_at: new Date().toISOString() }).eq('id', inv.id)
          if (somFout) throw new Error(somFout.message)
        }
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'aangepast', veld: 'regels', oud: JSON.stringify({ is_extra: l.is_extra, contract_id: l.contract_id }), nieuw: JSON.stringify({ is_extra: patch.is_extra ?? l.is_extra, contract_id: 'contract_id' in patch ? patch.contract_id : l.contract_id }), reden: 'Aflettering contract', actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Factuurregel aangepast voor de aflettering', { line_id: lineId, ...patch })
        return klaar()
      }
      case 'wijziging.maak':
      case 'wijziging.wijzig': {
        // Vermindering of creditering registreren. De oorspronkelijke contractwaarde en de facturen blijven ongewijzigd.
        const wid = String(b.wijziging_id ?? '')
        const nieuweRij = b.action === 'wijziging.maak'
        if (!nieuweRij && !UUID.test(wid)) return NextResponse.json({ error: 'Onbekende registratie.' }, { status: 400 })
        const oud = nieuweRij ? null : rijOfFout<Record<string, unknown> | null>(await admin.from('contract_waarde_wijzigingen').select('*').eq('id', wid).eq('contract_id', id).is('verwijderd_op', null).maybeSingle())
        if (!nieuweRij && !oud) return NextResponse.json({ error: 'Deze registratie bestaat niet (meer).' }, { status: 404 })
        // Bij aanpassen komt enkel mee wat veranderde; voor de rest geldt wat bewaard staat.
        const w: Record<string, unknown> = { ...oud, ...b }
        const soort = w.soort
        if (!isWijzigingSoort(soort)) return NextResponse.json({ error: 'Kies wat er gebeurt (geannuleerd, gaat niet door, …).' }, { status: 400 })
        const bedrag = Math.round(Number(String(w.bedrag_excl ?? '').replace(/\s/g, '').replace(',', '.')) * 100) / 100
        if (!Number.isFinite(bedrag) || bedrag <= 0 || bedrag > 100_000_000) return NextResponse.json({ error: 'Geef het bedrag excl. btw (groter dan € 0).' }, { status: 400 })
        const datum = w.datum ? String(w.datum).slice(0, 10) : null
        if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) return NextResponse.json({ error: 'Geef een geldige datum.' }, { status: 400 })
        const invoiceId = w.invoice_id ? String(w.invoice_id) : null
        if (invoiceId && 'invoice_id' in b) {
          if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'Ongeldige factuur.' }, { status: 400 })
          const f = rijOfFout(await admin.from('invoices').select('id, client_id, contract_id').eq('id', invoiceId).maybeSingle())
          if (!f || (f.contract_id !== id && ((f.client_id && f.client_id !== c.client_id) || !(await magRijZien(actor.userId, 'invoices', invoiceId))))) return NextResponse.json({ error: 'Kies een factuur van deze klant.' }, { status: 400 })
        }
        const tekst = (v: unknown, max: number) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null }
        const wie = actor.naam ?? actor.email ?? null
        const velden = { soort, bedrag_excl: bedrag, datum, onderdeel: tekst(w.onderdeel, 200), reden: tekst(w.reden, 500), notitie: tekst(w.notitie, 2000), invoice_id: invoiceId }
        if (!oud) {
          // Dubbelklik: zelfde soort + bedrag + onderdeel binnen 30 seconden = niet nog eens.
          const sinds = new Date(Date.now() - 30_000).toISOString()
          const { data: recent, error: leesFout } = await admin.from('contract_waarde_wijzigingen').select('id').eq('contract_id', id).eq('soort', soort).eq('bedrag_excl', bedrag).is('verwijderd_op', null).gte('aangemaakt_op', sinds).limit(1)
          stopBijLeesfout({ error: leesFout })
          if (recent?.length) return klaar({ melding: 'Al geregistreerd.' })
          const { data: nieuw, error } = await admin.from('contract_waarde_wijzigingen').insert({ contract_id: id, ...velden, aangemaakt_door: wie }).select('id').single()
          if (error) throw new Error(/contract_waarde_wijzigingen/.test(error.message) ? 'De databank is nog niet bijgewerkt voor verminderingen.' : error.message)
          await logContractEvent(admin, id, 'contractwaarde_vermindering', { actor: actor.email ?? actor.userId, ip: meta.ip, ua: meta.userAgent, meta: { wijziging_id: nieuw.id, ...velden, label: WIJZIGING_LABEL[soort] } })
          await audit(`${WIJZIGING_LABEL[soort]}: € ${bedrag} excl.${velden.onderdeel ? ` (${velden.onderdeel})` : ''}`, { wijziging_id: nieuw.id, ...velden })
          return klaar()
        }
        const anders = Object.fromEntries(Object.entries(velden).filter(([k]) => k in b))
        if (!Object.keys(anders).length) return klaar()
        const { error } = await admin.from('contract_waarde_wijzigingen').update({ ...anders, gewijzigd_door: wie, gewijzigd_op: new Date().toISOString() }).eq('id', wid).eq('contract_id', id)
        if (error) throw new Error(error.message)
        await logContractEvent(admin, id, 'contractwaarde_vermindering_gewijzigd', { actor: actor.email ?? actor.userId, ip: meta.ip, ua: meta.userAgent, meta: { wijziging_id: wid, oud: { soort: oud.soort, bedrag_excl: oud.bedrag_excl, onderdeel: oud.onderdeel }, nieuw: velden } })
        await audit(`Vermindering aangepast: € ${oud.bedrag_excl} → € ${bedrag} excl.`, { wijziging_id: wid })
        return klaar()
      }
      case 'wijziging.verwijder': {
        // Zacht: blijft in de geschiedenis zichtbaar, telt niet meer mee.
        const wid = String(b.wijziging_id ?? '')
        if (!UUID.test(wid)) return NextResponse.json({ error: 'Onbekende registratie.' }, { status: 400 })
        const oud = rijOfFout(await admin.from('contract_waarde_wijzigingen').select('id, soort, bedrag_excl, onderdeel').eq('id', wid).eq('contract_id', id).is('verwijderd_op', null).maybeSingle())
        if (!oud) return klaar({ melding: 'Al verwijderd.' })
        const { error } = await admin.from('contract_waarde_wijzigingen').update({ verwijderd_op: new Date().toISOString(), verwijderd_door: actor.naam ?? actor.email ?? null }).eq('id', wid).eq('contract_id', id)
        if (error) throw new Error(error.message)
        await logContractEvent(admin, id, 'contractwaarde_vermindering_verwijderd', { actor: actor.email ?? actor.userId, ip: meta.ip, ua: meta.userAgent, meta: { wijziging_id: wid, soort: oud.soort, bedrag_excl: oud.bedrag_excl, onderdeel: oud.onderdeel } })
        await audit(`Vermindering verwijderd (€ ${oud.bedrag_excl} excl.)`, { wijziging_id: wid })
        return klaar()
      }
      case 'ontkoppel': {
        const invoiceId = String(b.invoice_id ?? '')
        if (!UUID.test(invoiceId)) return NextResponse.json({ error: 'invoice_id vereist' }, { status: 400 })
        // Regels die expliciet aan dit contract toegewezen waren, ook losmaken. Eerst: zolang de factuur zelf nog hier hangt, verandert er niets.
        const { error: re } = await admin.from('invoice_lines').update({ contract_id: null }).eq('invoice_id', invoiceId).eq('contract_id', id)
        stopBijLeesfout({ error: re }) // enkel een kolom die nog niet bestaat mag ontbreken
        const { error } = await admin.from('invoices').update({ contract_id: null, updated_at: new Date().toISOString() }).eq('id', invoiceId).eq('contract_id', id)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: invoiceId, actie: 'aangepast', veld: 'contract', oud: id, nieuw: null, actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Factuur losgemaakt van het contract', { invoice_id: invoiceId })
        return klaar()
      }
      default:
        return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
    }
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** Insert die ontbrekende kolommen laat vallen (app werkt ook vóór de migratie). */
async function insertVeerkrachtig(admin: Admin, tabel: string, rij: Record<string, unknown>): Promise<string> {
  const p = { ...rij }
  for (let i = 0; i < 6; i++) {
    const { data, error } = await admin.from(tabel).insert(p).select('id').single()
    if (!error) return String(data.id)
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in p) { delete p[col]; continue }
    throw new Error(error.message)
  }
  throw new Error('Opslaan mislukt')
}
