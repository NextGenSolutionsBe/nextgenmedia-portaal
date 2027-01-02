import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { leesGetal } from '@/lib/getal'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { isFactuurType } from '@/lib/facturatie/item-model'
import { safeMessage } from '@/lib/api-error'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { dienstVanRegel } from '@/lib/omzet/diensten'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import {
  inclFromExcl, lastDayOfMonth, billingDateFor, expandRevenueForMonth, normalizeInvoiceStatus,
  maandIsGefactureerd, recurringActiveInMonth, termijnOfStandaard, INVOICE_STATUSES, INVOICE_DAYS, DEFAULT_VAT, type RevenueEntry, type RecurringInvoice,
} from '@/lib/invoices'
import { removeAutoSetterInvoices } from '@/lib/sales/setter-invoices'
import { normaliseerRegels, berekenTotalen, regelUitBedrag, regelZonderNaam } from '@/lib/facturen/regels'
import { kostenPerFactuur, logKost, type FactuurRef } from '@/lib/facturen/kosten-data'
import { stelClassificatieVoor, type KostenStatus, type Classificatie } from '@/lib/facturen/kosten-winst'
import { stopRecurring, zetMaandStatus } from '@/lib/facturatie/recurring'
import { uitgegevenNummer } from '@/lib/facturatie/factuurnummer-server'
import { requestMeta } from '@/lib/audit'
import { magIk } from '@/lib/instellingen/laden'
import { koppelFout } from '@/lib/facturatie/afscherming-server'
import { klantenVoor, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { klantBtwVerlegd, zetInvoerVerlegd } from '@/lib/facturen/btw-klant-server'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Koppelt een factuur automatisch aan de bijhorende prognose (revenue_entry).
 * Match op klant + dienst + maand + bedrag excl. Bestaat er geen → maak er een aan.
 * Best-effort: faalt dit, dan blijft de factuur gewoon ongekoppeld.
 */
async function linkOrCreateForecast(admin: Admin, p: {
  client_id: string | null; service_slug: string | null; month: string; amount_excl: number
  description: string | null; recurring: boolean; start_month?: string; end_month?: string | null
}): Promise<string | null> {
  try {
    const { data: entries, error } = await admin.from('revenue_entries').select('*')
    stopBijLeesfout({ error })
    const match = ((entries ?? []) as RevenueEntry[]).find((e) => {
      if ((e.client_id ?? null) !== (p.client_id ?? null)) return false
      if ((e.service_slug ?? null) !== (p.service_slug ?? null)) return false
      const amt = e.type === 'recurring' ? Number(e.amount_per_month) || 0 : Number(e.amount) || 0
      if (Math.abs(amt - p.amount_excl) > 0.01) return false
      if (e.type === 'recurring') {
        const s = (e.start_month ?? '').slice(0, 7), en = e.end_month ? e.end_month.slice(0, 7) : null
        return !!s && s <= p.month && (!en || p.month <= en)
      }
      return (e.transaction_month ?? '').slice(0, 7) === p.month
    })
    if (match) return match.id

    const insert: Record<string, unknown> = {
      client_id: p.client_id, service_slug: p.service_slug, title: p.description || 'Automatische prognose',
      notes: 'Automatisch aangemaakt vanuit een factuur',
    }
    if (p.recurring) {
      insert.type = 'recurring'; insert.amount_per_month = p.amount_excl
      insert.start_month = `${(p.start_month ?? p.month)}-01`; insert.end_month = p.end_month ? `${p.end_month}-01` : null
    } else {
      insert.type = 'one_time'; insert.amount = p.amount_excl; insert.transaction_month = `${p.month}-01`
    }
    // Veerkrachtig: laat ontbrekende (niet-gemigreerde) kolommen vallen zodat de
    // prognose ALTIJD wordt aangemaakt (anders kreeg je een factuur zonder prognose).
    return await safeInsertId(admin, 'revenue_entries', insert)
  } catch { return null }
}

// Veerkrachtig insert/upsert: als een (nog niet gemigreerde) kolom ontbreekt
// ("Could not find the 'X' column"), laat die kolom vallen en probeer opnieuw.
// Zo blijven facturen werken ook al is de migratie nog niet gedraaid.
/**
 * Factuurlijnen die bij het opmaken meegegeven zijn (intern: classificatie,
 * kostprijs, leverancier). Raakt het factuurbedrag niet — dat staat al vast.
 * Best-effort: een fout hier laat de factuur zelf staan. Geeft terug welke lijnen er niet op kwamen.
 */
type LijnInvoer = { omschrijving?: unknown; aantal?: unknown; prijs_excl?: unknown; btw_pct?: unknown; classificatie?: unknown; opmerking?: unknown; kostprijs_excl?: unknown; leverancier?: unknown; categorie?: unknown; artikel?: unknown; eenheid?: unknown; korting_pct?: unknown; korting_eur?: unknown; is_extra?: unknown; dienst?: unknown; service_slug?: unknown }
async function slaLijnenOp(admin: Admin, ref: FactuurRef, lijnen: unknown, actor: { id: string; email?: string | null }): Promise<string[]> {
  const geweigerd: string[] = []
  if (!Array.isArray(lijnen) || lijnen.length === 0) return geweigerd
  const num = (v: unknown): number | null => leesGetal(v)
  const txt = (v: unknown): string | null => { const t = String(v ?? '').trim(); return t || null }
  let volgnr = 0
  for (const raw of lijnen as LijnInvoer[]) {
    const omschrijving = txt(raw.omschrijving) ?? txt(raw.artikel); if (!omschrijving) continue
    volgnr++
    // Prijs, aantal en korting zoals ze overal gelezen worden (de prijs op de cent, kilometers op vier decimalen).
    const { prijs_excl: prijs, aantal, korting_pct, korting_eur } = normaliseerRegels([raw])[0]
    const classificatie: Classificatie = ['dienst', 'doorgerekende_kost', 'gemengd'].includes(String(raw.classificatie)) ? (raw.classificatie as Classificatie) : 'dienst'
    try {
      const { data: l, error } = await admin.from('invoice_lines').insert({
        invoice_id: ref.invoice_id ?? null, recurring_id: ref.recurring_id ?? null, volgnr, omschrijving,
        aantal, prijs_excl: prijs, btw_pct: num(raw.btw_pct) ?? DEFAULT_VAT, classificatie, opmerking: txt(raw.opmerking),
        artikel: txt(raw.artikel) ?? omschrijving.slice(0, 120), eenheid: txt(raw.eenheid) ?? 'stuk',
        korting_pct, korting_eur, is_extra: raw.is_extra === true,
        service_slug: dienstVanRegel(raw),
      }).select('id').single()
      if (error || !l) { geweigerd.push(`artikel “${omschrijving}”`); continue }
      const kostprijs = num(raw.kostprijs_excl)
      let costId: string | null = null
      // Een kostprijs of leverancier bij de lijn → één kostrecord aan die lijn.
      // Bij een recurring factuur hoort de kost bij de startmaand; latere maanden krijgen hun kost apart.
      if (kostprijs !== null || txt(raw.leverancier)) {
        const { data: k } = await admin.from('invoice_costs').insert({
          invoice_id: ref.invoice_id ?? null, recurring_id: ref.recurring_id ?? null, maand: ref.maand ?? null, line_id: l.id,
          omschrijving, categorie: txt(raw.categorie) ?? stelClassificatieVoor(omschrijving).categorie, leverancier: txt(raw.leverancier), kostprijs_excl: kostprijs, created_by: actor.id,
        }).select('id').single()
        costId = (k?.id as string | undefined) ?? null
      }
      await logKost(admin, { ref, line_id: l.id as string, cost_id: costId, actie: 'lijn_toevoegen', nieuw: { omschrijving, classificatie, prijs_excl: prijs, kostprijs_excl: kostprijs }, effect_winst: kostprijs !== null ? -kostprijs : null, actor_user_id: actor.id, actor_email: actor.email ?? null, reden: 'bij het opmaken van de factuur' })
    } catch { /* best-effort */ }
  }
  return geweigerd
}

/** Een mislukte factuur terugdraaien lukte ook niet: dan staat ze er wel, zonder haar regels of haar maand. */
const HALF = 'Deze factuur staat in Facturen, maar is niet volledig bewaard. Verwijder ze daar en sla opnieuw op.'
/** De vorige poging loopt nog: haar regels of haar maand volgen zo. */
const NOG_BEZIG = 'Deze factuur wordt nog bewaard. Wacht even en probeer het dan opnieuw.'

/** De sleutel van één opslagactie in het scherm, of null als er geen geldige meekwam. */
const aanmaakSleutelVan = (v: unknown): string | null => (typeof v === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(v) ? `aanmaak:${v}` : null)

async function safeInsertId(admin: Admin, table: string, row: Record<string, unknown>): Promise<string> {
  const r: Record<string, unknown> = { ...row }
  for (let i = 0; i < 6; i++) {
    const { data, error } = await admin.from(table).insert(r).select('id').single()
    if (!error) return data.id as string
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in r) { delete r[col]; continue }
    throw new Error(error.message)
  }
  throw new Error('Insert mislukt')
}
async function safeUpsert(admin: Admin, table: string, row: Record<string, unknown>, onConflict: string): Promise<void> {
  const r: Record<string, unknown> = { ...row }
  for (let i = 0; i < 6; i++) {
    const { error } = await admin.from(table).upsert(r, { onConflict })
    if (!error) return
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in r) { delete r[col]; continue }
    throw new Error(error.message)
  }
}

