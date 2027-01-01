import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { berekenRegel } from '@/lib/facturen/regels'
import { btwVakVan, exportMaanden, factuurDag, sluitBtwAan, type ExportMaand, type ExportReeks } from '@/lib/facturen/export'
import { laadCatalogus } from '@/lib/bedrijven/server'
import { dienstLabel } from '@/lib/omzet/diensten'
import { naarCsv, type ExportRegel } from '@/lib/financieel/fase7'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UITGEREIKT = ['verstuurd', 'gefactureerd', 'betaald']
const isDatum = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

/**
 * Export naar het facturatieprogramma (verbeterplan fase 7, punt 85):
 * GET ?van=&tot= → CSV met één regel per factuurregel: factuurnummer, datum,
 * klant, btw-nummer, handelsnaam, bedrijf, dienst, omschrijving, aantal,
 * prijs, btw en totalen. Uitgereikte facturen op factuurdatum, ook de gefactureerde
 * maanden van een reeks (die hebben geen eigen factuur). Enkel lezen, en altijd alles
 * of een fout: een half bestand voor de boekhouding is erger dan geen.
 */
export async function GET(req: NextRequest) {
  try {
    const p = await magIk('invoices', 'exporteren')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const van = req.nextUrl.searchParams.get('van'), tot = req.nextUrl.searchParams.get('tot')
    if (!isDatum(van) || !isDatum(tot) || van! > tot!) return NextResponse.json({ error: 'Kies een periode (van en tot).' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    type F = { id: string; client_id: string | null; invoice_date: string; sent_at: string | null; description: string | null; kind: string | null; amount_excl: number | null; vat_pct: number | null; service_slug: string | null; extern_factuurnummer: string | null; reference: string | null; klant_referentie: string | null; bedrijf: string | null; dienst: string | null; created_by: string | null; credit_van: string | null }
    const [vast, inv, maanden] = await Promise.all([
      vastVoor(p.userId),
      alleRijen<F>((a, b) => admin.from('invoices')
        .select('id, client_id, invoice_date, sent_at, description, status, kind, amount_excl, vat_pct, service_slug, extern_factuurnummer, reference, klant_referentie, bedrijf, dienst, created_by, credit_van')
        .in('status', UITGEREIKT).order('id').range(a, b)),
      alleRijen<ExportMaand>((a, b) => admin.from('recurring_invoice_months')
        .select('*')
        .in('status', UITGEREIKT).is('invoice_id', null).order('id').range(a, b)),
    ])
    // De periode kijkt naar de datum op de factuur zelf: vertrok ze in januari, dan hoort ze bij januari, ook als ze voor december gepland stond.
    // Wie aan één bedrijf vastzit, exporteert enkel de facturen van dat bedrijf.
    const facturen = inv.map((f) => ({ ...f, invoice_date: factuurDag(f.sent_at, String(f.invoice_date).slice(0, 10)) })).filter((f) => {
      if (f.invoice_date < van! || f.invoice_date > tot!) return false
      const k = String(f.kind ?? 'client')
      return k !== 'wam' && !k.startsWith('setter') && rijVanVast(vast, p.userId, f)
    })
    type L = { invoice_id: string; aantal: number | null; prijs_excl: number | null; btw_pct: number | null; korting_pct: number | null; korting_eur: number | null; artikel: string | null; omschrijving: string | null; service_slug: string | null; dienst: string | null; bedrijf: string | null }
    const [regels, reeksen] = await Promise.all([
      rijenBijIds<L>(facturen.map((f) => f.id), (ids, a, b) => admin.from('invoice_lines').select('id, invoice_id, volgnr, aantal, prijs_excl, btw_pct, korting_pct, korting_eur, artikel, omschrijving, service_slug, dienst, bedrijf').in('invoice_id', ids).order('volgnr').order('id').range(a, b)),
      rijenBijIds<ExportReeks>(maanden.map((m) => m.recurring_id), (ids, a, b) => admin.from('recurring_invoices').select('id, client_id, description, service_slug, dienst, bedrijf, klant_referentie, start_month, invoice_day, amount_excl, vat_pct, created_by').in('id', ids).order('id').range(a, b)),
    ])
    const vanReeks = exportMaanden(maanden, reeksen.filter((r) => rijVanVast(vast, p.userId, r)), van!, tot!)
    const klantRijen = await rijenBijIds<{ id: string; company_name: string; btw_nummer: string | null; adres_land: string | null }>([...facturen.map((f) => f.client_id), ...vanReeks.map((m) => m.reeks.client_id)],
      (ids, a, b) => admin.from('clients').select('id, company_name, btw_nummer, adres_land').in('id', ids).order('id').range(a, b))
    const klanten = new Map(klantRijen.map((k) => [k.id, { naam: k.company_name, btw: k.btw_nummer ?? '', land: k.adres_land }]))
    const cat = await laadCatalogus(admin)
    const bedrijf = (slug: string | null) => cat.bedrijven.find((b) => b.slug === slug)
    const dienstNaam = (slug: string | null) => (slug ? cat.diensten.find((d) => d.slug === slug)?.naam ?? dienstLabel(slug) : '')
    const perFactuur = new Map<string, L[]>()
    for (const r of regels) { const l = perFactuur.get(r.invoice_id) ?? []; l.push(r); perFactuur.set(r.invoice_id, l) }

    const uit: ExportRegel[] = []
    for (const f of facturen) {
      const k = f.client_id ? klanten.get(f.client_id) : undefined
      const basis = { factuurnummer: f.extern_factuurnummer || f.reference || '', datum: f.invoice_date, klant: k?.naam ?? '', btw_nummer: k?.btw ?? '', referentie: f.klant_referentie ?? '' }
      const eigen = (perFactuur.get(f.id) ?? []).map((r) => ({ ...r, be: berekenRegel({ aantal: Number(r.aantal) || 0, prijs_excl: Number(r.prijs_excl) || 0, btw_pct: Number(r.btw_pct) || 0, korting_pct: Number(r.korting_pct) || 0, korting_eur: Number(r.korting_eur) || 0 }) }))
      // Tellen de regels niet op tot de factuur (een interne lijn uit Kosten en winst), dan telt haar eigen bedrag.
      if (!eigen.length || Math.abs(eigen.reduce((t, r) => t + r.be.excl, 0) - (Number(f.amount_excl) || 0)) > 0.02) {
        const excl = Number(f.amount_excl) || 0, pct = Number(f.vat_pct ?? 21)
        const b = bedrijf(f.bedrijf)
        uit.push({ ...basis, handelsnaam: b?.handelsnaam ?? b?.naam ?? '', bedrijf: b?.naam ?? '', dienst: dienstNaam(f.dienst ?? f.service_slug), omschrijving: f.description ?? '', aantal: 1, eenheidsprijs: excl, btw_pct: pct, excl, btw: Math.round(excl * pct) / 100, incl: Math.round(excl * (100 + pct)) / 100, ...btwVakVan(k ?? null, pct, !!f.credit_van) })
        continue
      }
      const begin = uit.length
      for (const { be, ...r } of eigen) {
        const b = bedrijf(r.bedrijf ?? f.bedrijf)
        uit.push({
          ...basis, handelsnaam: b?.handelsnaam ?? b?.naam ?? '', bedrijf: b?.naam ?? '', dienst: dienstNaam(r.dienst ?? r.service_slug ?? f.dienst ?? f.service_slug),
          omschrijving: [r.artikel, r.omschrijving].filter(Boolean).join(' · ') || f.description || '', aantal: Number(r.aantal) || 0, eenheidsprijs: Number(r.prijs_excl) || 0,
          btw_pct: Number(r.btw_pct) || 0, excl: be.excl, btw: be.btw, incl: be.incl, ...btwVakVan(k ?? null, Number(r.btw_pct) || 0, !!f.credit_van),
        })
      }
      sluitBtwAan(uit, begin)
    }
    for (const m of vanReeks) {
      const k = m.reeks.client_id ? klanten.get(m.reeks.client_id) : undefined, b = bedrijf(m.reeks.bedrijf)
      uit.push({ factuurnummer: m.nummer, datum: m.datum, klant: k?.naam ?? '', btw_nummer: k?.btw ?? '', referentie: m.referentie, handelsnaam: b?.handelsnaam ?? b?.naam ?? '', bedrijf: b?.naam ?? '', dienst: dienstNaam(m.reeks.dienst ?? m.reeks.service_slug), omschrijving: m.omschrijving, aantal: 1, eenheidsprijs: m.excl, btw_pct: m.pct, excl: m.excl, btw: Math.round(m.excl * m.pct) / 100, incl: Math.round(m.excl * (100 + m.pct)) / 100, ...btwVakVan(k ?? null, m.pct) })
    }
    // Op factuurdatum; de regels van één factuur blijven bij elkaar.
    uit.sort((a, b) => a.datum.localeCompare(b.datum))
    await logAudit({ action: 'facturen.export', entityType: 'invoice', summary: `Export facturatieprogramma ${van} tot ${tot} (${uit.length} regels)`, actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
    return new NextResponse('﻿' + naarCsv(uit), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="facturen-${van}-tot-${tot}.csv"`, 'Cache-Control': 'no-store' } })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}
