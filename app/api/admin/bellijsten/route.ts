import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { controleerLijstNaam, controleerLead, isBelBedrijf, isDag, leesUur, brusselDag, isDubbelRef, type NieuweLead } from '@/lib/bellijsten/model'
import {
  BelFout, wieBenIk, laadLijsten, laadLijst, laadLijstRij, laadLead, laadLeadVoorFocus, notitiesVan, maakLijst, wijzigLijst, verwijderLijst,
  controleerImport, importeer, nietOpgenomen, geenInteresse, terugInLijst, terugbellen, naAfspraak, afspraakAndereWeg, notitie, wijzigLead, weghalen, ongedaan,
  geenDubbel, welDubbel, herstel, klokStand, klokStart, klokStop, archiveer,
} from '@/lib/bellijsten/server'
import { belMailContext, mailsVan, verstuurBelMail } from '@/lib/bellijsten/mail-server'
import { openAanvragen, wijsAf, AfspraakFout } from '@/lib/bellijsten/afspraak-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_RIJEN = 1000

/**
 * Verkoop: bellijsten (module sales). Bouwt verder op Account-based marketing.
 *  GET                    → de lijsten met tellingen
 *  GET ?lijst=<id>        → de leads van één lijst, met mogelijke dubbels
 *  GET ?lead=<id>[&focus=1] → één lead (met focus=1 zoals focus mode hem toont, voor een terugbeltaak in de agenda)
 *  GET ?notities=<lead>   → de geschiedenis van één lead
 *  GET ?mails=<lead>      → de mails die vanuit de bellijst naar die lead vertrokken
 *  GET ?klok=1            → loopt mijn belklok?
 *  GET ?mail=<lead>&merk= → het mailvenster: adres (met voorstellen), de mails per bedrijf, afzender
 *  GET ?aanvragen=1       → aangevraagde afspraken (via de link in de mail) die op ons wachten
 *  POST { actie: 'mail.verstuur', id, aan, onderwerp, tekst, knop, knop2, merk, soort, verzend_sleutel }
 *  POST { actie: 'aanvraag.afwijzen', aanvraag_id }  → geen mail naar de prospect
 *  POST { actie: 'klok.start' | 'klok.stop', lijst_id?, seconden? }
 *  POST { actie: 'dubbel.geen', id, refs } | { actie: 'dubbel.wel', id }
 *  POST { actie: 'lijst.nieuw' | 'lijst.wijzig' | 'lijst.weg', ... }
 *  POST { actie: 'controle', lijst_id, leads }  → mogelijke dubbels vóór het importeren (niets bewaard)
 *  POST { actie: 'import', lijst_id, leads, zonder_dubbels }
 *  POST { actie: 'archiveer' | 'uit_archief', ids }  → blijft bestaan en telt als duplicaat
 *  POST { actie: 'afspraak_andere_weg', id, bedrijf, uitleg?, kaart? }  → op Afspraak zonder meeting, telt als afspraak gezet
 *  POST { actie: 'niet_opgenomen' | 'geen_interesse' | 'terugbellen' | 'afspraak' | 'terug' | 'notitie' | 'wijzig' | 'weghalen' | 'herstel' | 'ongedaan', id, ... }
 */