type Row = {
  rowId: string; kind: 'eenmalig' | 'recurring'; sourceId: string; month: string
  client_id: string | null; service_slug: string | null; description: string | null
  amount_excl: number; vat_pct: number; amount_incl: number; status: string; revenue_id: string | null
  billing_date: string; clickup_task_id: string | null
  recurring_start: string | null; recurring_end: string | null; invoice_day: string | null
  contract_id: string | null; contract_title: string | null
  /** 'client' = onze omzet; setter_hours/setter_commission = een afrekening
   *  die een appointment setter ONS stuurt. */
  invoiceKind: string
  setterName: string | null
  /** Kosten en winst (intern): directe kosten, werkelijke winst, status. */
  kosten?: KostenSamenvatting
}
type KostenSamenvatting = {
  directeKosten: number; winst: number; margePct: number | null; vestingWaarde: number; nietMeetellend: number
  status: KostenStatus; aantalKosten: number; kostenOnbekend: number; waarschuwingen: string[]
  details: { omschrijving: string; categorie: string | null; leverancier: string | null; kostprijs_excl: number | null; lijn: string | null; datum: string | null; status: string; bewijs_url: string | null }[]
}

// GET ?month=YYYY-MM → samengevoegde facturen (eenmalig + recurring) + omzet + klanten
export async function GET(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const month = req.nextUrl.searchParams.get('month')
    if (!month) return NextResponse.json({ error: 'month vereist' }, { status: 400 })
    const admin = createAdminSupabaseClient()

    // Dit scherm is onze UITGAANDE facturatie — wat wij aan klanten sturen, en
    // dus onze omzet. Wat een appointment setter ONS factureert hoort hier niet
    // tussen; dat staat bij Verkoop → Resultaten en telt mee als kost.
    // Eerder gemaakte automatische regels ruimen we hier eenmalig op.
    await removeAutoSetterInvoices()

    const vast = await vastVoor(actor.id)
    const [alleFacturen, alleReeksen, recMonths, revenue, alleKlanten, mijnKlanten] = await Promise.all([
      lijstOfFout(admin.from('invoices').select('*').eq('invoice_month', month)),
      lijstOfFout(admin.from('recurring_invoices').select('*')),
      lijstOfFout(admin.from('recurring_invoice_months').select('*').eq('month', month)),
      lijstOfFout(admin.from('revenue_entries').select('*')),
      lijstOfFout(admin.from('clients').select('id, company_name').is('archived_at', null).order('company_name')),
      vast ? klantenVoor(actor.id, vast) : null,
    ])
    // Wie aan één bedrijf vastzit, ziet enkel wat van dat bedrijf is.
    const invoices = alleFacturen.filter((i) => rijVanVast(vast, actor.id, i))
    const recurring = alleReeksen.filter((i) => rijVanVast(vast, actor.id, i))
    const clients = alleKlanten.filter((k) => !mijnKlanten || mijnKlanten.has(k.id))

    // Contracttitels voor gekoppelde facturen (best-effort).
    const contractTitles = new Map<string, string>()
    try {
      const cids = Array.from(new Set(((invoices ?? []) as Record<string, unknown>[]).map((i) => i.contract_id).filter(Boolean))) as string[]
      if (cids.length > 0) {
        const { data: cts } = await admin.from('contracts').select('id, title').in('id', cids)
        for (const c of (cts ?? []) as { id: string; title: string }[]) contractTitles.set(c.id, c.title)
      }
    } catch { /* kolom kan ontbreken vóór migratie */ }

    // Namen van de setters, om te tonen van wie een afrekening komt.
    const setterNames = new Map<string, string>()
    try {
      const sids = Array.from(new Set(((invoices ?? []) as Record<string, unknown>[])
        .map((i) => i.setter_id).filter(Boolean))) as string[]
      if (sids.length > 0) {
        const { data: st } = await admin.from('sales_setters').select('id, name').in('id', sids)
        for (const x of (st ?? []) as { id: string; name: string }[]) setterNames.set(x.id, x.name)
      }
    } catch { /* kolom of tabel kan ontbreken vóór migratie */ }

    const rows: Row[] = []
    for (const i of (invoices ?? []) as Record<string, unknown>[]) {
      rows.push({
        rowId: `one:${i.id}`, kind: 'eenmalig', sourceId: i.id as string, month,
        client_id: (i.client_id ?? null) as string | null, service_slug: (i.service_slug ?? null) as string | null,
        description: (i.description ?? null) as string | null, amount_excl: Number(i.amount_excl), vat_pct: Number(i.vat_pct),
        amount_incl: Number(i.amount_incl), status: normalizeInvoiceStatus(i.status as string), revenue_id: (i.revenue_id ?? null) as string | null,
        billing_date: (i.invoice_date as string | null) ?? lastDayOfMonth(month), clickup_task_id: (i.clickup_task_id ?? null) as string | null,
        recurring_start: null, recurring_end: null, invoice_day: null,
        contract_id: (i.contract_id ?? null) as string | null,
        contract_title: i.contract_id ? (contractTitles.get(i.contract_id as string) ?? null) : null,
        invoiceKind: (i.kind as string | null) ?? 'client',
        setterName: i.setter_id ? (setterNames.get(i.setter_id as string) ?? null) : null,
      })
    }
    const recRow = new Map((recMonths ?? []).map((m: { recurring_id: string; status: string; clickup_task_id: string | null; billing_date?: string | null; invoice_id?: string | null; verwijderd_op?: string | null }) => [m.recurring_id, m]))
    for (const r of (recurring ?? []) as RecurringInvoice[]) {
      const mr = recRow.get(r.id)
      // Een maand die al gefactureerd is blijft staan, ook als de reeks intussen korter is.
      if (!recurringActiveInMonth(r, month) && !maandIsGefactureerd(mr)) continue
      rows.push({
        rowId: `rec:${r.id}:${month}`, kind: 'recurring', sourceId: r.id, month,
        client_id: r.client_id, service_slug: r.service_slug, description: r.description,
        amount_excl: Number(r.amount_excl), vat_pct: Number(r.vat_pct), amount_incl: Number(r.amount_incl),
        status: normalizeInvoiceStatus(mr?.status ?? 'te_versturen'), revenue_id: r.revenue_id,
        // Een verplaatste maand heeft haar eigen datum; anders de vaste factuurdag.
        billing_date: (mr?.billing_date ?? '').slice(0, 10) || billingDateFor(month, r.invoice_day), clickup_task_id: mr?.clickup_task_id ?? null,
        recurring_start: (r.start_month ?? '').slice(0, 7) || null, recurring_end: r.end_month ? r.end_month.slice(0, 7) : null, invoice_day: r.invoice_day ?? 'last',
        // Terugkerende facturen zijn altijd klantfacturen.
        invoiceKind: 'client', setterName: null,
        contract_id: null, contract_title: null,
      })
    }

    // Kosten en winst per rij (intern). Best-effort: de tabellen kunnen nog
    // niet gemigreerd zijn; dan blijft de lijst gewoon zonder kostenlaag.
    try {
      const per = await kostenPerFactuur(admin,
        rows.filter((r) => r.kind === 'eenmalig').map((r) => r.sourceId),
        rows.filter((r) => r.kind === 'recurring').map((r) => ({ recurring_id: r.sourceId, maand: r.month })))
      for (const r of rows) {
        const f = per.get(r.rowId)
        if (!f) continue
        const lijnNaam = new Map(f.lijnen.map((l) => [l.id, l.omschrijving]))
        r.kosten = {
          directeKosten: f.berekend.directeKosten, winst: f.berekend.winst, margePct: f.berekend.margePct, vestingWaarde: f.berekend.vestingWaarde, nietMeetellend: f.berekend.nietMeetellend,
          status: f.berekend.status, aantalKosten: f.berekend.aantalKosten, kostenOnbekend: f.berekend.kostenOnbekend, waarschuwingen: f.berekend.waarschuwingen,
          details: f.kosten.map((k) => ({ omschrijving: k.omschrijving, categorie: k.categorie, leverancier: k.leverancier, kostprijs_excl: k.kostprijs_excl, lijn: k.line_id ? (lijnNaam.get(k.line_id) ?? null) : null, datum: k.datum, status: k.status, bewijs_url: k.bewijs_url })),
        }
      }
    } catch { /* kostenlaag nog niet beschikbaar */ }

    const omzet = expandRevenueForMonth(((revenue ?? []) as RevenueEntry[]).filter((x) => !mijnKlanten || (!!x.client_id && mijnKlanten.has(x.client_id))), month)
    const omzetExcl = omzet.reduce((s, x) => s + x.amount_excl, 0)

    // Prognoses bestaan niet meer; de voortgang van een maand is nu simpelweg
    // hoeveel van de facturen effectief verstuurd is.
    const live = rows.filter((r) => r.status !== 'geannuleerd')
    const openExcl = live.filter((r) => r.status !== 'verstuurd').reduce((s, r) => s + r.amount_excl, 0)
    const doneExcl = live.filter((r) => r.status === 'verstuurd').reduce((s, r) => s + r.amount_excl, 0)
    const totalExcl = openExcl + doneExcl
    const pct = totalExcl > 0 ? Math.round((doneExcl / totalExcl) * 100) : (live.length === 0 ? 0 : 100)

    return NextResponse.json({
      rows, omzet, clients: clients ?? [],
      summary: { omzetExcl, openExcl, doneExcl, linkedExcl: doneExcl, verschil: openExcl, pct },
      billingDate: lastDayOfMonth(month),
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

async function postHandler(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json()
    const admin = createAdminSupabaseClient()
    const excl = Number(b.amount_excl) || 0
    if (b.action === 'one_time' || b.action === 'aanmaken' || b.action === 'recurring') {
      const [fout, reeksOk] = await Promise.all([koppelFout(actor.id, b), b.recurring_maand?.recurring_id ? magRijZien(actor.id, 'recurring_invoices', String(b.recurring_maand.recurring_id)) : true])
      if (fout) return fout
      if (!reeksOk) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
      // Onderneming in het buitenland: geen Belgische btw, wat het scherm ook meestuurde.
      if (await klantBtwVerlegd(admin, b.client_id)) zetInvoerVerlegd(b)
    }
    const vat = b.vat_pct != null ? Number(b.vat_pct) : DEFAULT_VAT

    // Eenmalige factuur
    if (b.action === 'one_time') {
      const month = String(b.invoice_month || '').slice(0, 7)
      if (!/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ error: 'Factuurmaand vereist' }, { status: 400 })
      const invoiceDate = b.invoice_date || lastDayOfMonth(month)
      // Automatische prognose-koppeling (link bestaande of maak nieuwe aan).
      const revenueId = b.revenue_id || await linkOrCreateForecast(admin, { client_id: b.client_id || null, service_slug: b.service_slug || null, month, amount_excl: excl, description: b.description || null, recurring: false })
      const incl = inclFromExcl(excl, vat)
      const id = await safeInsertId(admin, 'invoices', {
        client_id: b.client_id || null, service_slug: b.service_slug || null, invoice_month: month,
        invoice_date: invoiceDate, description: b.description || null,
        amount_excl: excl, vat_pct: vat, amount_incl: incl,
        // Een nieuwe factuur staat altijd op te factureren; afwerken is een aparte stap met een eigen recht.
        status: 'te_versturen', revenue_id: revenueId, created_by: actor.id,
        contract_id: b.contract_id || null, contract_bedrag_excl: excl, currency: 'EUR',
      })
      // Interne factuurlijnen (classificatie/kostprijs) uit het formulier — best-effort.
      await slaLijnenOp(admin, { invoice_id: id }, b.lines, actor)
      // Ook prognose/omzet + klant-hub verversen zodat een auto-aangemaakte prognose direct zichtbaar is.
      try {
        revalidatePath('/admin/invoices'); revalidatePath('/admin/revenue/omzet'); revalidatePath('/admin/revenue')
        if (b.client_id) revalidatePath(`/admin/clients/${b.client_id}`)
      } catch { }
      return NextResponse.json({ id, revenue_id: revenueId, warning: null })
    }

    // Factuur met regels (uit de factuureditor: planner, contractdetail of Facturen).
    if (b.action === 'aanmaken') {
      const mag = await magIk('invoices', 'toevoegen')
      if (!mag) return NextResponse.json({ error: 'Je hebt geen recht om facturen aan te maken.' }, { status: 403 })
      const invoiceDate = typeof b.invoice_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.invoice_date) ? b.invoice_date : null
      if (!invoiceDate) return NextResponse.json({ error: 'Geplande factuurdatum vereist' }, { status: 400 })
      if (!b.client_id) return NextResponse.json({ error: 'Selecteer een klant voor deze factuur.' }, { status: 400 })
      const btw = b.vat_pct != null ? Number(b.vat_pct) : DEFAULT_VAT
      if (regelZonderNaam(b.regels)) return NextResponse.json({ error: 'Geef elk artikel een naam.' }, { status: 400 })
      let regels = normaliseerRegels(b.regels, btw)
      if (regels.length === 0 && excl > 0) regels = [regelUitBedrag(String(b.description || 'Factuur'), excl, btw)]
      if (regels.length === 0) return NextResponse.json({ error: 'Voeg minstens één artikel toe.' }, { status: 400 })
      const t = berekenTotalen(regels)
      // Een item met ontbrekende prijs mag bewaard worden (het staat dan op
      // "gegevens ontbreken" en wordt niet ongemerkt afgewerkt); negatief niet.
      if (t.excl < 0) return NextResponse.json({ error: 'Het totaal kan niet negatief zijn.' }, { status: 400 })
      // Dezelfde opslagactie (dubbelklik, netwerk dat opnieuw probeert) wordt nooit twee keer verwerkt.
      const aanmaakSleutel = aanmaakSleutelVan(b.aanmaak_sleutel)
      const alFactuur = async (keer = 1): Promise<NextResponse | null> => {
        if (!aanmaakSleutel) return null
        const { data, error } = await admin.from('invoices').select('id, invoice_date, status, created_at').eq('voorstel_sleutel', aanmaakSleutel).maybeSingle()
        stopBijLeesfout({ error })
        if (!data) return null
        // Pas met haar regels (en haar maand) is ze opgeslagen.
        const heel = await Promise.all([
          admin.from('invoice_lines').select('id').eq('invoice_id', data.id).limit(1),
          ...(b.recurring_maand ? [admin.from('recurring_invoice_months').select('id').eq('invoice_id', data.id).limit(1)] : []),
        ])
        stopBijLeesfout(...heel)
        if (heel.every((r) => r.data?.length)) return NextResponse.json({ id: data.id, invoice_date: data.invoice_date, status: data.status, al_opgeslagen: true })
        // Jonger dan een verzoek kan duren: de vorige poging is er nog mee bezig, dus even wachten. Ouder: ze bleef half steken (draaiTerug).
        if (!(Date.now() - Date.parse(data.created_at) < maxDuration * 1000)) return NextResponse.json({ error: HALF }, { status: 409 })
        if (keer > 2) return NextResponse.json({ error: NOG_BEZIG }, { status: 409 })
        await new Promise((klaar) => setTimeout(klaar, 700))
        return alFactuur(keer + 1)
      }
      const al = await alFactuur()
      if (al) return al
      // Eén moment van een terugkerende facturatie met eigen artikelen: wordt
      // een eigen item, gekoppeld aan die maand. Nooit twee keer.
      const recMaand = b.recurring_maand && typeof b.recurring_maand === 'object' ? b.recurring_maand as { recurring_id?: string; maand?: string } : null
      // Wat de reeks over de factuur weet en het venster niet meestuurt: bedrijf, dienst en wie ze verstuurt.
      let reeks: Record<string, unknown> | null = null, maandNummer: string | null = null
      if (recMaand) {
        if (!recMaand.recurring_id || !/^\d{4}-\d{2}$/.test(String(recMaand.maand ?? ''))) return NextResponse.json({ error: 'Onbekende maand van de terugkerende facturatie.' }, { status: 400 })
        const gelezen = await Promise.all([
          admin.from('recurring_invoice_months').select('invoice_id, status, extern_factuurnummer').eq('recurring_id', recMaand.recurring_id).eq('month', recMaand.maand).maybeSingle(),
          admin.from('recurring_invoices').select('*').eq('id', recMaand.recurring_id).maybeSingle(),
        ])
        stopBijLeesfout(...gelezen)
        const bestaand = gelezen[0].data
        reeks = gelezen[1].data
        if (bestaand?.invoice_id) return NextResponse.json({ error: 'Voor deze maand bestaat al een eigen item. Open dat item om het aan te passen.' }, { status: 409 })
        if (normalizeInvoiceStatus(bestaand?.status) === 'verstuurd') return NextResponse.json({ error: 'Deze maand is al gefactureerd.' }, { status: 409 })
        // Kreeg deze maand al een nummer, dan verhuist het mee: anders bleef het achter op een maand die niemand nog ziet.
        maandNummer = bestaand?.extern_factuurnummer ?? null
        const vertrokken = await uitgegevenNummer(admin, [`rec:${recMaand.recurring_id}:${recMaand.maand}`])
        if (vertrokken) return NextResponse.json({ error: `Deze maand vertrok al als ${vertrokken}. Markeer ze als gefactureerd.` }, { status: 409 })
      }
      let contractBedrijf: string | null = null
      if (b.contract_id) { const c = rijOfFout(await admin.from('contracts').select('id, bedrijf').eq('id', String(b.contract_id)).maybeSingle()); if (!c) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 400 }); contractBedrijf = (c as { bedrijf?: string | null }).bedrijf ?? null }
      const month = invoiceDate.slice(0, 7)
      // Zonder eigen termijn: die van het bedrijf (factuur of contract), anders de algemene uit Instellingen (nieuwe werking fase 5).
      const termijn = b.payment_term_days != null && Number.isFinite(Number(b.payment_term_days)) ? Math.max(0, Math.round(Number(b.payment_term_days)))
        : await betaaltermijnVan(admin, typeof b.bedrijf === 'string' && b.bedrijf ? b.bedrijf : contractBedrijf ?? (reeks?.bedrijf as string | null | undefined) ?? null)
      const vervaldatum = typeof b.due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.due_date) ? b.due_date : (() => { const d = new Date(invoiceDate + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + termijn); return d.toISOString().slice(0, 10) })()
      const revenueId = b.revenue_id || await linkOrCreateForecast(admin, { client_id: b.client_id || null, service_slug: b.service_slug || null, month, amount_excl: t.excl, description: b.description || null, recurring: false })
      let id: string
      try { id = await safeInsertId(admin, 'invoices', {
        client_id: b.client_id, service_slug: b.service_slug || reeks?.service_slug || null, invoice_month: month, invoice_date: invoiceDate,
        // Een maand van een reeks gaat over die maand, ook als ze op de laatste dag van de maand ervoor staat.
        periode: recMaand && !b.prestatie_van ? recMaand.maand : b.periode || month,
        ...(reeks ? { bedrijf: reeks.bedrijf ?? null, dienst: reeks.dienst ?? null, verantwoordelijke: reeks.verantwoordelijke ?? null } : {}),
        ...(maandNummer ? { extern_factuurnummer: maandNummer } : {}),
        description: b.description || regels[0].omschrijving, amount_excl: t.excl, vat_pct: t.perBtw.length === 1 ? t.perBtw[0].pct : btw, amount_incl: t.incl,
        status: 'te_versturen', revenue_id: revenueId, created_by: actor.id, contract_id: b.contract_id || null,
        contract_bedrag_excl: t.contractueel.excl, currency: 'EUR', due_date: vervaldatum, payment_term_days: termijn, reference: b.reference || null, note: b.note || null,
        kind: 'client', source: recMaand ? 'recurring' : b.contract_id ? 'contract' : 'handmatig', betaalstatus: 'niet_betaald', betaald_bedrag: 0,
        factuur_type: isFactuurType(b.factuur_type) ? b.factuur_type : (recMaand ? 'terugkerend' : 'eenmalig'),
        terugkerende_omzet: typeof b.terugkerende_omzet === 'boolean' ? b.terugkerende_omzet : null,
        mededeling: b.mededeling ? String(b.mededeling).slice(0, 4000) : null,
        klant_referentie: b.klant_referentie ? String(b.klant_referentie).slice(0, 200) : null,
        prestatie_van: /^\d{4}-\d{2}-\d{2}$/.test(String(b.prestatie_van ?? '')) ? b.prestatie_van : null,
        prestatie_tot: /^\d{4}-\d{2}-\d{2}$/.test(String(b.prestatie_tot ?? '')) ? b.prestatie_tot : null,
        voorstel_sleutel: aanmaakSleutel,
      }) } catch (e) {
        // Unieke sleutel al gebruikt = dezelfde opslagactie liep al: dat verzoek bewaart de regels, dit geeft enkel het item terug.
        const net = /duplicate key|unique/i.test(e instanceof Error ? e.message : '') ? await alFactuur() : null
        if (net) return net
        throw e
      }
      const draaiTerug = async () => {
        const { error } = await admin.from('invoices').delete().eq('id', id)
        if (error) throw new Error(HALF, { cause: error })
      }
      const { error: le } = await admin.from('invoice_lines').insert(regels.map((r) => ({
        invoice_id: id, volgnr: r.volgnr, omschrijving: r.omschrijving, artikel: r.artikel, aantal: r.aantal, eenheid: r.eenheid,
        prijs_excl: r.prijs_excl, btw_pct: r.btw_pct, korting_pct: r.korting_pct, korting_eur: r.korting_eur ?? 0, is_extra: r.is_extra, classificatie: r.classificatie, opmerking: r.opmerking ?? null,
        service_slug: r.dienst ?? null,
      })))
      // Geen half opgeslagen factuur achterlaten: zonder regels → terugdraaien en een duidelijke fout.
      if (le) { await draaiTerug(); throw new Error(`De factuurregels konden niet bewaard worden (${le.message}). Er is niets opgeslagen.`) }
      let warning: string | null = null
      if (recMaand) {
        // De maand wijst voortaan naar dit item (de planner toont dan enkel het item);
        // kosten die al op die maand gelogd waren, verhuizen mee.
        // Maakte iemand intussen zelf een item voor deze maand of is ze net gefactureerd, dan blijft dat staan: anders telt ze twee keer.
        const maandRij = { status: 'te_versturen', invoice_id: id, billing_date: invoiceDate, ...(maandNummer ? { extern_factuurnummer: null } : {}) }
        const { data: vrij, error: ue } = await admin.from('recurring_invoice_months').update(maandRij).eq('recurring_id', recMaand.recurring_id).eq('month', recMaand.maand)
          .is('invoice_id', null).not('status', 'in', '(verstuurd,gefactureerd,betaald)').select('id')
        const { error: ie } = ue || vrij?.length ? { error: ue } : await admin.from('recurring_invoice_months').insert({ recurring_id: recMaand.recurring_id, month: recMaand.maand, ...maandRij })
        if (ie) {
          await draaiTerug()
          if (ie.code === '23505') return NextResponse.json({ error: 'Deze maand is intussen al gefactureerd of heeft al een eigen item. Open ze opnieuw.' }, { status: 409 })
          throw new Error(ie.message)
        }
        // Een kost hangt aan een factuur óf aan een maand van een reeks, en haar lijn was die van de reeks: nu aan de hele factuur.
        const { error: ke } = await admin.from('invoice_costs').update({ invoice_id: id, recurring_id: null, maand: null, line_id: null }).eq('recurring_id', recMaand.recurring_id).eq('maand', recMaand.maand)
        if (ke) warning = 'De interne kosten van deze maand konden niet mee naar deze factuur. Vul ze bij de factuur opnieuw in.'
      }
      try { await admin.from('invoice_wijzigingen').insert({ invoice_id: id, actie: 'aangemaakt', veld: null, oud: null, nieuw: `${regels.length} regel(s), € ${t.excl.toFixed(2)} excl. btw`, actor_email: actor.email ?? null }) } catch { /* */ }
      try {
        revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner'); revalidatePath('/admin/revenue/omzet')
        if (b.client_id) revalidatePath(`/admin/clients/${b.client_id}`)
        if (b.contract_id) revalidatePath(`/admin/contracts/${b.contract_id}`)
      } catch { }
      return NextResponse.json({ id, revenue_id: revenueId, invoice_date: invoiceDate, status: 'te_versturen', warning })
    }

    // Recurring factuur-definitie
    if (b.action === 'recurring') {
      const start = String(b.start_month || '').slice(0, 7)
      if (!/^\d{4}-\d{2}$/.test(start)) return NextResponse.json({ error: 'Startmaand vereist' }, { status: 400 })
      const end = b.end_month ? String(b.end_month).slice(0, 7) : null
      if (end !== null && !/^\d{4}-\d{2}$/.test(end)) return NextResponse.json({ error: 'Kies de laatste maand uit de lijst (formaat JJJJ-MM).' }, { status: 400 })
      if (end !== null && end < start) return NextResponse.json({ error: 'De laatste maand ligt vóór de eerste maand.' }, { status: 400 })
      // De artikelen komen op elke factuur van de reeks: samen moeten ze het bedrag per maand geven.
      const lijnen = Array.isArray(b.lines) ? b.lines : []
      if (regelZonderNaam(lijnen)) return NextResponse.json({ error: 'Geef elk artikel een naam.' }, { status: 400 })
      const artikelen = normaliseerRegels(lijnen, vat), som = berekenTotalen(artikelen).excl
      const naam = b.description || artikelen[0]?.omschrijving || null
      // Een eenheidsprijs wordt op de cent bewaard: enkel een groter verschil dan die afronding is een ander bedrag.
      const afronding = artikelen.reduce((n, r) => n + 0.01 + r.aantal * 0.005, 0)
      if (lijnen.length > 0 && Math.abs(som - excl) > afronding) return NextResponse.json({ error: `De artikelen tellen op tot € ${som.toFixed(2)}, maar het bedrag per maand is € ${excl.toFixed(2)}. Kijk de aantallen, prijzen en kortingen na.` }, { status: 400 })
      const perMaand = lijnen.length > 0 ? som : excl
      // Dezelfde opslagactie (dubbelklik, een verbinding die wegviel) maakt nooit een tweede reeks.
      const sleutel = aanmaakSleutelVan(b.aanmaak_sleutel)
      const alReeks = async () => {
        if (!sleutel) return null
        const { data, error } = await admin.from('recurring_invoices').select('id, revenue_id').eq('aanmaak_sleutel', sleutel).maybeSingle()
        stopBijLeesfout({ error })
        return data ? NextResponse.json({ id: data.id, revenue_id: data.revenue_id ?? null, al_opgeslagen: true }) : null
      }
      const al = await alReeks()
      if (al) return al
      const invoiceDay = INVOICE_DAYS.includes(b.invoice_day) ? b.invoice_day : 'last'
      const revenueId = b.revenue_id || await linkOrCreateForecast(admin, { client_id: b.client_id || null, service_slug: b.service_slug || null, month: start, amount_excl: perMaand, description: naam, recurring: true, start_month: start, end_month: end })
      let id: string
      try { id = await safeInsertId(admin, 'recurring_invoices', {
        client_id: b.client_id || null, service_slug: b.service_slug || null,
        start_month: start, end_month: end, description: naam,
        amount_excl: perMaand, vat_pct: vat, amount_incl: inclFromExcl(perMaand, vat),
        active: b.active !== false, revenue_id: revenueId, invoice_day: invoiceDay, created_by: actor.id,
        contract_id: b.contract_id || null, verantwoordelijke: b.verantwoordelijke ? String(b.verantwoordelijke).slice(0, 120) : null,
        payment_term_days: b.payment_term_days === undefined || b.payment_term_days === null || b.payment_term_days === '' ? null : termijnOfStandaard(b.payment_term_days),
        mededeling: b.mededeling ? String(b.mededeling).slice(0, 4000) : null,
        klant_referentie: b.klant_referentie ? String(b.klant_referentie).trim().slice(0, 200) : null,
        aanmaak_sleutel: sleutel,
      }) } catch (e) {
        // Net door een tweede verzoek met dezelfde sleutel aangemaakt.
        const net = await alReeks()
        if (net) return net
        throw e
      }
      const nietGelukt = await slaLijnenOp(admin, { recurring_id: id, maand: start }, b.lines, actor)
      // Een interne notitie hoort bij een maand: ze staat bij de eerste.
      const notitie = typeof b.note === 'string' ? b.note.trim().slice(0, 4000) : ''
      const { error: nf } = notitie ? await admin.from('recurring_invoice_months').upsert({ recurring_id: id, month: start, status: 'te_versturen', note: notitie }, { onConflict: 'recurring_id,month' }) : { error: null }
      if (nf) nietGelukt.push('interne notitie')
      try {
        revalidatePath('/admin/invoices'); revalidatePath('/admin/revenue/omzet'); revalidatePath('/admin/revenue')
        if (b.client_id) revalidatePath(`/admin/clients/${b.client_id}`)
      } catch { }
      return NextResponse.json({ id, revenue_id: revenueId, warning: nietGelukt.join(', ') || null })
    }

    // Status zetten (werkt voor beide types; recurring per maand)
    if (b.action === 'status') {
      const status = INVOICE_STATUSES.includes(b.status) ? b.status : 'te_versturen'
      // Zelfde rechten als in de planner en op de factuur zelf.
      const weg = status === 'geannuleerd' || status === 'gecrediteerd'
      if (!(await magIk('invoices', weg ? 'verwijderen' : 'goedkeuren'))) return NextResponse.json({ error: weg ? 'Je hebt geen recht om facturen te annuleren of te crediteren.' : 'Je hebt geen recht om facturen als gefactureerd te markeren.' }, { status: 403 })
      const nietAnnuleren = NextResponse.json({ error: 'Een verstuurde of betaalde factuur kan niet geannuleerd worden. Crediteer ze via de factuur zelf.' }, { status: 400 })
      if (b.kind === 'recurring') {
        if (!b.source_id || !b.month) return NextResponse.json({ error: 'source_id en month vereist' }, { status: 400 })
        const month = String(b.month).slice(0, 7)
        const [{ data: rij, error: leesFout }, zien] = await Promise.all([admin.from('recurring_invoice_months').select('status, invoice_id').eq('recurring_id', b.source_id).eq('month', month).maybeSingle(), magRijZien(actor.id, 'recurring_invoices', String(b.source_id))])
        if (!zien) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
        stopBijLeesfout({ error: leesFout })
        if (rij?.invoice_id) return NextResponse.json({ error: 'Deze maand heeft een eigen factuur. Open die factuur.' }, { status: 409 })
        if (status === 'geannuleerd' && normalizeInvoiceStatus(rij?.status) === 'verstuurd') return nietAnnuleren
        // Centrale helper: legt bij 'verstuurd' bedrag + factuurdatum vast als momentopname.
        const r = await zetMaandStatus(admin, b.source_id, month, status, { id: actor.id, email: actor.email ?? null })
        try { revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner') } catch { }
        return NextResponse.json({ ok: true, warning: r.warning })
      } else {
        if (!b.source_id) return NextResponse.json({ error: 'source_id vereist' }, { status: 400 })
        const { data: inv, error: invFout } = await admin.from('invoices').select('*').eq('id', b.source_id).maybeSingle()
        nietTeLezen(invFout)
        if (!inv || !(await magRijZien(actor.id, 'invoices', String(b.source_id)))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
        if ((status === 'te_versturen' || status === 'verstuurd') && inv.gebundeld_in) return NextResponse.json({ error: 'Deze factuur zit in een andere factuur. Zet ze daar eerst terug apart.' }, { status: 409 })
        if (status === 'geannuleerd' && normalizeInvoiceStatus(inv.status) === 'verstuurd') return nietAnnuleren
        const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
        if (status === 'verstuurd') { patch.sent_at = inv?.sent_at ?? new Date().toISOString(); patch.sent_by_email = actor.email ?? null }
        if (status === 'te_versturen') { patch.sent_at = null; patch.sent_by_email = null }
        const { error } = await admin.from('invoices').update(patch).eq('id', b.source_id)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: b.source_id, actie: status === 'verstuurd' ? 'verstuurd' : status === 'geannuleerd' ? 'geannuleerd' : 'aangepast', veld: 'status', oud: inv?.status ?? null, nieuw: status, actor_email: actor.email ?? null }) } catch { /* */ }
      }
      try { revalidatePath('/admin/invoices') } catch { }
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Aanpassen loopt via de factuur of de reeks zelf: daar zitten de rechten, het logboek en de controle of ze al vertrok.
async function patchHandler() {
  return NextResponse.json({ error: 'Pas een factuur aan via de factuur zelf (PATCH /api/admin/invoices/<id>) en een reeks via /api/admin/invoices/recurring/<id>.' }, { status: 400 })
}

// DELETE ?kind=&id=
async function deleteHandler(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id')
    const kind = req.nextUrl.searchParams.get('kind')
    if (!id) return NextResponse.json({ error: 'id vereist' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (kind === 'recurring') {
      if (!(await magRijZien(actor.id, 'recurring_invoices', id))) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden' }, { status: 404 })
      // Nooit hard verwijderen: toekomstige maanden annuleren, historiek en
      // verstuurde facturen behouden, prognose stoppen.
      const meta = requestMeta(req)
      const r = await stopRecurring(admin, id, { id: actor.id, email: actor.email ?? null }, meta.ip, meta.userAgent)
      try { revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner'); revalidatePath('/admin/revenue/omzet') } catch { }
      return NextResponse.json(r)
    }
    // Eenmalige factuur wissen loopt via /api/admin/invoices/[id] (rechten + logboek).
    return NextResponse.json({ error: 'Verwijder een factuur via de factuur zelf (DELETE /api/admin/invoices/<id>).' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Na elke wijziging volgen de taken "Factuur sturen" in de agenda (op de achtergrond).
export const POST = metFactuurTaken(postHandler)
export const PATCH = patchHandler
export const DELETE = metFactuurTaken(deleteHandler)
