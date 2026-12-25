import { leesGetal } from '@/lib/getal'
import { leesBestelLink } from '@/lib/aankoop-link'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { laadAankoopActor, rechtenVoor, BEVESTIGD } from '@/lib/aankopen/rechten'
import { bevestigAankoop } from '@/lib/aankopen/bewijs'
import { GOEDKEUR_VELDEN } from '@/lib/aankopen/gezien'
import { aankoopRegels, nodigGoedkeuring } from '@/lib/aankopen/goedkeuring-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'

export const dynamic = 'force-dynamic'

/**
 * Eén aankoopaanvraag: aanpassen (PATCH), veilig verwijderen (DELETE,
 * soft-delete) en herstellen (POST). Zelfde staff-guard als de rest van
 * Aankopen, plus rechten per aanvraag (lib/aankopen/rechten.ts).
 */

const UUID = /^[0-9a-f-]{36}$/i
const VELDEN = ['title', 'description', 'amount_excl', 'vat_pct', 'supplier', 'category', 'entry_date'] as const
type Veld = (typeof VELDEN)[number]
const LABEL: Record<Veld, string> = { title: 'Titel', description: 'Omschrijving', amount_excl: 'Bedrag excl. btw', vat_pct: 'Btw %', supplier: 'Leverancier', category: 'Categorie', entry_date: 'Datum' }
/** Velden waarbij een al gegeven goedkeuring niet meer geldt. */
const MATERIEEL: Veld[] = ['title', 'amount_excl', 'vat_pct', 'supplier']

const tekst = (v: unknown): string | null => { const s = String(v ?? '').trim(); return s || null }
const getal = (v: unknown): number | null => leesGetal(v)

async function laad(admin: ReturnType<typeof createAdminSupabaseClient>, id: string) {
  return rijOfFout<Record<string, unknown> | null>(await admin.from('purchases').select('*').eq('id', id).maybeSingle())
}

