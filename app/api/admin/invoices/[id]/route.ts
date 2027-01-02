import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { leesGetal } from '@/lib/getal'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit, requestMeta } from '@/lib/audit'
import { DEFAULT_VAT, btwOfStandaard, termijnOfStandaard } from '@/lib/invoices'
import { factuurAnders, normaliseerRegels, berekenTotalen, regelUitBedrag, regelsIntussenAnders, regelZonderNaam, samengevoegdeRegels, verschillen, type FactuurRegel } from '@/lib/facturen/regels'
import { normaliseerVerzendstatus, afgeleideBetaalstatus, magInhoudBewerken, magNaar, redenVerplicht, type Verzendstatus, type Betaalstatus } from '@/lib/facturen/status'
import { vandaagBrussel } from '@/lib/facturatie/planner-model'
import { isFactuurType } from '@/lib/facturatie/item-model'
import { verwijderFactuur, VerwijderFout } from '@/lib/facturen/verwijder'
import { nummerAlGebruikt, nummerVanVertrek, vertrekSleutels } from '@/lib/facturatie/factuurnummer-server'
import { dagBrussel } from '@/lib/personeel/tijd'
import { NIET_TERUG, alMetNummer, alVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { auditElders } from '@/lib/ngs/facturatie-server'
import { isNummerBezet, zelfdeFactuurnummer } from '@/lib/facturatie/factuurnummer'
import { koppelFout } from '@/lib/facturatie/afscherming-server'
import { urenItemZelfAangepast } from '@/lib/facturatie/uren-item-server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { leesVerplaatsing, regelsAangepast } from '@/lib/facturen/kilometers'
import { klantBtwVerlegd, waaromBtwNiet, zetInvoerVerlegd } from '@/lib/facturen/btw-klant-server'

export const dynamic = 'force-dynamic'

/**
 * Eén factuur: lezen, bewerken (kop + regels), statussen en betaalstatus.
 *
 * Dit is de ENIGE plek waar een factuur inhoudelijk verandert — de
 * Facturen-module, de planner en het contractdetail praten allemaal met deze
 * route, zodat er nooit drie kopieën van dezelfde factuur bestaan.
 *
 * Rechten (bestaande rechtenmatrix, module "invoices"):
 *  · aanpassen  → kop, regels, datum, betaalstatus
 *  · goedkeuren → markeren als verstuurd (en terug)
 *  · verwijderen → annuleren of crediteren
 */

const UUID = /^[0-9a-f-]{36}$/i
const datum = (v: unknown): string | null | undefined => { if (v === null || v === '') return null; if (v === undefined) return undefined; const s = String(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined }
const tekst = (v: unknown, max: number): string | null => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null }
const num = (v: unknown): number | null => leesGetal(v)

type Admin = ReturnType<typeof createAdminSupabaseClient>

async function historiek(admin: Admin, invoiceId: string, rijen: { actie: string; veld?: string | null; oud?: string | null; nieuw?: string | null; reden?: string | null }[], actorEmail: string | null) {
  if (!rijen.length) return
  try { await admin.from('invoice_wijzigingen').insert(rijen.map((r) => ({ invoice_id: invoiceId, actie: r.actie, veld: r.veld ?? null, oud: r.oud ?? null, nieuw: r.nieuw ?? null, reden: r.reden ?? null, actor_email: actorEmail }))) } catch { /* historiek mag nooit breken */ }
}

const uitLijnen = (lijnen: Record<string, unknown>[] | null, btw: number): FactuurRegel[] => normaliseerRegels((lijnen ?? []).map((l) => ({ ...l, artikel: l.artikel ?? l.omschrijving })), btw)

/** De factuur zoals een venster ze toont. Lukt het lezen van de factuur of haar regels niet, dan een fout: opslaan zou anders haar echte regels vervangen. */
async function laad(admin: Admin, id: string) {
  const [factuur, lijnenVan, wijzigingen, nummers] = await Promise.all([
    admin.from('invoices').select('*').eq('id', id).maybeSingle(),
    admin.from('invoice_lines').select('*').eq('invoice_id', id).order('volgnr'),
    admin.from('invoice_wijzigingen').select('*').eq('invoice_id', id).order('created_at', { ascending: false }).limit(100),
    alVertrokken(admin, [id]),
  ])
  const inv = rijOfFout(factuur)
  if (!inv) return null
  stopBijLeesfout(lijnenVan, wijzigingen)
  const [klant, contract] = await Promise.all([
    inv.client_id ? admin.from('clients').select('id, company_name').eq('id', inv.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    inv.contract_id ? admin.from('contracts').select('id, title, status').eq('id', inv.contract_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  stopBijLeesfout(klant, contract)
  const btw = btwOfStandaard(inv.vat_pct)
  let regels = uitLijnen(lijnenVan.data, btw)
  // Facturen van vóór de regels: één regel die het bestaande bedrag draagt (niet opgeslagen tot iemand bewerkt).
  if (regels.length === 0) regels = [regelUitBedrag(String(inv.description ?? 'Factuur'), Number(inv.amount_excl) || 0, btw)]
  const totalen = berekenTotalen(regels)
  const verzendstatus = normaliseerVerzendstatus(inv.status)
  const vandaag = vandaagBrussel()
  return {
    factuur: {
      ...inv, verzendstatus,
      betaalstatus_afgeleid: afgeleideBetaalstatus({ verzendstatus, betaaldBedrag: Number(inv.betaald_bedrag) || 0, totaalIncl: Number(inv.amount_incl) || 0, vervaldatum: inv.due_date ? String(inv.due_date).slice(0, 10) : null, vandaag }),
      klant_naam: (klant.data as { company_name?: string } | null)?.company_name ?? null,
      contract_titel: (contract.data as { title?: string } | null)?.title ?? null,
      magInhoud: magInhoudBewerken(verzendstatus),
    },
    regels, totalen, wijzigingen: wijzigingen.data ?? [], vandaag,
    /** Het nummer waarmee de klant ze al kreeg (per mail of via Peppol), ook zolang niemand ze markeerde. */
    vertrokken: nummers.get(id) ?? null,
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (!(await magRijZien(actor.id, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const d = await laad(admin, id)
    if (!d) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    return NextResponse.json(d)
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

const ververs = (inv: { client_id?: string | null; contract_id?: string | null }) => {
  try {
    revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner')
    if (inv.contract_id) revalidatePath(`/admin/contracts/${inv.contract_id}`)
    if (inv.client_id) revalidatePath(`/admin/clients/${inv.client_id}`)
  } catch { /* */ }
}

/**
 * PATCH — kop en/of regels bijwerken. Inhoud (klant, contract, regels,
 * bedragen, btw) kan enkel zolang de factuur nog niet verstuurd is; datum,
 * vervaldatum, referentie en interne notitie mogen altijd.
 */
async function patchHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await magIk('invoices', 'aanpassen')
    if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om facturen aan te passen.' }, { status: 403 })
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const admin = createAdminSupabaseClient()
    const inv = rijOfFout(await admin.from('invoices').select('*').eq('id', id).maybeSingle())
    if (!inv || !(await magRijZien(actor.userId, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const status = normaliseerVerzendstatus(inv.status)
    const inhoudOk = magInhoudBewerken(status)
    // Een creditnota volgt haar factuur: klant, regels, bedrag en btw liggen vast.
    if (inv.credit_van && ['client_id', 'contract_id', 'regels', 'amount_excl', 'vat_pct', 'description', 'km_ritten', 'currency'].some((k) => k in b)) return NextResponse.json({ error: 'Een creditnota pas je niet aan. Verwijder ze en maak een nieuwe vanaf de factuur.' }, { status: 409 })
    // Onderneming in het buitenland: geen Belgische btw. Een factuur die de klant al kreeg, houdt haar btw (ook gecrediteerd of geannuleerd).
    const andereKlant = 'client_id' in b && (b.client_id || null) !== inv.client_id
    if (status === 'te_versturen' && b.al_vertrokken !== true && (andereKlant || ['regels', 'amount_excl', 'vat_pct'].some((k) => k in b))) {
      const verlegd = await klantBtwVerlegd(admin, 'client_id' in b ? b.client_id : inv.client_id)
      // Gaat ze naar een andere klant zonder dat de artikelen meekomen, dan volgt de btw die klant: naar 0%, of terug naar het gewone tarief.
      if (andereKlant && !('regels' in b) && !('amount_excl' in b) && (verlegd || await klantBtwVerlegd(admin, inv.client_id))) {
        const { data, error } = await admin.from('invoice_lines').select('*').eq('invoice_id', id).order('volgnr')
        if (error) throw new Error(error.message)
        const nu = uitLijnen(data, btwOfStandaard(inv.vat_pct))
        if (nu.length) b.regels = nu.map((r) => ({ ...r, btw_pct: r.btw_pct === 0 ? DEFAULT_VAT : r.btw_pct }))
        else b.amount_excl = inv.amount_excl
        b.vat_pct = DEFAULT_VAT
      }
      if (verlegd) zetInvoerVerlegd(b)
    }

    const patch: Record<string, unknown> = {}
    // Altijd aanpasbaar.
    if ('invoice_date' in b) { const d = datum(b.invoice_date); if (d === undefined || d === null) return NextResponse.json({ error: 'Ongeldige factuurdatum.' }, { status: 400 }); patch.invoice_date = d; patch.invoice_month = d.slice(0, 7) }
    if ('due_date' in b) { const d = datum(b.due_date); if (d === undefined) return NextResponse.json({ error: 'Ongeldige vervaldatum.' }, { status: 400 }); patch.due_date = d }
    if ('periode' in b) patch.periode = tekst(b.periode, 40)
    if ('reference' in b) patch.reference = tekst(b.reference, 120)
    if ('note' in b) patch.note = tekst(b.note, 4000)
    if ('verantwoordelijke' in b) patch.verantwoordelijke = tekst(b.verantwoordelijke, 120)
    // Facturatieplanner: type, mededeling voor op de factuur, klantreferentie,
    // prestatieperiode en het externe factuurnummer (Bram, achteraf) — altijd aanpasbaar.
    if ('factuur_type' in b) patch.factuur_type = isFactuurType(b.factuur_type) ? b.factuur_type : null
    if ('terugkerende_omzet' in b) patch.terugkerende_omzet = typeof b.terugkerende_omzet === 'boolean' ? b.terugkerende_omzet : null
    if ('mededeling' in b) patch.mededeling = tekst(b.mededeling, 4000)
    if ('klant_referentie' in b) patch.klant_referentie = tekst(b.klant_referentie, 200)
    if ('extern_factuurnummer' in b) {
      patch.extern_factuurnummer = tekst(b.extern_factuurnummer, 60)
      const waar = await nummerAlGebruikt(admin, patch.extern_factuurnummer as string | null, { invoice_id: id, bewaard: inv.extern_factuurnummer })
      if (waar) return NextResponse.json({ error: `Factuurnummer ${patch.extern_factuurnummer} staat al op ${waar}.`, code: 'nummer_bezet' }, { status: 409 })
      if (patch.extern_factuurnummer !== (inv.extern_factuurnummer ?? null)) {
        const al = (await alVertrokken(admin, [id])).get(id)
        if (al && !zelfdeFactuurnummer(al, patch.extern_factuurnummer as string | null)) return NextResponse.json({ error: alMetNummer(al) }, { status: 409 })
      }
    }
    if ('prestatie_van' in b) { const d = datum(b.prestatie_van); if (d === undefined) return NextResponse.json({ error: 'Ongeldige startdatum van de prestatieperiode.' }, { status: 400 }); patch.prestatie_van = d }
    if ('prestatie_tot' in b) { const d = datum(b.prestatie_tot); if (d === undefined) return NextResponse.json({ error: 'Ongeldige einddatum van de prestatieperiode.' }, { status: 400 }); patch.prestatie_tot = d }
    // Werkelijke verzenddatum: bij een verstuurde factuur aanpasbaar (verwacht binnen rekent daarmee).
    if ('sent_at' in b && status === 'verstuurd') { const d = datum(b.sent_at); if (d === undefined || d === null) return NextResponse.json({ error: 'Ongeldige verzenddatum.' }, { status: 400 }); patch.sent_at = `${d}T12:00:00Z`; if (d !== dagBrussel(inv.sent_at) && (await alVertrokken(admin, [id])).has(id)) return NextResponse.json({ error: 'De klant heeft deze factuur al, met haar datum erop. Die kan niet meer veranderen.' }, { status: 409 }) }
    // Koppeling aan een contract mag altijd (ook achteraf, ook na versturen): het verandert de factuur zelf niet.
    if ('contract_id' in b) { const c = b.contract_id ? String(b.contract_id) : null; if (c && !rijOfFout(await admin.from('contracts').select('id').eq('id', c).maybeSingle())) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 400 }); patch.contract_id = c }
    if ('payment_term_days' in b) { const n = num(b.payment_term_days); patch.payment_term_days = n === null ? null : Math.max(0, Math.round(n)) }
    // Enkel vóór versturen.
    const inhoudVelden = ['client_id', 'description', 'currency', 'vat_pct', 'service_slug', 'regels', 'amount_excl']
    void inhoudVelden; void inhoudOk
    if ('client_id' in b) { const c = b.client_id ? String(b.client_id) : null; if (c && !rijOfFout(await admin.from('clients').select('id').eq('id', c).maybeSingle())) return NextResponse.json({ error: 'Klant niet gevonden.' }, { status: 400 }); patch.client_id = c }
    if ('description' in b) patch.description = tekst(b.description, 500)
    if ('service_slug' in b) patch.service_slug = tekst(b.service_slug, 80)
    if ('currency' in b) patch.currency = (tekst(b.currency, 3) ?? 'EUR').toUpperCase()
    if ('vat_pct' in b) { const n = num(b.vat_pct); if (n === null || n < 0 || n > 100) return NextResponse.json({ error: 'Ongeldig btw-tarief.' }, { status: 400 }); patch.vat_pct = n }
    // Kilometervergoeding: de ritten achter de kilometerregel (om later aan te passen). null = weg.
    if ('km_ritten' in b) patch.km_ritten = b.km_ritten === null ? null : leesVerplaatsing(b.km_ritten)

    const btw = typeof patch.vat_pct === 'number' ? patch.vat_pct : btwOfStandaard(inv.vat_pct)
    let regels: FactuurRegel[] | null = null
    if ('regels' in b) {
      if (regelZonderNaam(b.regels)) return NextResponse.json({ error: 'Geef elk artikel een naam.' }, { status: 400 })
      regels = normaliseerRegels(b.regels, btw)
      if (regels.length === 0) return NextResponse.json({ error: 'Een factuur heeft minstens één regel.' }, { status: 400 })
    } else if ('amount_excl' in b) {
      const n = num(b.amount_excl)
      if (n === null || n < 0) return NextResponse.json({ error: 'Ongeldig bedrag.' }, { status: 400 })
      regels = [regelUitBedrag(String(patch.description ?? inv.description ?? 'Factuur'), n, btw)]
    }
    if (regels) {
      const t = berekenTotalen(regels)
      patch.amount_excl = t.excl; patch.amount_incl = t.incl
      // Contractueel deel = de niet-extra regels; extra kosten wijzigen het contractbedrag niet.
      patch.contract_bedrag_excl = t.contractueel.excl
      if (!('vat_pct' in b) && t.perBtw.length === 1) patch.vat_pct = t.perBtw[0].pct
    }
    if (Object.keys(patch).length === 0 && !regels) return NextResponse.json({ ok: true })
    // De regels zoals ze nu bewaard zijn: één keer gelezen, vóór er iets verandert.
    let bewaard: FactuurRegel[] = [], bestaandeIds = new Set<string>()
    if (regels) {
      const { data, error: re } = await admin.from('invoice_lines').select('*').eq('invoice_id', id).order('volgnr')
      if (re) throw new Error(re.message)
      bewaard = uitLijnen(data, btwOfStandaard(inv.vat_pct)); bestaandeIds = new Set((data ?? []).map((l) => String(l.id)))
      // Zette iemand er intussen facturen bij of terug apart, dan zou een oud venster die regels wissen of dubbel zetten.
      if (Array.isArray(b.samengevoegde_regels)) {
        const geladen = new Set(b.samengevoegde_regels.map(String)), nu = samengevoegdeRegels(bewaard)
        if (nu.length !== geladen.size || nu.some((l) => !geladen.has(l))) return NextResponse.json({ error: 'Deze factuur is intussen samengevoegd of terug apart gezet. Open ze opnieuw.' }, { status: 409 })
      }
      // Idem als er intussen uren, kilometers of een andere prijs op kwamen: opslaan zou dat werk wissen of terugzetten.
      if (Array.isArray(b.geladen_regels) && regelsIntussenAnders(bewaard, b.geladen_regels, regels)) return NextResponse.json({ error: 'Deze factuur is intussen aangepast. Open ze opnieuw.' }, { status: 409 })
    }
    // Wat de klant al kreeg, verandert enkel vanuit een venster dat dat zegt (Factuur bewerken): nooit door een venster dat nog openstond of een los knopje.
    const wasRegels = bewaard.length ? bewaard : [regelUitBedrag(String(inv.description ?? 'Factuur'), Number(inv.amount_excl) || 0, btwOfStandaard(inv.vat_pct))]
    const inhoudAnders = (regels && factuurAnders(wasRegels, regels)) || ('client_id' in patch && patch.client_id !== inv.client_id) || ('vat_pct' in patch && patch.vat_pct !== btwOfStandaard(inv.vat_pct))
    if (inhoudAnders) {
      // Via de app gemaild of via Peppol verstuurd: wat de klant en zijn boekhouding hebben, verandert nooit meer.
      const weg = (await alVertrokken(admin, [id], true)).get(id)
      if (weg) return NextResponse.json({ error: `Deze factuur vertrok al als ${weg}, dus klant, artikelen, bedrag en btw liggen vast. Verbeteren kan enkel met een creditnota en een nieuwe factuur.` }, { status: 409 })
    }
    if (b.al_vertrokken !== true && inhoudAnders) {
      const nr = (await alVertrokken(admin, [id])).get(id) ?? (status === 'verstuurd' ? inv.extern_factuurnummer : null)
      if (nr || status === 'verstuurd') return NextResponse.json({ error: `Deze factuur ${nr ? `vertrok al als ${nr}` : 'is al gefactureerd'}. Wil je ze toch aanpassen, open ze dan opnieuw met Factuur bewerken.` }, { status: 409 })
    }
    const koppel = await koppelFout(actor.userId, { client_id: patch.client_id !== inv.client_id ? patch.client_id : null, contract_id: patch.contract_id !== inv.contract_id ? patch.contract_id : null })
    if (koppel) return koppel
    // Vervaldatum = geplande datum + betaaltermijn (standaard 30 dagen), tenzij
    // ze uitdrukkelijk meegegeven wordt. Zo klopt "verwacht binnen" altijd.
    if (!('due_date' in b) && ('invoice_date' in b || 'payment_term_days' in b)) {
      const dagen = termijnOfStandaard('payment_term_days' in patch ? patch.payment_term_days : inv.payment_term_days)
      const d = new Date(((patch.invoice_date as string | undefined) ?? String(inv.invoice_date).slice(0, 10)) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + dagen)
      patch.due_date = d.toISOString().slice(0, 10)
    }
    // Een maanditem met uren: zijn de regels zelf aangepast, dan werkt de app het niet meer bij, ook niet met hetzelfde totaal.
    if (regels && bestaandeIds.size && String(inv.voorstel_sleutel ?? '').startsWith('uren:') && regelsAangepast(bewaard, regels)) await urenItemZelfAangepast(admin, id)
    patch.updated_at = new Date().toISOString()

    let { error } = await admin.from('invoices').update(patch).eq('id', id)
    // Vóór de migratie bestaat km_ritten nog niet: de factuur zelf gaat voor.
    if (error && 'km_ritten' in patch && /km_ritten/.test(error.message)) {
      delete patch.km_ritten
      ;({ error } = await admin.from('invoices').update(patch).eq('id', id))
    }
    if (isNummerBezet(error)) return NextResponse.json({ error: `Factuurnummer ${patch.extern_factuurnummer ?? inv.extern_factuurnummer} staat al op een andere factuur.`, code: 'nummer_bezet' }, { status: 409 })
    if (error) throw new Error(error.message)
    let kostenLosgekoppeld = 0
    if (regels) {
      // Regels bijwerken OP HUN ID, niet alles wissen en opnieuw invoegen: aan
      // een regel kunnen kosten hangen (invoice_costs.line_id, ON DELETE SET
      // NULL). Wissen + opnieuw invoegen maakte van elke kost stil een kost op
      // "de hele factuur". Bestaande regels → update, nieuwe → insert, enkel
      // regels die uit de editor verdwenen → delete.
      const behouden = new Set<string>()
      const lijnVelden = (r: FactuurRegel) => ({
        volgnr: r.volgnr, omschrijving: r.omschrijving, artikel: r.artikel, aantal: r.aantal, eenheid: r.eenheid,
        prijs_excl: r.prijs_excl, btw_pct: r.btw_pct, korting_pct: r.korting_pct, korting_eur: r.korting_eur ?? 0, is_extra: r.is_extra, classificatie: r.classificatie, opmerking: r.opmerking ?? null,
        ...(r.dienst !== undefined ? { service_slug: r.dienst } : {}),
      })
      const nieuw: ReturnType<typeof lijnVelden>[] = []
      const nu = new Date().toISOString()
      for (const r of regels) {
        // Enkel een id van DEZE factuur telt, en elk id maar één keer (een gedupliceerde regel is nieuw).
        if (r.id && bestaandeIds.has(r.id) && !behouden.has(r.id)) {
          behouden.add(r.id)
          const { error: ue } = await admin.from('invoice_lines').update({ ...lijnVelden(r), updated_at: nu }).eq('id', r.id).eq('invoice_id', id)
          if (ue) throw new Error(ue.message)
        } else {
          nieuw.push(lijnVelden(r))
        }
      }
      const weg = [...bestaandeIds].filter((lid) => !behouden.has(lid))
      if (weg.length) {
        // Kosten aan een verwijderde regel blijven bestaan maar hangen daarna aan de hele factuur; dat komt in de historiek.
        try {
          const { count } = await admin.from('invoice_costs').select('id', { count: 'exact', head: true }).in('line_id', weg).eq('status', 'actief')
          kostenLosgekoppeld = count ?? 0
        } catch { /* kostenlaag kan ontbreken */ }
        const { error: de } = await admin.from('invoice_lines').delete().in('id', weg).eq('invoice_id', id)
        if (de) throw new Error(de.message)
      }
      if (nieuw.length) {
        const { error: le } = await admin.from('invoice_lines').insert(nieuw.map((r) => ({ invoice_id: id, ...r })))
        if (le) throw new Error(le.message)
      }
    }

    const velden = ['invoice_date', 'due_date', 'periode', 'reference', 'note', 'payment_term_days', 'client_id', 'contract_id', 'description', 'currency', 'vat_pct', 'amount_excl', 'amount_incl', 'contract_bedrag_excl', 'verantwoordelijke', 'sent_at', 'factuur_type', 'mededeling', 'klant_referentie', 'extern_factuurnummer', 'prestatie_van', 'prestatie_tot', 'terugkerende_omzet']
    const diff = verschillen(inv as Record<string, unknown>, { ...inv, ...patch } as Record<string, unknown>, velden)
    const rijen: { actie: string; veld: string; oud: string | null; nieuw: string | null }[] = diff.map((d) => ({ actie: d.veld === 'invoice_date' ? 'verplaatst' : 'aangepast', veld: d.veld, oud: d.oud, nieuw: d.nieuw }))
    if (regels) rijen.push({ actie: 'aangepast', veld: 'regels', oud: null, nieuw: `${regels.length} regel(s), ${berekenTotalen(regels).excl.toFixed(2)} excl. btw${kostenLosgekoppeld ? ` · ${kostenLosgekoppeld} kost(en) van verwijderde regels hangen nu aan de hele factuur` : ''}` })
    await historiek(admin, id, rijen, actor.email ?? null)
    if (diff.some((d) => d.veld === 'invoice_date')) {
      const meta = requestMeta(req)
      await logAudit({ action: 'invoice.verplaatst', entityType: 'invoice', entityId: id, summary: `Factuurdatum ${String(inv.invoice_date).slice(0, 10)} → ${patch.invoice_date}`, actorUserId: actor.userId, actorEmail: actor.email ?? null, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent })
    }
    ververs({ client_id: (patch.client_id as string | null) ?? inv.client_id, contract_id: (patch.contract_id as string | null) ?? inv.contract_id })
    // Bewaard is bewaard: lukt het opnieuw lezen niet, dan is het opslaan niet mislukt.
    const d = await laad(admin, id).catch(() => null)
    return NextResponse.json({ ok: true, ...d })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/**
 * POST { action } — statuswissels en betaalstatus.
 *  · 'status' { status, reden? }: te_versturen ↔ verstuurd, geannuleerd, gecrediteerd (reden verplicht bij annuleren/crediteren)
 *  · 'betaling' { betaalstatus?, betaald_bedrag?, betaald_op? }
 */
/**
 * DELETE — de factuur definitief verwijderen.
 *
 * Annuleren is meestal beter (de factuur blijft dan in de historiek staan),
 * maar een factuur die er per vergissing staat moet echt weg kunnen. Regels,
 * wijzigingshistoriek en kostenlijnen gaan mee (cascade); een opdracht, een
 * WAM-termijn of een recurring-maand die naar deze factuur wees, wordt enkel
 * losgekoppeld. Het logboek houdt bij wie wat wanneer wiste.
 * ?gezien= is de status die het venster toonde: intussen gefactureerd = eerst herladen.
 */
async function deleteHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const actor = await magIk('invoices', 'verwijderen')
    if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om facturen te verwijderen.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const inv = rijOfFout(await admin.from('invoices').select('id').eq('id', id).maybeSingle())
    if (!inv || !(await magRijZien(actor.userId, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const meta = requestMeta(req)
    const { losgemaakt } = await verwijderFactuur(admin, id, { userId: actor.userId, email: actor.email ?? null }, meta, req.nextUrl.searchParams.get('gezien'))
    return NextResponse.json({ ok: true, losgemaakt })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: err instanceof VerwijderFout ? err.status : 400 })
  }
}

async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const ik = await requireStaff()
    if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const inv = rijOfFout(await admin.from('invoices').select('*').eq('id', id).maybeSingle())
    if (!inv || !(await magRijZien(ik.id, 'invoices', id))) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
    const van = normaliseerVerzendstatus(inv.status)
    const meta = requestMeta(req)

    if (b.action === 'status') {
      const naar = String(b.status ?? '') as Verzendstatus
      if (!['te_versturen', 'verstuurd', 'geannuleerd', 'gecrediteerd'].includes(naar)) return NextResponse.json({ error: 'Onbekende status.' }, { status: 400 })
      const recht = naar === 'geannuleerd' || naar === 'gecrediteerd' ? 'verwijderen' : 'goedkeuren'
      const actor = await magIk('invoices', recht)
      if (!actor) return NextResponse.json({ error: recht === 'goedkeuren' ? 'Je hebt geen recht om facturen te versturen.' : 'Je hebt geen recht om facturen te annuleren of te crediteren.' }, { status: 403 })
      // Haar regels staan op de factuur waar ze in zit: apart factureren zou ze twee keer rekenen.
      if ((naar === 'te_versturen' || naar === 'verstuurd') && inv.gebundeld_in) return NextResponse.json({ error: 'Deze factuur zit in een andere factuur. Zet ze daar eerst terug apart.' }, { status: 409 })
      const check = magNaar(van, naar, Number(inv.betaald_bedrag) || 0)
      if (!check.ok) return NextResponse.json({ error: check.reden }, { status: 409 })
      const reden = tekst(b.reden, 500)
      if (redenVerplicht(naar) && !reden) return NextResponse.json({ error: 'Geef een reden op; die komt in de historiek.' }, { status: 400 })
      const nu = new Date().toISOString()
      const patch: Record<string, unknown> = { status: naar, updated_at: nu }
      const gekozenVerzend = datum(b.sent_at)
      // Vertrok ze al per mail of via Peppol, dan houdt ze dat nummer en die dag.
      let nummer: string | null = inv.extern_factuurnummer ?? null
      if (naar === 'verstuurd') {
        const vertrek = await nummerVanVertrek(admin, await vertrekSleutels(admin, id), nummer)
        if (vertrek.bots) return NextResponse.json({ error: alMetNummer(vertrek.bots) }, { status: 409 })
        if (vertrek.nummer !== nummer) patch.extern_factuurnummer = nummer = vertrek.nummer
        if (!vertrek.op && van !== 'verstuurd' && !inv.credit_van) {
          const { data: lijnen, error: lf } = await admin.from('invoice_lines').select('btw_pct').eq('invoice_id', id)
          if (lf) throw new Error(lf.message)
          const btwFout = await waaromBtwNiet(admin, inv.client_id, lijnen?.length ? lijnen.map((l) => Number(l.btw_pct ?? inv.vat_pct)) : [btwOfStandaard(inv.vat_pct)])
          if (btwFout) return NextResponse.json({ error: btwFout }, { status: 409 })
        }
        patch.sent_at = gekozenVerzend ? `${gekozenVerzend}T12:00:00Z` : (inv.sent_at ?? vertrek.op ?? nu)
      }
      if (naar === 'te_versturen') {
        const weg = (await alVertrokken(admin, [id], true)).get(id)
        if (weg) return NextResponse.json({ error: `${NIET_TERUG(weg)}${van === 'verstuurd' ? '' : ' Annuleerde je ze per vergissing, zet ze dan op Verstuurd.'}` }, { status: 409 })
      }
      if ((naar === 'te_versturen' || naar === 'verstuurd') && (van === 'geannuleerd' || van === 'gecrediteerd')) { const elders = await auditElders(admin, id); if (elders) return NextResponse.json({ error: elders }, { status: 409 }) }
      if (naar === 'verstuurd') { patch.sent_by_email = actor.email ?? null; if (!inv.due_date) { const d = new Date(String(inv.invoice_date).slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + termijnOfStandaard(inv.payment_term_days)); patch.due_date = d.toISOString().slice(0, 10) } }
      if (naar === 'te_versturen') { patch.sent_at = null; patch.sent_by_email = null; patch.cancelled_at = null; patch.cancelled_by_email = null; patch.status_reden = null }
      if (naar !== 'verstuurd' && van === 'verstuurd' && naar !== 'gecrediteerd') { patch.sent_at = null; patch.sent_by_email = null }
      if (naar === 'verstuurd') { patch.cancelled_at = null; patch.cancelled_by_email = null; patch.status_reden = null }
      if (naar === 'geannuleerd') { patch.cancelled_at = nu; patch.cancelled_by_email = actor.email ?? null; patch.status_reden = reden }
      if (naar === 'gecrediteerd') { patch.credited_at = nu; patch.status_reden = reden }
      const { error } = await admin.from('invoices').update(patch).eq('id', id)
      if (isNummerBezet(error)) return NextResponse.json({ error: `Factuurnummer ${nummer} staat intussen op een andere factuur.`, code: 'nummer_bezet' }, { status: 409 })
      if (error) throw new Error(error.message)
      await historiek(admin, id, [{ actie: naar === 'verstuurd' ? 'verstuurd' : naar === 'geannuleerd' ? 'geannuleerd' : naar === 'gecrediteerd' ? 'gecrediteerd' : 'aangepast', veld: 'status', oud: van, nieuw: naar, reden }], actor.email ?? null)
      await logAudit({ action: `invoice.${naar}`, entityType: 'invoice', entityId: id, summary: `Factuur ${van} → ${naar}${reden ? ` — ${reden}` : ''}`, actorUserId: actor.userId, actorEmail: actor.email ?? null, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent, metadata: { reden } })
      ververs(inv)
      return NextResponse.json({ ok: true, ...(await laad(admin, id).catch(() => null)) })
    }

    if (b.action === 'betaling') {
      const actor = await magIk('invoices', 'aanpassen')
      if (!actor) return NextResponse.json({ error: 'Je hebt geen recht om de betaalstatus aan te passen.' }, { status: 403 })
      if (van !== 'verstuurd') return NextResponse.json({ error: 'Een betaling registreer je enkel op een verstuurde factuur.' }, { status: 409 })
      const incl = Number(inv.amount_incl) || 0
      const gekozen = b.betaalstatus ? (String(b.betaalstatus) as Betaalstatus) : null
      let bedrag = num(b.betaald_bedrag)
      if (gekozen === 'betaald') bedrag = incl
      if (gekozen === 'niet_betaald') bedrag = 0
      if (bedrag === null) bedrag = Number(inv.betaald_bedrag) || 0
      if (bedrag < 0 || bedrag > incl + 0.005) return NextResponse.json({ error: 'Het betaalde bedrag ligt buiten het factuurbedrag.' }, { status: 400 })
      const betaaldOp = datum(b.betaald_op)
      const patch: Record<string, unknown> = { betaald_bedrag: Math.round(bedrag * 100) / 100, updated_at: new Date().toISOString() }
      patch.betaald_op = bedrag > 0 ? (betaaldOp ?? inv.betaald_op ?? vandaagBrussel()) : null
      const afgeleid = afgeleideBetaalstatus({ verzendstatus: 'verstuurd', betaaldBedrag: bedrag, totaalIncl: incl, vervaldatum: inv.due_date ? String(inv.due_date).slice(0, 10) : null, vandaag: vandaagBrussel() })
      patch.betaalstatus = afgeleid ?? 'niet_betaald'
      const { error } = await admin.from('invoices').update(patch).eq('id', id)
      if (error) throw new Error(error.message)
      await historiek(admin, id, [{ actie: 'betaalstatus', veld: 'betaald_bedrag', oud: String(Number(inv.betaald_bedrag) || 0), nieuw: String(patch.betaald_bedrag), reden: tekst(b.reden, 300) }], actor.email ?? null)
      await logAudit({ action: 'invoice.betaalstatus', entityType: 'invoice', entityId: id, summary: `Betaalstatus → ${patch.betaalstatus} (€ ${Number(patch.betaald_bedrag).toFixed(2)} van € ${incl.toFixed(2)})`, actorUserId: actor.userId, actorEmail: actor.email ?? null, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent })
      ververs(inv)
      return NextResponse.json({ ok: true, ...(await laad(admin, id).catch(() => null)) })
    }

    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Na elke wijziging volgen de taken "Factuur sturen" in de agenda (op de achtergrond).
export const PATCH = metFactuurTaken(patchHandler)
export const DELETE = metFactuurTaken(deleteHandler)
export const POST = metFactuurTaken(postHandler)