export async function GET(req: NextRequest) {
  try {
    const p = await magIk('sales', 'bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const vast = await vastVoor(p.userId)
    const sp = req.nextUrl.searchParams
    if (sp.get('klok') === '1') return NextResponse.json({ klok: await klokStand(admin, p.userId) })
    // Aangevraagde afspraken (16 dec 2026): wachten op onze bevestiging.
    if (sp.get('aanvragen') === '1') return NextResponse.json(await openAanvragen(admin, vast))
    // Mail vanuit de bellijst (16 dec 2026): alles voor het mailvenster.
    const mailLead = sp.get('mail')
    if (mailLead) {
      if (!UUID.test(mailLead)) return NextResponse.json({ error: 'Ongeldige lead.' }, { status: 400 })
      const l = await laadLead(admin, mailLead, vast)
      const ik = await wieBenIk(admin, { userId: p.userId, email: p.email, naam: p.naam })
      const m = sp.get('merk')
      const ctx = await belMailContext(admin, l, ik, vast ? vast as 'nextgenmedia' | 'nextgensolutions' : isBelBedrijf(m) ? m : null)
      return NextResponse.json({ ...ctx, vast: !!vast })
    }
    // Eén lead, voor een afspraak vanuit de agenda (Afspraak vastleggen → agenda → vrij moment).
    const leadId = sp.get('lead')
    if (leadId) {
      if (!UUID.test(leadId)) return NextResponse.json({ error: 'Ongeldige lead.' }, { status: 400 })
      // Vanuit een terugbeltaak in de agenda: de lead zoals focus mode hem toont.
      if (sp.get('focus') === '1') {
        const [data, aanpassen, toevoegen, agenda] = await Promise.all([laadLeadVoorFocus(admin, leadId, vast), magIk('sales', 'aanpassen'), magIk('sales', 'toevoegen'), magIk('agenda', 'bekijken')])
        return NextResponse.json({ ...data, vast, vandaag: brusselDag(), rechten: { aanpassen: !!aanpassen, toevoegen: !!toevoegen, agenda: !!agenda } })
      }
      const l = await laadLead(admin, leadId, vast)
      return NextResponse.json({
        lead: { id: l.id, naam: l.naam, contactpersoon: l.contactpersoon, email: l.email, telefoon: l.telefoon, adres: l.adres, gemeente: l.gemeente, website: l.website },
        lijst: l.lijst ? { id: l.lijst.id, naam: l.lijst.naam, bedrijf: l.lijst.bedrijf } : null,
      })
    }
    // Welke mail ging er naar die lead en naar welk adres (17 dec 2026).
    const mails = sp.get('mails')
    if (mails) {
      if (!UUID.test(mails)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
      await laadLead(admin, mails, vast)
      return NextResponse.json({ mails: await mailsVan(admin, mails) })
    }
    const notities = sp.get('notities')
    if (notities) {
      if (!UUID.test(notities)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
      await laadLead(admin, notities, vast)
      return NextResponse.json({ notities: await notitiesVan(admin, notities) })
    }
    const lijst = sp.get('lijst')
    if (lijst) {
      if (!UUID.test(lijst)) return NextResponse.json({ error: 'Ongeldige lijst.' }, { status: 400 })
      const [data, aanpassen, toevoegen, agenda] = await Promise.all([laadLijst(admin, lijst, vast), magIk('sales', 'aanpassen'), magIk('sales', 'toevoegen'), magIk('agenda', 'bekijken')])
      return NextResponse.json({ ...data, vast, vandaag: brusselDag(), rechten: { aanpassen: !!aanpassen, toevoegen: !!toevoegen, agenda: !!agenda } })
    }
    const [lijsten, toevoegen, aanpassen, verwijderen] = await Promise.all([laadLijsten(admin, vast), magIk('sales', 'toevoegen'), magIk('sales', 'aanpassen'), magIk('sales', 'verwijderen')])
    return NextResponse.json({ lijsten, vast, rechten: { toevoegen: !!toevoegen, aanpassen: !!aanpassen, verwijderen: !!verwijderen } })
  } catch (e) {
    if (e instanceof BelFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'bellijsten.get') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    const actie = String(b.actie ?? '')
    const nodig = actie === 'lijst.weg' ? 'verwijderen' : actie === 'lijst.nieuw' || actie === 'controle' || actie === 'import' ? 'toevoegen' : 'aanpassen'
    const p = await magIk('sales', nodig)
    if (!p) return NextResponse.json({ error: 'Je mag dit niet in Verkoop.' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const vast = await vastVoor(p.userId)
    const ik = await wieBenIk(admin, { userId: p.userId, email: p.email, naam: p.naam })
    const meta = requestMeta(req)

    // ── Lijsten ──
    if (actie === 'lijst.nieuw' || actie === 'lijst.wijzig') {
      // Bij aanpassen komt enkel mee wat er veranderde: een nieuwe naam raakt het bedrijf van de leads niet.
      const nieuw = actie === 'lijst.nieuw'
      const naam = nieuw || 'naam' in b ? controleerLijstNaam(b.naam) : null
      if (naam && !naam.ok) return NextResponse.json({ error: naam.fout }, { status: 400 })
      const bedrijf = isBelBedrijf(b.bedrijf) ? b.bedrijf : nieuw || 'bedrijf' in b ? null : undefined
      // Wie aan één bedrijf vastzit, maakt enkel lijsten van dat bedrijf.
      if (vast && bedrijf !== undefined && bedrijf !== vast) return NextResponse.json({ error: 'Kies je eigen bedrijf voor deze lijst.' }, { status: 400 })
      if (nieuw) {
        const lijst = await maakLijst(admin, naam!.naam, bedrijf ?? null, ik)
        await logAudit({ action: 'bellijst.nieuw', entityType: 'bellijst', entityId: lijst.id, summary: `Bellijst "${lijst.naam}" gemaakt`, actorUserId: p.userId, actorEmail: p.email, ...meta })
        return NextResponse.json({ ok: true, lijst })
      }
      const id = String(b.id ?? '')
      if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige lijst.' }, { status: 400 })
      await laadLijstRij(admin, id, vast)
      await wijzigLijst(admin, id, naam?.naam, bedrijf)
      return NextResponse.json({ ok: true })
    }
    if (actie === 'lijst.weg') {
      const id = String(b.id ?? '')
      if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige lijst.' }, { status: 400 })
      const lijst = await laadLijstRij(admin, id, vast)
      await verwijderLijst(admin, id)
      await logAudit({ action: 'bellijst.weg', entityType: 'bellijst', entityId: id, summary: `Lege bellijst "${lijst.naam}" weggehaald`, actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true })
    }

    // ── Belklok: start en stop bellen ──
    if (actie === 'klok.start') {
      const lijstId = UUID.test(String(b.lijst_id ?? '')) ? String(b.lijst_id) : null
      if (lijstId) await laadLijstRij(admin, lijstId, vast)
      return NextResponse.json({ ok: true, klok: await klokStart(admin, ik, lijstId) })
    }
    if (actie === 'klok.stop') {
      const sec = b.seconden === undefined || b.seconden === null ? null : Number(b.seconden)
      if (sec !== null && (!Number.isFinite(sec) || sec < 0)) return NextResponse.json({ error: 'Geen geldige duur.' }, { status: 400 })
      return NextResponse.json({ ok: true, ...(await klokStop(admin, ik, sec)) })
    }

    // ── Importeren ──
    if (actie === 'controle' || actie === 'import') {
      const lijstId = String(b.lijst_id ?? '')
      if (!UUID.test(lijstId)) return NextResponse.json({ error: 'Ongeldige lijst.' }, { status: 400 })
      const lijst = await laadLijstRij(admin, lijstId, vast)
      const ruw = Array.isArray(b.leads) ? b.leads : []
      if (actie === 'controle') {
        if (ruw.length > 10_000) return NextResponse.json({ error: 'Hoogstens 10.000 rijen per bestand.' }, { status: 400 })
        const leads = ruw.map((r) => (r && typeof r === 'object' ? r as Record<string, unknown> : {})).map((r) => ({
          naam: String(r.naam ?? ''), website: r.website ? String(r.website) : null, telefoon: r.telefoon ? String(r.telefoon) : null,
          email: r.email ? String(r.email) : null, btw_nummer: r.btw_nummer ? String(r.btw_nummer) : null,
        }))
        return NextResponse.json(await controleerImport(admin, lijstId, leads, vast))
      }
      if (ruw.length > MAX_RIJEN) return NextResponse.json({ error: `Hoogstens ${MAX_RIJEN} rijen per keer.` }, { status: 400 })
      const leads = ruw.map((r) => (r && typeof r === 'object' ? controleerLead(r as Record<string, unknown>) : null)).filter((l): l is NieuweLead => !!l)
      const r = await importeer(admin, lijst, leads, ik, b.zonder_dubbels === true, (w) => waitUntil(w))
      const metStatus = Object.values(r.uitkomsten).reduce((x, y) => x + y, 0)
      await logAudit({ action: 'bellijst.import', entityType: 'bellijst', entityId: lijstId, summary: `Bellijst "${lijst.naam}": ${r.toegevoegd} leads toegevoegd${metStatus ? ` (${metStatus} met een uitkomst)` : ''}${r.overgeslagen ? `, ${r.overgeslagen} al in de lijst` : ''}`, actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true, ...r, ongeldig: ruw.length - leads.length })
    }

    // ── Archiveren (één of meer leads) ──
    if (actie === 'archiveer' || actie === 'uit_archief') {
      const ids = Array.isArray(b.ids) ? b.ids.map(String).filter((x) => UUID.test(x)) : []
      if (!ids.length) return NextResponse.json({ error: 'Kies minstens één lead.' }, { status: 400 })
      if (ids.length > MAX_RIJEN) return NextResponse.json({ error: `Hoogstens ${MAX_RIJEN} leads per keer.` }, { status: 400 })
      const terug = actie === 'uit_archief'
      const r = await archiveer(admin, ids, ik, terug, vast)
      await logAudit({ action: terug ? 'bellijst.uit_archief' : 'bellijst.archief', entityType: 'bellijst', entityId: ids[0], summary: `${r.aantal} ${r.aantal === 1 ? 'lead' : 'leads'} ${terug ? 'uit het archief gehaald' : 'gearchiveerd'}`, actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true, ...r })
    }

    // ── Aangevraagde afspraak afwijzen (geen mail naar de prospect) ──
    if (actie === 'aanvraag.afwijzen') {
      const aid = String(b.aanvraag_id ?? '')
      if (!UUID.test(aid)) return NextResponse.json({ error: 'Ongeldige aanvraag.' }, { status: 400 })
      await wijsAf(admin, aid, { naam: ik.naam, userId: ik.userId }, vast)
      await logAudit({ action: 'bellijst.aanvraag_afgewezen', entityType: 'bellijst', entityId: aid, summary: 'Aangevraagde afspraak niet bevestigd', actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true })
    }

    // ── Acties op een lead ──
    const id = String(b.id ?? '')
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige lead.' }, { status: 400 })
    if (actie === 'herstel') {
      const data = rijOfFout<{ id: string; lijst_id: string | null; verwijderd_op: string | null; opvolgen_op: string | null; terugbel_taak_id: string | null } | null>(await admin.from('abm_bedrijven').select('id, lijst_id, verwijderd_op, opvolgen_op, terugbel_taak_id').eq('id', id).maybeSingle())
      if (!data) return NextResponse.json({ error: 'Deze lead bestaat niet.' }, { status: 404 })
      if (data.lijst_id) await laadLijstRij(admin, data.lijst_id, vast)
      await herstel(admin, data)
      return NextResponse.json({ ok: true })
    }
    const lead = await laadLead(admin, id, vast)

    if (actie === 'mail.verstuur') {
      const r = await verstuurBelMail(admin, lead, ik, {
        aan: b.aan, onderwerp: b.onderwerp, tekst: b.tekst, knop: b.knop, knop2: b.knop2, merk: b.merk, soort: b.soort, verzend_sleutel: b.verzend_sleutel,
      }, vast as 'nextgenmedia' | 'nextgensolutions' | null)
      if (!r.al_verstuurd) await logAudit({ action: 'bellijst.mail', entityType: 'bellijst', entityId: lead.id, summary: `Mail gestuurd aan ${lead.naam}`, actorUserId: p.userId, actorEmail: p.email, metadata: { email_id: r.id, merk: b.merk, soort: b.soort }, ...meta })
      return NextResponse.json({ ok: true, ...r })
    }
    if (actie === 'niet_opgenomen') return NextResponse.json({ ok: true, ...(await nietOpgenomen(admin, lead, ik)) })
    if (actie === 'geen_interesse') {
      const reden = String(b.reden ?? '').replace(/\s+/g, ' ').trim().slice(0, 500) || null
      return NextResponse.json({ ok: true, ...(await geenInteresse(admin, lead, reden, ik)) })
    }
    if (actie === 'terug') { await terugInLijst(admin, lead, ik); return NextResponse.json({ ok: true }) }
    if (actie === 'terugbellen') {
      if (!isDag(b.datum)) return NextResponse.json({ error: 'Kies wanneer je terugbelt.' }, { status: 400 })
      if (String(b.datum) < brusselDag()) return NextResponse.json({ error: 'Die dag is al voorbij.' }, { status: 400 })
      const uur = leesUur(b.uur)
      if (uur === false) return NextResponse.json({ error: 'Geen geldig uur (bv. 14:30).' }, { status: 400 })
      const tekst = String(b.notitie ?? '').trim().slice(0, 2000) || null
      const r = await terugbellen(admin, lead, { datum: String(b.datum), uur, notitie: tekst }, ik)
      return NextResponse.json({ ok: true, ...r })
    }
    if (actie === 'afspraak') {
      const meetingId = String(b.meeting_id ?? '')
      if (!UUID.test(meetingId)) return NextResponse.json({ error: 'Ongeldige meeting.' }, { status: 400 })
      const gekozen = isBelBedrijf(b.bedrijf) ? b.bedrijf : null
      if (!gekozen) return NextResponse.json({ error: 'Kies of de afspraak voor NextGenMedia of NextGenSolutions is.' }, { status: 400 })
      if (vast && gekozen !== vast) return NextResponse.json({ error: 'Kies je eigen bedrijf.' }, { status: 403 })
      const r = await naAfspraak(admin, lead.id, meetingId, ik, vast, gekozen, b.kaart !== false)
      if (!r.al) await logAudit({ action: 'bellijst.afspraak', entityType: 'bellijst', entityId: lead.id, summary: `Afspraak gezet met ${lead.naam}${r.nieuweKaart ? ' (nieuwe kaart in de Pipeline)' : ''}`, actorUserId: p.userId, actorEmail: p.email, metadata: { meeting_id: meetingId, opdracht_id: r.opdrachtId }, ...meta })
      return NextResponse.json({ ok: true, ...r })
    }
    // Afspraak ingepland via een andere weg (later teruggebeld, WhatsApp …): telt als afspraak gezet, zonder meeting.
    if (actie === 'afspraak_andere_weg') {
      const gekozen = isBelBedrijf(b.bedrijf) ? b.bedrijf : null
      if (!gekozen) return NextResponse.json({ error: 'Kies of de afspraak voor NextGenMedia of NextGenSolutions is.' }, { status: 400 })
      if (vast && gekozen !== vast) return NextResponse.json({ error: 'Kies je eigen bedrijf.' }, { status: 403 })
      const uitleg = String(b.uitleg ?? '').trim().slice(0, 2000) || null
      const r = await afspraakAndereWeg(admin, lead.id, ik, vast, gekozen, b.kaart !== false, uitleg)
      if (!r.al) await logAudit({ action: 'bellijst.afspraak', entityType: 'bellijst', entityId: lead.id, summary: `Afspraak via een andere weg met ${lead.naam}${r.nieuweKaart ? ' (nieuwe kaart in de Pipeline)' : ''}`, actorUserId: p.userId, actorEmail: p.email, metadata: { via: 'andere_weg', opdracht_id: r.opdrachtId }, ...meta })
      return NextResponse.json({ ok: true, ...r })
    }
    if (actie === 'notitie') {
      const tekst = String(b.tekst ?? '').trim().slice(0, 4000)
      if (!tekst) return NextResponse.json({ error: 'Schrijf eerst een notitie.' }, { status: 400 })
      await notitie(admin, lead, tekst, ik)
      return NextResponse.json({ ok: true })
    }
    if (actie === 'wijzig') {
      const v = controleerLead(b)
      if (!v) return NextResponse.json({ error: 'Geef het bedrijf een naam.' }, { status: 400 })
      await wijzigLead(admin, lead, v)
      return NextResponse.json({ ok: true })
    }
    if (actie === 'weghalen') {
      await weghalen(admin, lead, false)
      await logAudit({ action: 'bellijst.lead_weg', entityType: 'bellijst', entityId: lead.id, summary: `${lead.naam} uit de bellijst gehaald`, actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true })
    }
    if (actie === 'dubbel.geen') {
      const refs = (Array.isArray(b.refs) ? b.refs : []).filter(isDubbelRef).slice(0, 20)
      if (!refs.length) return NextResponse.json({ error: 'Niets om na te kijken.' }, { status: 400 })
      await geenDubbel(admin, lead, refs)
      return NextResponse.json({ ok: true })
    }
    if (actie === 'dubbel.wel') {
      await welDubbel(admin, lead, ik)
      await logAudit({ action: 'bellijst.lead_weg', entityType: 'bellijst', entityId: lead.id, summary: `${lead.naam} uit de bellijst gehaald (duplicaat)`, actorUserId: p.userId, actorEmail: p.email, ...meta })
      return NextResponse.json({ ok: true })
    }
    if (actie === 'ongedaan') {
      const notitieId = String(b.notitie_id ?? '')
      if (!UUID.test(notitieId)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
      await ongedaan(admin, lead, notitieId, ik)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    if (e instanceof BelFout) return NextResponse.json({ error: e.message }, { status: e.status })
    if (e instanceof AfspraakFout) return NextResponse.json({ error: e.publiek }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'bellijsten.post') }, { status: 500 })
  }
}