async function patchMetAkkoord(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const actor = await laadAankoopActor()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!UUID.test(params.id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const p = await laad(admin, params.id)
    if (!p) return NextResponse.json({ error: 'Aankoop niet gevonden' }, { status: 404 })
    const rechten = rechtenVoor(actor, p as never)
    if (rechten.blokkade) return NextResponse.json({ error: rechten.blokkade }, { status: 409 })
    if (!rechten.bewerken) return NextResponse.json({ error: 'Je mag deze aanvraag niet aanpassen.' }, { status: 403 })

    const b = await req.json() as Record<string, unknown>
    // Zelfde validatie als bij het aanmaken. Een veld dat niet meekomt, blijft zoals het bewaard staat.
    const alles = { ...p, amount_excl: Number(p.amount_excl), vat_pct: Number(p.vat_pct), ...b } as Record<Veld, unknown>
    const nieuw: Record<string, unknown> = {
      title: tekst(alles.title), description: tekst(alles.description), amount_excl: getal(alles.amount_excl), vat_pct: getal(alles.vat_pct) ?? 21,
      supplier: tekst(alles.supplier), category: tekst(alles.category), entry_date: tekst(alles.entry_date)?.slice(0, 10) ?? String(p.entry_date),
    }
    if (!nieuw.title) return NextResponse.json({ error: 'Titel is verplicht' }, { status: 400 })
    if (!nieuw.amount_excl || Number(nieuw.amount_excl) <= 0) return NextResponse.json({ error: 'Bedrag is verplicht' }, { status: 400 })
    if (Number(nieuw.vat_pct) < 0 || Number(nieuw.vat_pct) > 100) return NextResponse.json({ error: 'Btw % moet tussen 0 en 100 liggen' }, { status: 400 })
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(nieuw.entry_date))) return NextResponse.json({ error: 'Datum is ongeldig' }, { status: 400 })
    // De bestellink is enkel een verwijzing: wijzigen maakt geen nieuwe versie en raakt geen goedkeuring.
    const link = 'bestel_link' in b ? leesBestelLink(b.bestel_link) : null
    if (link && !link.ok) return NextResponse.json({ error: link.fout }, { status: 400 })
    const linkWas = (p.bestel_link as string | null | undefined) ?? null
    const linkGewijzigd = !!link && link.ok && link.link !== linkWas

    // Wat verandert er echt?
    const oud: Record<string, unknown> = {}; const wijzigingen: Record<string, unknown> = {}
    for (const v of VELDEN) {
      if (!(v in b)) continue
      const was = p[v] === null || p[v] === undefined ? null : (v === 'amount_excl' || v === 'vat_pct' ? Number(p[v]) : String(p[v]))
      const wordt = nieuw[v] === null || nieuw[v] === undefined ? null : (v === 'amount_excl' || v === 'vat_pct' ? Number(nieuw[v]) : String(nieuw[v]))
      if (was !== wordt) { oud[v] = was; wijzigingen[v] = wordt }
    }
    if (Object.keys(wijzigingen).length === 0) {
      if (!linkGewijzigd || !link?.ok) return NextResponse.json({ ok: true, ongewijzigd: true })
      const { error: e } = await admin.from('purchases').update({ bestel_link: link.link }).eq('id', params.id)
      if (e) return NextResponse.json({ error: /bestel_link/i.test(e.message) ? 'De bestellink kan nog niet bewaard worden (databank wordt bijgewerkt).' : e.message }, { status: 400 })
      await admin.from('purchase_edits').insert({
        purchase_id: params.id, version: Number(p.version ?? 1), actie: 'gewijzigd',
        actor_user_id: actor.id, actor_email: actor.email, oud: { bestel_link: linkWas }, nieuw: { bestel_link: link.link }, opmerking: tekst(b.opmerking),
      })
      const meta = requestMeta(req)
      await logAudit({
        action: 'purchase.update', entityType: 'purchase', entityId: params.id, summary: `Aankoopaanvraag ${p.reference ?? ''}: bestellink ${link.link ? 'aangepast' : 'verwijderd'}`,
        actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.isAdmin ? 'admin' : 'staff', ip: meta.ip, userAgent: meta.userAgent,
      })
      try { revalidatePath('/admin/purchases') } catch { }
      return NextResponse.json({ ok: true, status: String(p.status), versie: Number(p.version ?? 1), goedkeuringenVervallen: false, certificaat: null })
    }

    const incl = Number(nieuw.amount_excl) * (1 + Number(nieuw.vat_pct) / 100)
    // De drempel en wie goedkeurt komen uit Werking en het dossier van de aanvrager (versie 3, fase 4).
    const needsApproval = nodigGoedkeuring(incl, await aankoopRegels(admin, { userId: (p.requester_user_id as string | null) ?? null, email: (p.requester_email as string | null) ?? null }, { streng: true }))
    const wasBevestigd = BEVESTIGD.includes(String(p.status))
    const materieel = MATERIEEL.some((v) => v in wijzigingen)
    const opmerking = tekst(b.opmerking)
    const nu = new Date().toISOString()
    const update: Record<string, unknown> = { ...wijzigingen, needs_approval: needsApproval, ...(linkGewijzigd && link?.ok ? { bestel_link: link.link } : {}) }
    let nieuweStatus = String(p.status)
    let nieuweVersie = Number(p.version ?? 1)
    let goedkeuringenVervallen = false
    let bewijsNieuw = false

    if (wasBevestigd) {
      // Nieuwe versie: de oude staat blijft bewaard, het oude bewijs wordt 'vervangen'.
      nieuweVersie += 1
      update.version = nieuweVersie
      update.confirmed_at = null; update.confirmed_by_email = null
      if (needsApproval) {
        // Opnieuw ter goedkeuring: de eerdere goedkeuringen golden voor de vorige versie.
        nieuweStatus = 'pending'
      } else {
        nieuweStatus = 'approved_under_threshold'
        bewijsNieuw = true
      }
      update.status = nieuweStatus
    } else if (String(p.status) === 'pending') {
      // Onder de drempel gezakt? Dan is er geen goedkeuring meer nodig — de aanvraag wordt bevestigd zoals bij aanmaken.
      if (!needsApproval) { nieuweStatus = 'approved_under_threshold'; bewijsNieuw = true; update.status = nieuweStatus }
    }
    // Concept: velden aanpassen, status blijft concept.

    // Enkel als de status nog dezelfde is: keurde iemand intussen goed, dan mag de inhoud niet stil veranderen.
    const bewaar = () => admin.from('purchases').update(update).eq('id', params.id).eq('status', String(p.status)).select('id')
    let { data: bewaard, error } = await bewaar()
    // Vóór de migratie: zonder de kolom bestel_link.
    if (error && /bestel_link/i.test(error.message)) { delete update.bestel_link; ({ data: bewaard, error } = await bewaar()) }
    // Zonder code kwam er geen antwoord. Staat alles er al, dan is het gelukt: de rest moet volgen, anders blijven de oude goedkeuringen gelden.
    if (error && !error.code) {
      const staat = await laad(admin, params.id)
      if (staat && Object.keys(update).every((k) => String(staat[k] ?? '') === String(update[k] ?? ''))) { bewaard = [{ id: params.id }]; error = null }
    }
    if (error) throw new Error(error.message)
    if (!bewaard?.length) return NextResponse.json({ error: 'De status van deze aanvraag is intussen gewijzigd. Herlaad de pagina en probeer opnieuw.' }, { status: 409 })
    // Pas na het aanpassen: zo vervalt ook een goedkeuring die er net tussen kwam.
    const opnieuwGoedkeuren = wasBevestigd && needsApproval
    if (opnieuwGoedkeuren || (materieel && String(p.status) === 'pending')) {
      const wis = () => admin.from('purchase_approvals').delete().eq('purchase_id', params.id).select('id')
      let { data: weg, error: wegFout } = await wis()
      if (wegFout) ({ data: weg, error: wegFout } = await wis())
      if (wegFout) {
        // Nieuwe cijfers mogen nooit naast oude goedkeuringen staan: terug zoals het was, tenzij iemand er intussen aan kwam.
        const vorige = Object.fromEntries(Object.keys(update).map((k) => [k, p[k] ?? null]))
        let terug = admin.from('purchases').update(vorige).eq('id', params.id).eq('status', nieuweStatus)
        for (const k of GOEDKEUR_VELDEN) { const w = k in update ? update[k] : p[k]; terug = w === null || w === undefined ? terug.is(k, null) : terug.eq(k, w as string | number) }
        const { data: hersteld, error: terugFout } = await terug.select('id')
        if (terugFout || !hersteld?.length) console.error('[purchases] terugzetten na mislukt wissen van goedkeuringen:', params.id, terugFout?.message ?? 'intussen gewijzigd')
        throw new Error(wegFout.message)
      }
      goedkeuringenVervallen = opnieuwGoedkeuren || !!weg?.length
    }
    if (wasBevestigd) {
      await admin.from('purchase_versions').insert({ purchase_id: params.id, version: Number(p.version ?? 1), snapshot: p, reden: 'gewijzigd na bevestiging', created_by_email: actor.email })
      await admin.from('purchase_certificates').update({ status: 'vervangen' }).eq('purchase_id', params.id).eq('status', 'actueel')
    }
    if (linkGewijzigd && link?.ok) { oud.bestel_link = linkWas; wijzigingen.bestel_link = link.link }

    await admin.from('purchase_edits').insert({
      purchase_id: params.id, version: nieuweVersie, actie: wasBevestigd ? 'nieuwe_versie' : 'gewijzigd',
      actor_user_id: actor.id, actor_email: actor.email, oud, nieuw: wijzigingen, opmerking,
    })
    let certificaat = null
    if (bewijsNieuw) { try { certificaat = await bevestigAankoop(admin, params.id, actor.email) } catch (e) { console.error('[purchases] bewijs:', e instanceof Error ? e.message : e) } }

    const meta = requestMeta(req)
    await logAudit({
      action: 'purchase.update', entityType: 'purchase', entityId: params.id,
      summary: `Aankoopaanvraag ${p.reference ?? ''} aangepast (${Object.keys(wijzigingen).map((k) => LABEL[k as Veld] ?? k).join(', ')})${wasBevestigd ? ` → versie ${nieuweVersie}` : ''}`,
      actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.isAdmin ? 'admin' : 'staff',
      metadata: { oud, nieuw: wijzigingen, status: nieuweStatus, versie: nieuweVersie, goedkeuringen_vervallen: goedkeuringenVervallen }, ip: meta.ip, userAgent: meta.userAgent,
    })
    try { revalidatePath('/admin/purchases') } catch { }
    return NextResponse.json({ ok: true, status: nieuweStatus, versie: nieuweVersie, goedkeuringenVervallen, certificaat: certificaat ? { certificate_no: certificaat.certificate_no, file_name: certificaat.file_name } : null })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

