import { metFactuurTaken } from '@/lib/facturatie/factuur-taken-server'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { looksInternal, safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { laadMomenten } from '@/lib/facturatie/planner'
import { vandaagBrussel, isDatum, ontleedSleutel, plusDagen, ymVan } from '@/lib/facturatie/planner-model'
import { zetMaandStatus, ANNULERING_OPMERKING, verwijderMaand, stopVanaf } from '@/lib/facturatie/recurring'
import { verwijderFactuur, VerwijderFout } from '@/lib/facturen/verwijder'
import { magIk } from '@/lib/instellingen/laden'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'
import { billingDateFor, inclFromExcl, normalizeInvoiceStatus, termijnOfStandaard } from '@/lib/invoices'
import { OnderhoudFout, onderhoudVanItem, schuifOnderhoud } from '@/lib/facturatie/onderhoud-server'
import { kostenPerFactuur, rijSleutel } from '@/lib/facturen/kosten-data'
import { leesGetal } from '@/lib/getal'
import { leesActorNamen } from '@/lib/actor-namen'
import { nummerAlGebruikt, nummerVanVertrek, uitgegevenNummer, vertrekSleutels } from '@/lib/facturatie/factuurnummer-server'
import { klantBtwVerlegd, waaromBtwNiet } from '@/lib/facturen/btw-klant-server'
import { NIET_TERUG, alMetNummer, alVertrokken, reeksMaandVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { auditElders } from '@/lib/ngs/facturatie-server'
import { lijstOfFout, rijOfFout } from '@/lib/leesfout'
import { isNummerBezet } from '@/lib/facturatie/factuurnummer'
import { heeftEigenBedrag } from '@/lib/facturatie/reeks'
import { magItemZien } from '@/lib/facturatie/afscherming-server'
import { klantenVoor, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import type { Actie } from '@/lib/instellingen/model'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_DAGEN = 1200

/**
 * GET ?van=YYYY-MM-DD&tot=YYYY-MM-DD — alle facturatiemomenten in die periode,
 * uit één centrale bron (lib/facturatie/planner.ts). Enkel de gevraagde
 * periode wordt geladen.
 */
export async function GET(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const sp = req.nextUrl.searchParams
    const van = sp.get('van') ?? '', tot = sp.get('tot') ?? ''
    if (!isDatum(van) || !isDatum(tot) || van > tot) return NextResponse.json({ error: 'Geef een geldige periode (van/tot).' }, { status: 400 })
    if ((Date.parse(tot) - Date.parse(van)) / 86_400_000 > MAX_DAGEN) return NextResponse.json({ error: `De periode mag maximaal ${MAX_DAGEN} dagen beslaan.` }, { status: 400 })
    const vandaag = vandaagBrussel()
    const admin = createAdminSupabaseClient()
    const [{ makers, ...r }, vast] = await Promise.all([laadMomenten(admin, van, tot, vandaag), vastVoor(actor.id)])
    if (vast) {
      // Wie aan één bedrijf vastzit, ziet enkel de facturen en klanten van dat bedrijf.
      const mijn = await klantenVoor(actor.id, vast)
      r.momenten = r.momenten.filter((m) => rijVanVast(vast, actor.id, { bedrijf: m.bedrijf, created_by: makers.get(m.bronId) }))
      r.klanten = r.klanten.filter((k) => mijn.has(k.id))
    }
    // Kosten en "wie maakte ze aan" hangen enkel van de momenten af: tegelijk.
    await Promise.all([
      // Per factuur de interne kosten erbij (Facturen → Kosten en winst), zodat de
      // lijst omzet, kosten en winst per factuur toont. Niet te lezen is een fout: zonder kosten
      // stond er € 0 en was de winst gelijk aan de omzet.
      (async () => {
        const inv = r.momenten.filter((m) => m.bron === 'invoice').map((m) => m.bronId)
        const rec = r.momenten.filter((m) => m.bron === 'recurring').map((m) => ({ recurring_id: m.bronId, maand: m.maand }))
        const per = await kostenPerFactuur(admin, inv, rec)
        for (const m of r.momenten) {
          const f = per.get(m.bron === 'invoice' ? rijSleutel({ invoice_id: m.bronId }) : m.bron === 'recurring' ? rijSleutel({ recurring_id: m.bronId, maand: m.maand }) : '')
          if (!f) continue
          m.kosten = f.berekend.directeKosten
          m.kostenAantal = f.berekend.aantalKosten + f.berekend.kostenOnbekend
          m.kostenOnbekend = f.berekend.kostenOnbekend
        }
      })(),
      // Wie maakte de factuur aan? Best-effort.
      (async () => {
        try {
          const namen = await leesActorNamen(admin, [...new Set(r.momenten.map((m) => makers.get(m.bronId) ?? null))])
          for (const m of r.momenten) { const u = makers.get(m.bronId); if (u) m.door = namen[u]?.kort ?? null }
        } catch { /* lijst werkt ook zonder namen */ }
      })(),
    ])
    return NextResponse.json({ ...r, vandaag, van, tot })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** Het recht per actie; de middleware vraagt voor elke POST enkel "toevoegen". */
const RECHT: Record<string, Actie> = {
  verstuurd: 'goedkeuren', heropen: 'goedkeuren', annuleer: 'verwijderen', verwijder: 'verwijderen',
  verplaats: 'aanpassen', bedrag: 'aanpassen', extern_nummer: 'aanpassen', betaald: 'aanpassen', onbetaald: 'aanpassen',
}
const NIET_TE_ANNULEREN = 'Een verstuurde of betaalde factuur kan niet geannuleerd worden. Crediteer ze via de factuur zelf.'
const alWeg = (nr: string) => `Deze factuur vertrok al als ${nr}. Markeer ze eerst als gefactureerd.`
const INTUSSEN = 'Deze factuur is intussen aangepast. Open ze opnieuw.'

/**
 * POST { actie, id, datum? } — annuleer | verplaats | verstuurd | betaald |
 * onbetaald (betaling terugdraaien) | heropen (terug naar te factureren).
 * "Verstuurd" en "betaald" registreren enkel de status en de datum: er
 * vertrekt nooit een factuurmail.
 * Werkt op de bron achter het moment; een mislukte nevenstap blokkeert
 * de actie niet maar wordt wél teruggemeld en gelogd.
 */
async function postHandler(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => null)) as { actie?: string; id?: string; datum?: string; reden?: string; bedrag_excl?: unknown; btw_pct?: unknown; opmerking?: unknown; extern_nummer?: unknown; bereik?: unknown; gezien?: unknown } | null
    const sleutel = b?.id ? ontleedSleutel(b.id) : null
    if (!b || !sleutel) return NextResponse.json({ error: 'Onbekend planneritem.' }, { status: 400 })
    const recht = RECHT[String(b.actie ?? '')]
    if (!recht) return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    if (!(await magIk('invoices', recht))) return NextResponse.json({ error: recht === 'verwijderen' ? 'Je hebt geen recht om facturatie-items te verwijderen of te annuleren.' : recht === 'goedkeuren' ? 'Je hebt geen recht om facturen als gefactureerd te markeren.' : 'Je hebt geen recht om facturen aan te passen.' }, { status: 403 })
    if (!(await magItemZien(actor.id, b.id!))) return NextResponse.json({ error: 'Factuur niet gevonden.' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)
    const waarschuwingen: string[] = []
    const audit = (summary: string, extra: Record<string, unknown> = {}) => logAudit({
      action: `facturatieplanner.${b.actie}`, entityType: sleutel.bron, entityId: sleutel.bronId, summary,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', metadata: { moment: b.id, ...extra, waarschuwingen }, ip: meta.ip, userAgent: meta.userAgent,
    })
    const klaar = () => { try { revalidatePath('/admin/invoices'); revalidatePath('/admin/invoices/planner') } catch { /* */ } }
    // Extern factuurnummer (optioneel): Bram registreert het bij het afwerken of later.
    const externNr = b.extern_nummer === undefined ? undefined : (String(b.extern_nummer ?? '').trim().slice(0, 60) || null)
    // Een factuurnummer staat maar op één factuur.
    const bezetFout = (waar: string) => NextResponse.json({ error: `Factuurnummer ${externNr} staat al op ${waar}. Kies het volgende nummer.`, code: 'nummer_bezet' }, { status: 409 })
    const dubbel = async (zelf: { invoice_id?: string; recurring_id?: string; maand?: string; bewaard?: string | null }) => {
      if (!externNr || (b.actie !== 'extern_nummer' && b.actie !== 'verstuurd')) return null
      const waar = await nummerAlGebruikt(admin, externNr, zelf)
      return waar ? bezetFout(waar) : null
    }
    // ── Verwijderen (interne planner; nooit iets in de externe boekhouding) ──
    //   bereik 'dit'      → enkel dit item (bij een reeks: enkel deze maand)
    //   bereik 'toekomst' → dit item + toekomstige herhalingen; eerdere blijven
    //   gezien            → de status op het scherm; intussen gefactureerd = eerst herladen
    if (b.actie === 'verwijder') {
      const toekomst = b.bereik === 'toekomst'
      const wieAct = { id: actor.id, email: actor.email ?? null }
      let reeks: { recurring_id: string; maand: string } | null = null
      if (sleutel.bron === 'invoice') {
        // Stopt de reeks mee, dan eerst nakijken of er geen latere maand al vertrok (stopVanaf weigert dat): anders is deze factuur al weg.
        const m = toekomst ? rijOfFout(await admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', sleutel.bronId).maybeSingle()) : null
        const vertrokken = m ? await reeksMaandVertrokken(admin, m.recurring_id, (x) => x > m.month) : null
        if (vertrokken) return NextResponse.json({ error: vertrokken }, { status: 409 })
        const r = await verwijderFactuur(admin, sleutel.bronId, { userId: actor.id, email: actor.email ?? null }, meta, b.gezien)
        if (r.maand) reeks = { recurring_id: r.maand.recurring_id, maand: r.maand.month }
      } else if (sleutel.bron === 'recurring' && sleutel.maand) {
        reeks = { recurring_id: sleutel.bronId, maand: sleutel.maand }
        if (!toekomst) await verwijderMaand(admin, sleutel.bronId, sleutel.maand, wieAct, b.gezien)
      } else {
        return NextResponse.json({ error: 'Dit item beheer je in Vesting.' }, { status: 400 })
      }
      let verwijderdeItems = 0
      if (toekomst && reeks) {
        try { await stopVanaf(admin, reeks.recurring_id, reeks.maand, wieAct, b.gezien) } catch (e) {
          if (sleutel.bron !== 'invoice') throw e
          // De factuur zelf is al weg: dit item opnieuw verwijderen kan niet meer.
          throw new Error('De factuur is verwijderd, maar de reeks loopt nog. Verwijder ook de volgende maand, met de toekomstige herhalingen.', { cause: e })
        }
        // Latere maanden met een eigen, nog niet gefactureerd item: die items gaan mee.
        const { data: later, error: laterFout } = await admin.from('recurring_invoice_months').select('invoice_id, month').eq('recurring_id', reeks.recurring_id).gt('month', reeks.maand).not('invoice_id', 'is', null)
        if (laterFout) waarschuwingen.push('Nakijken of er latere facturen van deze reeks zijn, lukte niet. Staat er nog een in Te factureren, verwijder ze dan apart.')
        for (const l of (later ?? []) as { invoice_id: string; month: string }[]) {
          const { data: inv, error: invFout } = await admin.from('invoices').select('status').eq('id', l.invoice_id).maybeSingle()
          if (invFout) { waarschuwingen.push(`De factuur van ${l.month} blijft staan: nakijken of ze al gefactureerd is, lukte niet. Verwijder ze apart.`); continue }
          if (!inv || ['verstuurd', 'gefactureerd', 'betaald'].includes(String(inv.status))) continue
          // Een factuur waar andere in samengevoegd zijn, blijft staan tot ze terug apart staan.
          const { count: samen, error: samenFout } = await admin.from('invoices').select('id', { count: 'exact', head: true }).eq('gebundeld_in', l.invoice_id)
          if (samenFout) { waarschuwingen.push(`De factuur van ${l.month} blijft staan: nakijken of er andere facturen in zitten, lukte niet. Probeer opnieuw.`); continue }
          if (samen) { waarschuwingen.push(`De factuur van ${l.month} blijft staan: er zitten andere facturen in. Zet ze eerst terug apart.`); continue }
          try { await verwijderFactuur(admin, l.invoice_id, { userId: actor.id, email: actor.email ?? null }, meta); verwijderdeItems++ }
          catch (e) {
            console.error('[planner:verwijder]', e)
            waarschuwingen.push(`De factuur van ${l.month} blijft staan${e instanceof Error && !looksInternal(e.message) ? `. ${e.message}` : ': verwijderen lukte niet. Verwijder ze apart.'}`)
          }
        }
      }
      klaar(); return NextResponse.json({ ok: true, waarschuwingen, verwijderdeItems })
    }

    // Een onderhoudsfactuur naar een andere maand: de volgende schuiven mee, zodat er nooit twee in dezelfde maand staan.
    const naarAndereMaand = async (huidig: string, open: boolean, item: { invoice_id?: string; recurring_id?: string; maand?: string }) => {
      if (!open || !isDatum(b.datum ?? '') || ymVan(b.datum!) === ymVan(huidig)) return null
      const o = await onderhoudVanItem(admin as never, item)
      if (!o || o.maand === ymVan(b.datum!)) return null
      try {
        const { melding } = await schuifOnderhoud(admin as never, o.reeksId, { vanaf: o.maand, naar: ymVan(b.datum!), datum: b.datum }, { userId: actor.id, email: actor.email ?? null })
        klaar()
        return NextResponse.json({ ok: true, waarschuwingen, melding, herladen: true, id: item.invoice_id ? b.id : `rec:${o.reeksId}:${ymVan(b.datum!)}` })
      } catch (e) {
        if (e instanceof OnderhoudFout) return NextResponse.json({ error: e.message }, { status: 409 })
        throw e
      }
    }

    // ── Eenmalige factuur ──
    if (sleutel.bron === 'invoice') {
      const { data: inv, error: invLeesfout } = await admin.from('invoices').select('*').eq('id', sleutel.bronId).maybeSingle()
      nietTeLezen(invLeesfout)
      if (!inv) return NextResponse.json({ error: 'Factuur niet gevonden.' }, { status: 404 })
      const definitief = ['verstuurd', 'gefactureerd', 'betaald'].includes(String(inv.status))
      // Haar regels staan op de factuur waar ze in zit: apart factureren zou ze twee keer rekenen.
      if ((b.actie === 'heropen' || b.actie === 'verstuurd') && inv.gebundeld_in) return NextResponse.json({ error: 'Deze factuur zit in een andere factuur. Zet ze daar eerst terug apart.' }, { status: 409 })
      if (b.actie === 'annuleer') {
        if (definitief) return NextResponse.json({ error: NIET_TE_ANNULEREN }, { status: 400 })
        const vertrokken = (await alVertrokken(admin, [inv.id])).get(inv.id)
        if (vertrokken) return NextResponse.json({ error: alWeg(vertrokken) }, { status: 409 })
        const patch: Record<string, unknown> = { status: 'geannuleerd', cancelled_at: new Date().toISOString(), cancelled_by_email: actor.email ?? null }
        // Voorwaardelijk: factureerde een collega ze net, dan blijft ze staan.
        const zet = (p: Record<string, unknown>) => admin.from('invoices').update(p).eq('id', inv.id).not('status', 'in', '(verstuurd,gefactureerd,betaald)').select('id')
        let { data: gezet, error } = await zet(patch)
        if (error && /cancelled_/.test(error.message)) ({ data: gezet, error } = await zet({ status: 'geannuleerd' }))
        if (error) throw new Error(error.message)
        if (!gezet?.length) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'geannuleerd', veld: 'status', oud: String(inv.status), nieuw: 'geannuleerd', reden: String(b.reden ?? 'Geannuleerd in de facturatieplanner'), actor_email: actor.email ?? null }) } catch { /* */ }
        await audit(`Factuur geannuleerd (${inv.invoice_date}, € ${Number(inv.amount_excl).toFixed(2)})`)
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'verplaats') {
        if (!isDatum(b.datum ?? '')) return NextResponse.json({ error: 'Geef een geldige datum.' }, { status: 400 })
        const samen = await naarAndereMaand(String(inv.invoice_date), !definitief && !inv.gebundeld_in && normalizeInvoiceStatus(inv.status) === 'te_versturen', { invoice_id: inv.id })
        if (samen) return samen
        // Ook een verstuurde of betaalde factuur mag van datum veranderen (een
        // verkeerde datum moet je kunnen rechtzetten); contract en Facturen volgen mee.
        // De vervaldatum schuift mee: geplande datum + betaaltermijn (standaard 30 dagen).
        const dagen = termijnOfStandaard(inv.payment_term_days)
        const { error } = await admin.from('invoices').update({ invoice_date: b.datum, invoice_month: ymVan(b.datum!), due_date: plusDagen(b.datum!, dagen), payment_term_days: dagen, updated_at: new Date().toISOString() }).eq('id', inv.id)
        if (error) throw new Error(error.message)
        // Historiek en logboek hangen niet van elkaar af: tegelijk (sneller antwoord).
        await Promise.all([
          (async () => { try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'verplaatst', veld: 'invoice_date', oud: String(inv.invoice_date).slice(0, 10), nieuw: b.datum, reden: 'Verplaatst in de facturatieplanner', actor_email: actor.email ?? null }) } catch { /* */ } })(),
          audit(`Factuurdatum verplaatst ${inv.invoice_date} → ${b.datum}`, { van: inv.invoice_date, naar: b.datum }),
        ])
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'heropen') {
        // De klant heeft ze: terug op Te factureren zou ze uit de btw halen.
        const weg = (await alVertrokken(admin, [inv.id as string], true)).get(inv.id as string)
        if (weg && definitief) return NextResponse.json({ error: NIET_TERUG(weg) }, { status: 409 })
        if (weg) {
          // Per vergissing geannuleerd: ze komt terug zoals ze bij de klant is, met haar nummer en haar dag.
          const vertrek = await nummerVanVertrek(admin, await vertrekSleutels(admin, inv.id), weg)
          const { error } = await admin.from('invoices').update({ status: 'verstuurd', extern_factuurnummer: weg, sent_at: vertrek.op, sent_by_email: actor.email ?? null, cancelled_at: null, cancelled_by_email: null, status_reden: null, updated_at: new Date().toISOString() }).eq('id', inv.id)
          if (error) throw new Error(error.message)
          try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'aangepast', veld: 'status', oud: String(inv.status), nieuw: 'verstuurd', reden: 'Annulering ongedaan gemaakt: de klant heeft deze factuur al', actor_email: actor.email ?? null }) } catch { /* */ }
          await audit('Annulering ongedaan gemaakt: factuur terug op gefactureerd', { extern_nummer: weg })
          klaar(); return NextResponse.json({ ok: true, waarschuwingen, melding: `De klant heeft deze factuur al (${weg}), dus ze staat terug op gefactureerd.` })
        }
        const elders = definitief ? null : await auditElders(admin, inv.id)
        if (elders) return NextResponse.json({ error: elders }, { status: 409 })
        const { error } = await admin.from('invoices').update({ status: 'te_versturen', sent_at: null, sent_by_email: null, cancelled_at: null, cancelled_by_email: null, status_reden: null, updated_at: new Date().toISOString() }).eq('id', inv.id)
        if (isNummerBezet(error)) return NextResponse.json({ error: `Factuurnummer ${inv.extern_factuurnummer} staat intussen op een andere factuur.`, code: 'nummer_bezet' }, { status: 409 })
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'aangepast', veld: 'status', oud: String(inv.status), nieuw: 'te_versturen', reden: 'Teruggezet in de facturatieplanner', actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Factuur teruggezet naar te factureren')
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      { const bezet = await dubbel({ invoice_id: inv.id as string, bewaard: inv.extern_factuurnummer }); if (bezet && !(b.actie === 'verstuurd' && definitief)) return bezet }
      if (b.actie === 'extern_nummer') {
        const vast = (await nummerVanVertrek(admin, await vertrekSleutels(admin, inv.id), externNr ?? null)).bots ?? (externNr ? null : await uitgegevenNummer(admin, await vertrekSleutels(admin, inv.id)))
        if (vast) return NextResponse.json({ error: alMetNummer(vast) }, { status: 409 })
        const { error } = await admin.from('invoices').update({ extern_factuurnummer: externNr ?? null, updated_at: new Date().toISOString() }).eq('id', inv.id)
        if (isNummerBezet(error)) return bezetFout('een andere factuur')
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'aangepast', veld: 'extern_factuurnummer', oud: inv.extern_factuurnummer ?? null, nieuw: externNr ?? null, actor_email: actor.email ?? null }) } catch { /* */ }
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'verstuurd') {
        // Dubbele klik of twee mensen tegelijk: niets doen, niets dubbel loggen.
        if (definitief) return NextResponse.json({ ok: true, waarschuwingen, melding: 'Dit item staat al op gefactureerd.' })
        if (String(inv.status) === 'geannuleerd' || String(inv.status) === 'gecrediteerd') return NextResponse.json({ error: 'Een geannuleerd item zet je eerst terug naar te factureren.' }, { status: 400 })
        // Vertrok ze al eerder (gemaild of via Peppol), dan houdt ze dat nummer en die dag.
        const vertrek = await nummerVanVertrek(admin, await vertrekSleutels(admin, inv.id), externNr === undefined ? inv.extern_factuurnummer : externNr)
        if (vertrek.bots) return NextResponse.json({ error: alMetNummer(vertrek.bots) }, { status: 409 })
        // Vertrok ze nog niet via de app, dan moet de btw juist zijn voor deze klant. Een creditnota volgt de btw van haar factuur.
        if (!vertrek.op && !inv.credit_van) {
          const lijnen = await lijstOfFout<{ btw_pct: number | null }>(admin.from('invoice_lines').select('btw_pct').eq('invoice_id', inv.id))
          const btwFout = await waaromBtwNiet(admin, inv.client_id, lijnen.length ? lijnen.map((l) => Number(l.btw_pct ?? inv.vat_pct)) : [Number(inv.vat_pct)])
          if (btwFout) return NextResponse.json({ error: btwFout }, { status: 409 })
        }
        const patch: Record<string, unknown> = { status: 'verstuurd', sent_at: vertrek.op ?? new Date().toISOString(), sent_by_email: actor.email ?? null, updated_at: new Date().toISOString() }
        if (vertrek.op || externNr !== undefined) patch.extern_factuurnummer = vertrek.nummer
        // Voorwaardelijk: enkel als het nog niet gefactureerd is (geen dubbele statusactie), en niet als een collega ze net annuleerde of samenvoegde.
        const { data: gezet, error } = await admin.from('invoices').update(patch).eq('id', inv.id).is('gebundeld_in', null).not('status', 'in', '(verstuurd,gefactureerd,betaald,geannuleerd,gecrediteerd)').select('id')
        if (isNummerBezet(error)) return bezetFout('een andere factuur')
        if (error) throw new Error(error.message)
        if (!gezet?.length) {
          const nu = rijOfFout(await admin.from('invoices').select('status').eq('id', inv.id).maybeSingle())
          return normalizeInvoiceStatus(nu?.status) === 'verstuurd' ? NextResponse.json({ ok: true, waarschuwingen, melding: 'Dit item staat al op gefactureerd.' }) : NextResponse.json({ error: INTUSSEN }, { status: 409 })
        }
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'verstuurd', veld: 'status', oud: String(inv.status), nieuw: 'verstuurd', reden: `Gemarkeerd als gefactureerd${vertrek.nummer ? ` (extern nr. ${vertrek.nummer})` : ''}`, actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Item gemarkeerd als gefactureerd', { extern_nummer: vertrek.nummer })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'betaald') {
        if (!definitief) return NextResponse.json({ error: 'Markeer de factuur eerst als verstuurd.' }, { status: 400 })
        const incl = Number(inv.amount_incl) || 0
        const vandaag = vandaagBrussel()
        const { error } = await admin.from('invoices').update({ betaalstatus: 'betaald', betaald_bedrag: Math.round(incl * 100) / 100, betaald_op: vandaag, updated_at: new Date().toISOString() }).eq('id', inv.id)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'betaalstatus', veld: 'betaald_bedrag', oud: String(Number(inv.betaald_bedrag) || 0), nieuw: String(incl), reden: `Gemarkeerd als betaald op ${vandaag} in de facturenlijst`, actor_email: actor.email ?? null }) } catch { /* */ }
        await audit(`Factuur gemarkeerd als betaald (€ ${incl.toFixed(2)} incl.)`, { betaald_op: vandaag })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'onbetaald') {
        const { error } = await admin.from('invoices').update({ betaalstatus: 'niet_betaald', betaald_bedrag: 0, betaald_op: null, updated_at: new Date().toISOString() }).eq('id', inv.id)
        if (error) throw new Error(error.message)
        try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv.id, actie: 'betaalstatus', veld: 'betaald_bedrag', oud: String(Number(inv.betaald_bedrag) || 0), nieuw: '0', reden: 'Betaling teruggedraaid in de facturenlijst', actor_email: actor.email ?? null }) } catch { /* */ }
        await audit('Betaling teruggedraaid (terug naar verstuurd – openstaand)')
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
    }

    // ── Maand van een terugkerende facturatie ──
    if (sleutel.bron === 'recurring' && sleutel.maand) {
      // Reeks en maand tegelijk lezen (de maand hangt enkel af van het id uit de sleutel).
      const [{ data: rec, error: recFout }, { data: rij, error: maandFout }] = await Promise.all([
        admin.from('recurring_invoices').select('*').eq('id', sleutel.bronId).maybeSingle(),
        admin.from('recurring_invoice_months').select('*').eq('recurring_id', sleutel.bronId).eq('month', sleutel.maand).maybeSingle(),
      ])
      nietTeLezen(recFout)
      if (!rec) return NextResponse.json({ error: 'Terugkerende facturatie niet gevonden.' }, { status: 404 })
      // Zonder de maand zou een gefactureerde maand hier als te factureren tellen.
      if (maandFout) throw new Error(maandFout.message)
      const gefactureerd = normalizeInvoiceStatus(rij?.status) === 'verstuurd'
      const definitief = gefactureerd || !!rij?.invoice_id
      const huidigeDatum: string = rij?.billing_date ?? billingDateFor(sleutel.maand, rec.invoice_day)
      // Enkel deze velden: een maand die al een rij heeft, houdt de status die ze nu heeft (een collega kan ze net gefactureerd
      // hebben). Met `enkelOpen` gaat het niet door op een maand die intussen gefactureerd is. false = ze is intussen veranderd.
      const zetMaandVelden = async (velden: Record<string, unknown>, enkelOpen = false) => {
        for (let poging = 0; poging < 2; poging++) {
          let q = admin.from('recurring_invoice_months').update(velden).eq('recurring_id', rec.id).eq('month', sleutel.maand!)
          if (enkelOpen) q = q.is('invoice_id', null).not('status', 'in', '(verstuurd,gefactureerd,betaald)')
          const { data: gezet, error } = await q.select('id')
          if (error) return { ok: false, error }
          if (gezet?.length) return { ok: true, error: null }
          const { error: nieuw } = await admin.from('recurring_invoice_months').insert({ recurring_id: rec.id, month: sleutel.maand, status: 'te_versturen', billing_date: huidigeDatum, ...velden })
          if (!nieuw) return { ok: true, error: null }
          // Bestaat de rij al (net gemaakt, of niet meer open), dan nog één keer bijwerken.
          if (nieuw.code !== '23505' || isNummerBezet(nieuw)) return { ok: false, error: nieuw }
        }
        return { ok: false, error: null }
      }
      if (b.actie === 'bedrag') {
        // Eigen bedrag voor één maand (bv. extra werk of korting); null = terug naar het reeksbedrag.
        if (definitief) return NextResponse.json({ error: 'Deze maand is al verstuurd of gefactureerd; pas het bedrag aan via de factuur zelf.' }, { status: 400 })
        const vertrokken = await uitgegevenNummer(admin, [`rec:${rec.id}:${sleutel.maand}`])
        if (vertrokken) return NextResponse.json({ error: alWeg(vertrokken) }, { status: 409 })
        const terug = b.bedrag_excl === null || b.bedrag_excl === ''
        const excl = terug ? null : leesGetal(b.bedrag_excl)
        let vat = terug ? null : (b.btw_pct === undefined || b.btw_pct === '' ? Number(rec.vat_pct ?? 21) : leesGetal(b.btw_pct))
        // Onderneming in het buitenland: geen Belgische btw, ook niet voor een eigen bedrag.
        if (!terug && await klantBtwVerlegd(admin, rec.client_id)) vat = 0
        if (!terug && (excl === null || excl < 0)) return NextResponse.json({ error: 'Geef een geldig bedrag (bv. 1250,50).' }, { status: 400 })
        if (!terug && (vat === null || vat < 0 || vat > 100)) return NextResponse.json({ error: 'Btw moet tussen 0 en 100 % liggen.' }, { status: 400 })
        const r: Record<string, unknown> = {
          billing_date: huidigeDatum, amount_excl: excl, vat_pct: vat, amount_incl: excl === null || vat === null ? null : inclFromExcl(excl, vat),
        }
        if (b.opmerking !== undefined) r.note = String(b.opmerking ?? '').trim().slice(0, 1000) || null
        const { ok, error } = await zetMaandVelden(r, true)
        if (error) throw new Error(error.message)
        if (!ok) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        await audit(terug ? `Bedrag maand ${sleutel.maand} terug naar reeksbedrag` : `Bedrag maand ${sleutel.maand} aangepast naar € ${excl}`, { oud: rij?.amount_excl ?? rec.amount_excl, nieuw: excl })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'annuleer') {
        if (definitief) return NextResponse.json({ error: NIET_TE_ANNULEREN }, { status: 400 })
        const vertrokken = await uitgegevenNummer(admin, [`rec:${rec.id}:${sleutel.maand}`])
        if (vertrokken) return NextResponse.json({ error: alWeg(vertrokken) }, { status: 409 })
        const { ok, error } = await zetMaandVelden({ status: 'geannuleerd', cancelled_at: new Date().toISOString(), cancelled_by_email: actor.email ?? null, billing_date: huidigeDatum }, true)
        if (error) throw new Error(error.message)
        if (!ok) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        await audit(`Maand ${sleutel.maand} van terugkerende facturatie geannuleerd`)
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'verplaats') {
        if (!isDatum(b.datum ?? '')) return NextResponse.json({ error: 'Geef een geldige datum.' }, { status: 400 })
        const samen = await naarAndereMaand(huidigeDatum, !definitief && !rij?.verwijderd_op && normalizeInvoiceStatus(rij?.status) === 'te_versturen', { recurring_id: rec.id, maand: sleutel.maand })
        if (samen) return samen
        // Ook een verstuurde maand mag van datum veranderen; een gekoppelde factuur volgt mee.
        const { ok, error } = await zetMaandVelden({ billing_date: b.datum })
        if (error) throw new Error(error.message)
        if (!ok) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        // Hangt er al een echte factuur aan deze maand, dan krijgt die dezelfde datum (tegelijk met het logboek).
        await Promise.all([
          (async () => {
            if (!rij?.invoice_id) return
            // De vervaldatum schuift mee: factuurdatum + de betaaltermijn van die factuur.
            const { data: f, error: leesFout } = await admin.from('invoices').select('payment_term_days').eq('id', rij.invoice_id).maybeSingle()
            stopBijLeesfout({ error: leesFout })
            if (!f) return
            const { error: fe } = await admin.from('invoices').update({ invoice_date: b.datum, invoice_month: ymVan(b.datum!), due_date: plusDagen(b.datum!, termijnOfStandaard(f.payment_term_days)) }).eq('id', rij.invoice_id)
            if (fe) throw new Error(fe.message)
          })(),
          audit(`Factuurdatum maand ${sleutel.maand} verplaatst ${huidigeDatum} → ${b.datum}`, { van: huidigeDatum, naar: b.datum }),
        ])
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'heropen') {
        const weg = gefactureerd ? await uitgegevenNummer(admin, [`rec:${rec.id}:${sleutel.maand}`]) : null
        if (weg) return NextResponse.json({ error: NIET_TERUG(weg) }, { status: 409 })
        // Bij het factureren werden bedrag en datum van dat moment bewaard. Is dat gewoon het bedrag en de dag van de
        // reeks, dan volgt de maand die weer; een eigen bedrag of een verzette datum blijft staan.
        const bewaard = {
          factuur_inhoud: null,
          ...(heeftEigenBedrag(rij, rec) ? {} : { amount_excl: null, vat_pct: null, amount_incl: null }),
          ...(rij?.billing_date && String(rij.billing_date).slice(0, 10) === billingDateFor(sleutel.maand, rec.invoice_day) ? { billing_date: null } : {}),
        }
        await zetMaandStatus(admin, rec.id, sleutel.maand, 'te_versturen', { id: actor.id, email: actor.email ?? null }, { ...bewaard, sent_at: null, sent_by_email: null })
        await audit(`Maand ${sleutel.maand} teruggezet naar te factureren`)
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'verstuurd' || b.actie === 'extern_nummer') {
        // Een maand met een eigen factuur werk je af op die factuur, anders telt ze twee keer.
        if (rij?.invoice_id) return NextResponse.json({ error: 'Deze maand heeft een eigen factuur. Open die factuur.' }, { status: 409 })
        if (b.actie === 'verstuurd' && (rij?.verwijderd_op || rij?.status === 'geannuleerd')) return NextResponse.json({ error: 'Een geannuleerd item zet je eerst terug naar te factureren.' }, { status: 400 })
      }
      { const bezet = await dubbel({ recurring_id: rec.id as string, maand: sleutel.maand, bewaard: rij?.extern_factuurnummer }); if (bezet && !(b.actie === 'verstuurd' && gefactureerd)) return bezet }
      if (b.actie === 'extern_nummer') {
        const vast = (await nummerVanVertrek(admin, [`rec:${rec.id}:${sleutel.maand}`], externNr ?? null)).bots ?? (externNr ? null : await uitgegevenNummer(admin, [`rec:${rec.id}:${sleutel.maand}`]))
        if (vast) return NextResponse.json({ error: alMetNummer(vast) }, { status: 409 })
        const { ok, error } = await zetMaandVelden({ extern_factuurnummer: externNr ?? null })
        if (isNummerBezet(error)) return bezetFout('een andere maand')
        if (error) throw new Error(error.message)
        if (!ok) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'verstuurd') {
        if (gefactureerd) return NextResponse.json({ ok: true, waarschuwingen, melding: 'Deze maand staat al op gefactureerd.' })
        // Vertrok ze al eerder (gemaild of via Peppol), dan houdt ze dat nummer en die dag.
        const vertrek = await nummerVanVertrek(admin, [`rec:${rec.id}:${sleutel.maand}`], externNr === undefined ? rij?.extern_factuurnummer : externNr)
        if (vertrek.bots) return NextResponse.json({ error: alMetNummer(vertrek.bots) }, { status: 409 })
        // Alles in één keer: nummer, dag en het bedrag van nu (een latere prijs van de reeks raakt deze maand dan niet meer).
        // Is het nummer net gebruikt, of maakte een collega er net een eigen factuur van, dan blijft de maand te factureren.
        const excl = Number(rij?.amount_excl ?? rec.amount_excl) || 0, btw = Number(rij?.vat_pct ?? rec.vat_pct) || 0
        const btwFout = vertrek.op ? null : await waaromBtwNiet(admin, rec.client_id, [btw])
        if (btwFout) return NextResponse.json({ error: btwFout }, { status: 409 })
        const gemarkeerd = {
          status: 'verstuurd', amount_excl: excl, vat_pct: btw, amount_incl: inclFromExcl(excl, btw), billing_date: huidigeDatum, cancelled_at: null, cancelled_by_email: null,
          sent_at: vertrek.op ?? new Date().toISOString(), sent_by_email: actor.email ?? null, ...(vertrek.op || externNr !== undefined ? { extern_factuurnummer: vertrek.nummer } : {}),
        }
        const { data: gezet, error } = await admin.from('recurring_invoice_months').update(gemarkeerd).eq('recurring_id', rec.id).eq('month', sleutel.maand)
          .is('invoice_id', null).not('status', 'in', '(verstuurd,gefactureerd,betaald,geannuleerd)').select('id')
        const { error: nieuwFout } = error || gezet?.length ? { error } : await admin.from('recurring_invoice_months').insert({ recurring_id: rec.id, month: sleutel.maand, ...gemarkeerd })
        if (isNummerBezet(nieuwFout)) return bezetFout('een andere maand')
        if (nieuwFout?.code === '23505') return NextResponse.json({ error: INTUSSEN }, { status: 409 })
        if (nieuwFout) throw new Error(nieuwFout.message)
        await audit(`Maand ${sleutel.maand} gemarkeerd als gefactureerd`, { extern_nummer: vertrek.nummer })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'betaald') {
        if (!gefactureerd) return NextResponse.json({ error: 'Markeer deze maand eerst als verstuurd.' }, { status: 400 })
        const vandaag = vandaagBrussel()
        const { error } = await admin.from('recurring_invoice_months').update({ betaald_op: vandaag, betaald_door: actor.email ?? null }).eq('recurring_id', rec.id).eq('month', sleutel.maand)
        if (error) {
          if (/betaald_/.test(error.message)) return NextResponse.json({ error: 'De databank is nog niet bijgewerkt (betaald_op ontbreekt). Draai de migratie.' }, { status: 409 })
          throw new Error(error.message)
        }
        await audit(`Maand ${sleutel.maand} gemarkeerd als betaald`, { betaald_op: vandaag })
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
      if (b.actie === 'onbetaald') {
        const patch: Record<string, unknown> = { betaald_op: null, betaald_door: null }
        // Een oude rij met status 'betaald' wordt weer gewoon 'verstuurd'.
        if (rij?.status === 'betaald') patch.status = 'verstuurd'
        const { error } = await admin.from('recurring_invoice_months').update(patch).eq('recurring_id', rec.id).eq('month', sleutel.maand)
        if (error) throw new Error(error.message)
        await audit(`Betaling van maand ${sleutel.maand} teruggedraaid`)
        klaar(); return NextResponse.json({ ok: true, waarschuwingen })
      }
    }

    if (sleutel.bron === 'wam') return NextResponse.json({ error: 'WAM-termijnen beheer je in Vesting.' }, { status: 400 })
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: err instanceof VerwijderFout ? err.status : 400 })
  }
}

// Na elke wijziging volgen de taken "Factuur sturen" in de agenda (op de achtergrond).
export const POST = metFactuurTaken(postHandler)
