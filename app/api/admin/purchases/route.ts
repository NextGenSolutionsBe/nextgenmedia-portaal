import { leesGetal } from '@/lib/getal'
import { leesBestelLink } from '@/lib/aankoop-link'
import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { aankoopRegels, nodigGoedkeuring } from '@/lib/aankopen/goedkeuring-server'
import { randomUUID } from 'crypto'
import { bevestigAankoop, volgendNummer } from '@/lib/aankopen/bewijs'
import { laadAankoopActor, rechtenVoor } from '@/lib/aankopen/rechten'
import { GOEDKEUR_VELDEN, zagDezelfde, zelfdeInhoud } from '@/lib/aankopen/gezien'
import { magKaartZien, magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { dagBrussel } from '@/lib/personeel/tijd'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

const BUCKET = 'contracts'
const AANGEPAST = 'De aanvraag is intussen aangepast. Herlaad de pagina en kijk ze opnieuw na.'

// Wie moet er goedkeuren en vanaf welk bedrag (versie 3, fase 4): zie lib/aankopen/goedkeuring-server.ts.
// Een zaakvoerder: de andere zaakvoerders boven de drempel uit Werking. Een medewerker: altijd, de vennoot van zijn verlof.
async function recomputeStatus(admin: ReturnType<typeof createAdminSupabaseClient>, purchaseId: string, goedkeurders: string[], needsApproval: boolean): Promise<string> {
  if (!needsApproval) return 'approved_under_threshold'
  const { data: appr, error } = await admin.from('purchase_approvals').select('approver_email, decision').eq('purchase_id', purchaseId)
  if (error) throw new Error(error.message)
  const rows = appr ?? []
  if (rows.some((a) => a.decision === 'rejected')) return 'rejected'
  const required = goedkeurders.map((e) => e.toLowerCase())
  const approved = new Set(rows.filter((a) => a.decision === 'approved').map((a) => (a.approver_email ?? '').toLowerCase()))
  return required.every((e) => approved.has(e)) ? 'approved' : 'pending'
}

// POST (multipart) — nieuwe aankoopaanvraag
async function postMetAkkoord(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const fd = await req.formData()
    const title = (fd.get('title') as string)?.trim()
    const amountExcl = (leesGetal(fd.get('amount_excl')) ?? NaN)
    const vatPct = (leesGetal(fd.get('vat_pct')) ?? 21)
    if (!title) return NextResponse.json({ error: 'Titel is verplicht' }, { status: 400 })
    if (!amountExcl || amountExcl <= 0) return NextResponse.json({ error: 'Bedrag is verplicht' }, { status: 400 })
    if (vatPct < 0 || vatPct > 100) return NextResponse.json({ error: 'Btw % moet tussen 0 en 100 liggen' }, { status: 400 })

    // Optionele link naar de bestelpagina.
    const link = leesBestelLink(fd.get('bestel_link'))
    if (!link.ok) return NextResponse.json({ error: link.fout }, { status: 400 })

    const incl = amountExcl * (1 + vatPct / 100)
    const admin = createAdminSupabaseClient()
    const regels = await aankoopRegels(admin, { userId: actor.id, email: actor.email ?? null }, { streng: true })
    const needsApproval = nodigGoedkeuring(incl, regels)
    const isConcept = fd.get('concept') === 'true'
    const status = isConcept ? 'concept' : needsApproval ? 'pending' : 'approved_under_threshold'

    // Optionele bijlage
    let attachmentPath: string | null = null
    const file = fd.get('attachment') as File | null
    if (file && file.size > 0) {
      const ext = (file.name.split('.').pop() ?? 'bin').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin'
      const path = `purchases/${randomUUID()}.${ext}`
      const { error: upErr } = await admin.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type || 'application/octet-stream', upsert: false })
      if (upErr) return NextResponse.json({ error: 'De bijlage kon niet opgeladen worden. Er is niets bewaard: probeer opnieuw.' }, { status: 400 })
      attachmentPath = path
    }

    // Aanvraagnummer (AA-2026-001), per jaar genummerd.
    let reference: string | null = null
    try { reference = await volgendNummer(admin, 'aanvraag', Number(dagBrussel(new Date()).slice(0, 4))) } catch { reference = null }

    const rij: Record<string, unknown> = {
      reference,
      title, description: (fd.get('description') as string)?.trim() || null,
      amount_excl: amountExcl, vat_pct: vatPct,
      supplier: (fd.get('supplier') as string)?.trim() || null,
      category: (fd.get('category') as string)?.trim() || null,
      requester_user_id: actor.id, requester_email: actor.email ?? null,
      entry_date: (fd.get('entry_date') as string) || dagBrussel(new Date()),
      attachment_path: attachmentPath, status, needs_approval: needsApproval,
      ...(link.link ? { bestel_link: link.link } : {}),
    }
    let { data, error } = await admin.from('purchases').insert(rij).select('id').single()
    // Vóór de migratie: zonder de kolom bestel_link.
    if (error && /bestel_link/i.test(error.message)) { delete rij.bestel_link; ({ data, error } = await admin.from('purchases').insert(rij).select('id').single()) }
    if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
    // Onder de drempel is de aanvraag meteen bevestigd → bewijsdocument (best-effort).
    if (status === 'approved_under_threshold') { try { await bevestigAankoop(admin, data.id, actor.email ?? null) } catch (e) { console.error('[purchases] bewijs:', e instanceof Error ? e.message : e) } }

    const meta = requestMeta(req)
    await logAudit({
      action: 'purchase.create', entityType: 'purchase', entityId: data.id,
      summary: `Aankoopaanvraag "${title}" (${incl.toFixed(0)} incl.) — ${status}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      metadata: { amount_incl: incl, needs_approval: needsApproval, status }, ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true, id: data.id })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH (json) — action: decide | submit | add_cost
async function patchMetAkkoord(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const body = await req.json()
    const { purchase_id, action } = body
    if (!purchase_id) return NextResponse.json({ error: 'purchase_id vereist' }, { status: 400 })
    const admin = createAdminSupabaseClient()

    const { data: p, error: pFout } = await admin.from('purchases').select('*').eq('id', purchase_id).maybeSingle()
    nietTeLezen(pFout)
    if (!p) return NextResponse.json({ error: 'Aankoop niet gevonden' }, { status: 404 })
    if (p.deleted_at) return NextResponse.json({ error: 'Deze aanvraag is verwijderd. Herstel ze eerst vanuit het archief.' }, { status: 409 })
    const meta = requestMeta(req)

    if (action === 'decide') {
      const decision = body.decision === 'rejected' ? 'rejected' : 'approved'
      // Ook op de login: na een ander e-mailadres blijft het je eigen aanvraag.
      if (p.requester_user_id === actor.id || (p.requester_email ?? '').toLowerCase() === (actor.email ?? '').toLowerCase()) {
        return NextResponse.json({ error: 'Je kan je eigen aanvraag niet goedkeuren' }, { status: 400 })
      }
      const regels = await aankoopRegels(admin, { userId: p.requester_user_id ?? null, email: p.requester_email ?? null }, { streng: true })
      if (!regels.goedkeurders.includes((actor.email ?? '').toLowerCase())) {
        return NextResponse.json({ error: 'Je goedkeuring is niet vereist voor deze aanvraag' }, { status: 400 })
      }
      if (p.status !== 'pending') return NextResponse.json({ error: 'Deze aanvraag wacht niet meer op een goedkeuring. Herlaad de pagina.' }, { status: 409 })
      // Goedkeuren geldt enkel voor wat de goedkeurder op zijn scherm zag; de aanvrager kan intussen iets aangepast hebben.
      if (decision === 'approved' && !zagDezelfde(body.gezien, p)) return NextResponse.json({ error: AANGEPAST }, { status: 409 })
      // upsert beslissing (één per goedkeurder)
      const existing = rijOfFout(await admin.from('purchase_approvals').select('id').eq('purchase_id', purchase_id).eq('approver_email', actor.email).maybeSingle())
      const payload = { purchase_id, approver_user_id: actor.id, approver_email: actor.email, decision, comment: body.comment?.trim() || null, decided_at: new Date().toISOString() }
      // Loopt er iets mis, dan gaat de beslissing er weer af: wie al besliste krijgt geen knop meer en de aanvraag zou blijven wachten.
      const neemTerug = async () => {
        const wis = () => admin.from('purchase_approvals').delete().eq('purchase_id', purchase_id).eq('approver_email', actor.email)
        if (!(await wis()).error) return
        const { error: wisFout } = await wis()
        if (wisFout) throw new Error(wisFout.message)
      }
      const { error: beslisFout } = existing ? await admin.from('purchase_approvals').update(payload).eq('id', existing.id) : await admin.from('purchase_approvals').insert(payload)
      // Zonder code kwam er geen antwoord en kan ze toch bewaard zijn.
      if (beslisFout) { if (!beslisFout.code) await neemTerug(); throw new Error(beslisFout.message) }

      let newStatus = await recomputeStatus(admin, purchase_id, regels.goedkeurders, p.needs_approval).catch(async (e) => { await neemTerug(); throw e })
      // Enkel als de aanvraag nog wacht en nog hetzelfde zegt: anders ging een aanpassing (of een collega) net voor.
      let zet = admin.from('purchases').update({ status: newStatus }).eq('id', purchase_id).eq('status', 'pending')
      for (const k of GOEDKEUR_VELDEN) zet = p[k] === null || p[k] === undefined ? zet.is(k, null) : zet.eq(k, p[k])
      const { data: gezet, error: zetFout } = await zet.select('id')
      if (!gezet?.length) {
        // Ging enkel het antwoord verloren, dan is de status wel gezet: de aanvraag zelf zegt hoe het staat.
        const { data: nu } = await admin.from('purchases').select('*').eq('id', purchase_id).maybeSingle()
        if (!nu || !zelfdeInhoud(nu, p) || (nu.status === 'pending' && newStatus !== 'pending')) {
          await neemTerug()
          if (zetFout) throw new Error(zetFout.message)
          return NextResponse.json({ error: AANGEPAST }, { status: 409 })
        }
        newStatus = nu.status
      }
      // Beide zaakvoerders akkoord → officieel bevestigd → bewijsdocument (best-effort, één keer per versie).
      if (newStatus === 'approved') { try { await bevestigAankoop(admin, purchase_id, actor.email ?? null) } catch (e) { console.error('[purchases] bewijs:', e instanceof Error ? e.message : e) } }

      await logAudit({
        action: decision === 'approved' ? 'purchase.approve' : 'purchase.reject',
        entityType: 'purchase', entityId: purchase_id, summary: `Aankoop "${p.title}" ${decision === 'approved' ? 'goedgekeurd' : 'afgekeurd'} → ${newStatus}`,
        actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
        metadata: { decision, comment: body.comment ?? null }, ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true, status: newStatus })
    }

    if (action === 'submit') {
      if (p.status !== 'concept') return NextResponse.json({ error: 'Deze aanvraag is al ingediend.' }, { status: 409 })
      const ik = await laadAankoopActor()
      if (!ik || !rechtenVoor(ik, p).bewerken) return NextResponse.json({ error: 'Je mag deze aanvraag niet indienen.' }, { status: 403 })
      const newStatus = p.needs_approval ? 'pending' : 'approved_under_threshold'
      // Ook op needs_approval: een aanpassing die er net tussen kwam kan ze boven de drempel gezet hebben.
      const { data: gezet, error } = await admin.from('purchases').update({ status: newStatus }).eq('id', purchase_id).eq('status', 'concept').eq('needs_approval', p.needs_approval).select('id')
      if (error) throw new Error(error.message)
      if (!gezet?.length) return NextResponse.json({ error: 'Deze aanvraag is intussen ingediend of aangepast. Herlaad de pagina.' }, { status: 409 })
      if (newStatus === 'approved_under_threshold') { try { await bevestigAankoop(admin, purchase_id, actor.email ?? null) } catch (e) { console.error('[purchases] bewijs:', e instanceof Error ? e.message : e) } }
      return NextResponse.json({ ok: true, status: newStatus })
    }

    // Klant of project (fase 7): los van de goedkeuring, geen nieuwe versie. De kost volgt mee.
    if (action === 'koppel') {
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      const clientId = typeof body.client_id === 'string' && UUID.test(body.client_id) ? body.client_id : null
      const opdrachtId = clientId && typeof body.opdracht_id === 'string' && UUID.test(body.opdracht_id) ? body.opdracht_id : null
      if (opdrachtId) {
        const { data: o, error: oFout } = await admin.from('opdrachten').select('client_id').eq('id', opdrachtId).maybeSingle()
        nietTeLezen(oFout)
        if (!o || o.client_id !== clientId) return NextResponse.json({ error: 'Dat project hoort niet bij die klant.' }, { status: 400 })
      }
      // Wie aan één bedrijf vastzit, kiest enkel klanten en projecten van dat bedrijf. Wat er al stond, mag blijven staan.
      if (clientId && clientId !== p.client_id && !(await magKlantKoppelen(actor.id, clientId))) return NextResponse.json({ error: 'Deze klant hoort niet bij jouw bedrijf.' }, { status: 403 })
      if (opdrachtId && opdrachtId !== p.opdracht_id && !(await magKaartZien(actor.id, opdrachtId))) return NextResponse.json({ error: 'Dit project hoort niet bij jouw bedrijf.' }, { status: 403 })
      const { error } = await admin.from('purchases').update({ client_id: clientId, opdracht_id: opdrachtId }).eq('id', purchase_id)
      if (error) return NextResponse.json({ error: /client_id|opdracht_id/.test(error.message) ? 'De databank kent deze koppeling nog niet (migratie).' : safeMessage(error) }, { status: 400 })
      const { error: kostFout } = p.cost_entry_id ? await admin.from('cost_entries').update({ client_id: clientId, opdracht_id: opdrachtId }).eq('id', p.cost_entry_id) : { error: null }
      if (kostFout) return NextResponse.json({ error: 'De aankoop is gekoppeld, maar de kost nog niet. Klik nog eens op Bewaren.' }, { status: 400 })
      await logAudit({
        action: 'purchase.koppel', entityType: 'purchase', entityId: purchase_id, summary: `Aankoop "${p.title}" ${clientId ? 'gekoppeld aan een klant' : 'losgekoppeld'}`,
        actorUserId: actor.id, actorEmail: actor.email ?? null, metadata: { client_id: clientId, opdracht_id: opdrachtId }, ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true })
    }

    if (action === 'add_cost') {
      if (!['approved', 'approved_under_threshold'].includes(p.status)) return NextResponse.json({ error: 'Alleen goedgekeurde aankopen' }, { status: 400 })
      if (p.cost_entry_id) return NextResponse.json({ error: 'Al toegevoegd als kost' }, { status: 400 })
      // Eerst de aankoop vastzetten op het nummer van de kost: twee klikken tegelijk geven zo nooit twee kosten.
      // Dat nummer is dat van de aankoop: ook opnieuw proberen na een fout geeft nooit een tweede kost.
      const costId = String(p.id)
      const laatLos = () => admin.from('purchases').update({ cost_entry_id: null }).eq('id', purchase_id).eq('cost_entry_id', costId)
      const { data: vast, error: vastFout } = await admin.from('purchases').update({ cost_entry_id: costId }).eq('id', purchase_id).is('cost_entry_id', null).select('id')
      if (vastFout) { await laatLos(); throw new Error(vastFout.message) }
      if (!vast?.length) return NextResponse.json({ error: 'Al toegevoegd als kost' }, { status: 400 })
      const { error } = await admin.from('cost_entries').insert({
        id: costId,
        name: p.title, category: p.category || 'Aankoop', type: 'one_time',
        cost_date: p.entry_date, amount_excl: p.amount_excl, vat_pct: p.vat_pct,
        notes: `Aankoop goedgekeurd in app${p.supplier ? ' · ' + p.supplier : ''}`,
        ...(p.client_id ? { client_id: p.client_id, opdracht_id: p.opdracht_id ?? null } : {}),
        ...(p.bedrijf ? { bedrijf: p.bedrijf } : {}),
      })
      // 23505: de kost stond er al van een vorige poging.
      if (error && error.code !== '23505') {
        if ((await laatLos()).error && (await laatLos()).error) return NextResponse.json({ error: 'Niet zeker of de kost bewaard is. Kijk bij Kosten of ze er staat en voeg ze anders daar toe.' }, { status: 400 })
        throw new Error(error.message)
      }
      await logAudit({
        action: 'purchase.add_cost', entityType: 'purchase', entityId: purchase_id,
        summary: `Aankoop "${p.title}" toegevoegd als kost`, actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
        metadata: { cost_entry_id: costId }, ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true, cost_id: costId })
    }

    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE ?id= — veilig verwijderen (soft-delete naar het archief; nooit definitief)
async function deleteMetAkkoord(req: NextRequest) {
  try {
    const actor = await laadAankoopActor()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id vereist' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: p, error: pFout } = await admin.from('purchases').select('*').eq('id', id).maybeSingle()
    nietTeLezen(pFout)
    if (!p) return NextResponse.json({ error: 'Aankoop niet gevonden' }, { status: 404 })
    if (p.deleted_at) return NextResponse.json({ ok: true, alVerwijderd: true })
    if (!rechtenVoor(actor, p).verwijderen) return NextResponse.json({ error: 'Je mag deze aanvraag niet verwijderen.' }, { status: 403 })
    const nu = new Date().toISOString()
    const { error } = await admin.from('purchases').update({ deleted_at: nu, deleted_by_email: actor.email, deleted_by_user_id: actor.id }).eq('id', id).is('deleted_at', null)
    if (error) throw new Error(error.message)
    await admin.from('purchase_edits').insert({ purchase_id: id, version: p.version ?? 1, actie: 'verwijderd', actor_user_id: actor.id, actor_email: actor.email, oud: { status: p.status }, nieuw: { deleted_at: nu } })
    const meta = requestMeta(req)
    await logAudit({ action: 'purchase.delete', entityType: 'purchase', entityId: id, summary: `Aankoopaanvraag ${p.reference ?? ''} "${p.title ?? ''}" verwijderd (archief)`, actorUserId: actor.id, actorEmail: actor.email, actorRole: actor.isAdmin ? 'admin' : 'staff', ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['aankopen'], postMetAkkoord)
export const PATCH = metAkkoordTaken(['aankopen'], patchMetAkkoord)
export const DELETE = metAkkoordTaken(['aankopen'], deleteMetAkkoord)