async function deleteMetAkkoord(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const actor = await laadAankoopActor()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!UUID.test(params.id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const p = await laad(admin, params.id)
    if (!p) return NextResponse.json({ error: 'Aankoop niet gevonden' }, { status: 404 })
    // Dubbele klik: al verwijderd → gewoon ok, niets tweemaal verwerken.
    if (p.deleted_at) return NextResponse.json({ ok: true, alVerwijderd: true })
    const rechten = rechtenVoor(actor, p as never)
    if (!rechten.verwijderen) return NextResponse.json({ error: 'Je mag deze aanvraag niet verwijderen.' }, { status: 403 })

    const nu = new Date().toISOString()
    // Soft-delete: uit het actieve overzicht, maar geschiedenis, goedkeuringen en documenten blijven.
    const { data: bijgewerkt, error } = await admin.from('purchases').update({ deleted_at: nu, deleted_by_email: actor.email, deleted_by_user_id: actor.id }).eq('id', params.id).is('deleted_at', null).select('id')
    if (error) throw new Error(error.message)
    if (!bijgewerkt || (bijgewerkt as unknown[]).length === 0) return NextResponse.json({ ok: true, alVerwijderd: true })
    await admin.from('purchase_edits').insert({ purchase_id: params.id, version: p.version ?? 1, actie: 'verwijderd', actor_user_id: actor.id, actor_email: actor.email, oud: { status: p.status }, nieuw: { deleted_at: nu } })
    const meta = requestMeta(req)
    await logAudit({
      action: 'purchase.delete', entityType: 'purchase', entityId: params.id, summary: `Aankoopaanvraag ${p.reference ?? ''} "${p.title ?? ''}" verwijderd (archief)`,
      actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.isAdmin ? 'admin' : 'staff', ip: meta.ip, userAgent: meta.userAgent,
    })
    try { revalidatePath('/admin/purchases') } catch { }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

async function postMetAkkoord(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const actor = await laadAankoopActor()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!UUID.test(params.id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const b = await req.json() as { action?: string }
    const admin = createAdminSupabaseClient()
    const p = await laad(admin, params.id)
    if (!p) return NextResponse.json({ error: 'Aankoop niet gevonden' }, { status: 404 })

    if (b.action === 'herstellen') {
      if (!rechtenVoor(actor, p as never).herstellen) return NextResponse.json({ error: 'Alleen een admin of zaakvoerder kan een aanvraag herstellen.' }, { status: 403 })
      if (!p.deleted_at) return NextResponse.json({ ok: true })
      const { error } = await admin.from('purchases').update({ deleted_at: null, deleted_by_email: null, deleted_by_user_id: null }).eq('id', params.id)
      if (error) throw new Error(error.message)
      await admin.from('purchase_edits').insert({ purchase_id: params.id, version: p.version ?? 1, actie: 'hersteld', actor_user_id: actor.id, actor_email: actor.email, oud: { deleted_at: p.deleted_at }, nieuw: { deleted_at: null } })
      const meta = requestMeta(req)
      await logAudit({ action: 'purchase.restore', entityType: 'purchase', entityId: params.id, summary: `Aankoopaanvraag ${p.reference ?? ''} hersteld uit het archief`, actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.isAdmin ? 'admin' : 'staff', ip: meta.ip, userAgent: meta.userAgent })
      try { revalidatePath('/admin/purchases') } catch { }
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const PATCH = metAkkoordTaken(['aankopen'], patchMetAkkoord)
export const DELETE = metAkkoordTaken(['aankopen'], deleteMetAkkoord)
export const POST = metAkkoordTaken(['aankopen'], postMetAkkoord)
