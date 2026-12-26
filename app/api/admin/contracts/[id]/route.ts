import { safeMessage } from '@/lib/api-error'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { facturenBijVorigeKlant, klantVolgtContract } from '@/lib/contracten/klant-volgt'
import { waitUntil } from '@vercel/functions'
import { planNaOndertekening } from '@/lib/facturatie/contract-plan-server'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { magRijZien, magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'crypto'
import { logContractEvent } from '@/lib/contract-audit'
import { logAudit, requestMeta } from '@/lib/audit'
import { typeVanContract } from '@/lib/contracten/types'
import { MANUEEL, isManueelGetekend, redenNietOpGetekend, valideerOpGetekend, signedAtVoor, statusNaOngedaan, vandaagBrussel, normaliseerBestelbon } from '@/lib/contracten/manueel-getekend'
import { canonicalStatus, isNietDoorgegaan, NIET_NAAR_VERZONDEN } from '@/lib/contract-status'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'
// Na het tekenen plant de app de facturen (pdf lezen) via waitUntil.
export const maxDuration = 120

const STATUS_VERANDERD = 'De status van dit contract veranderde net. Herlaad de pagina.'

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
  return data?.role === 'admin' || (await isActiveStaff(user.id)) ? user : null
}

// PATCH — update contract status (send / cancel)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const user = await requireAdmin()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const admin = createAdminSupabaseClient()
    const body = await req.json()
    const { action } = body

    if (action === 'regenerate_token') {
      const oud = rijOfFout(await admin.from('contracts').select('status, enkel_ons').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      // Een getekend contract mag nooit terug te tekenen zijn: de tweede handtekening zou de eerste overschrijven.
      if (canonicalStatus(oud.status) === 'getekend') return NextResponse.json({ error: 'Dit contract is al getekend. Een nieuwe tekenlink kan niet meer.' }, { status: 409 })
      if (isNietDoorgegaan(oud.status)) return NextResponse.json({ error: 'Dit contract ging niet door. Zet het eerst terug open bij Acties.' }, { status: 409 })
      if (oud.enkel_ons) return NextResponse.json({ error: 'Dit contract tekenen enkel wij: er is geen tekenlink.' }, { status: 409 })
      const newToken = randomUUID()
      const { data: rijen, error } = await admin
        .from('contracts')
        .update({ status: 'draft', access_token: newToken })
        .eq('id', id)
        .not('status', 'in', '(signed,getekend)')
        .select('id')
      if (error) throw new Error(error.message)
      if (!rijen?.length) return NextResponse.json({ error: 'De klant tekende dit contract net. Herlaad de pagina.' }, { status: 409 })
      await logContractEvent(admin, id, 'token_regenerated', { actor: user.email ?? user.id })
      try {
        revalidatePath('/admin/contracts'); revalidatePath(`/admin/contracts/${id}`)
      } catch { }
      return NextResponse.json({ ok: true, access_token: newToken })
    } else if (action === 'set_expiry') {
      // expires_at: 'YYYY-MM-DD' of null om te wissen.
      const expires_at = body.expires_at ? String(body.expires_at).slice(0, 10) : null
      // Veerkrachtig: kolom kan ontbreken vóór migratie.
      let err: { message: string } | null = null
      {
        const { error } = await admin.from('contracts').update({ expires_at }).eq('id', id)
        err = error
      }
      if (err) {
        const col = String(err.message || '').match(/Could not find the '([^']+)' column/)?.[1]
        if (col !== 'expires_at') throw new Error(err.message)
        return NextResponse.json({ error: 'Vervaldatum vereist een database-migratie (expires_at).' }, { status: 400 })
      }
      try { revalidatePath(`/admin/contracts/${id}`) } catch { }
      return NextResponse.json({ ok: true, expires_at })
    } else if (action === 'invoice_settings') {
      // Facturatie-instellingen op het contract (verwacht aantal / frequentie / bedrag).
      const patch: Record<string, unknown> = {
        expected_invoice_count: body.expected_invoice_count != null && body.expected_invoice_count !== '' ? Math.max(0, parseInt(String(body.expected_invoice_count), 10) || 0) : null,
        invoice_frequency: body.invoice_frequency || null,
        expected_invoice_amount_excl: body.expected_invoice_amount_excl != null && body.expected_invoice_amount_excl !== '' ? Number(body.expected_invoice_amount_excl) : null,
      }
      // Veerkrachtig: laat ontbrekende kolommen vallen vóór migratie.
      const p = { ...patch }
      for (let i = 0; i < 4; i++) {
        const { error } = await admin.from('contracts').update(p).eq('id', id)
        if (!error) break
        const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
        if (col && col in p) { delete p[col]; continue }
        throw new Error(error.message)
      }
      // Is de factuurplanning al bevestigd? Dan raken we bestaande facturen NIET
      // aan, maar markeren we het contract zodat het scherm de keuze voorlegt:
      // planning behouden, toekomstige facturen herberekenen, of zelf aanpassen.
      try {
        const { data: c } = await admin.from('contracts').select('facturatie_bevestigd_op').eq('id', id).maybeSingle()
        if (c?.facturatie_bevestigd_op) await admin.from('contracts').update({ facturatie_gewijzigd_na_bevestiging: true }).eq('id', id)
      } catch { /* kolommen bestaan pas na migratie */ }
      try { revalidatePath(`/admin/contracts/${id}`) } catch { }
      return NextResponse.json({ ok: true })
    } else if (action === 'looptijd_datums') {
      // Start- en einddatum aanpassen vanaf het detailscherm. Leeg = niet ingevuld
      // (einddatum leeg = onbepaalde duur). De einddatum mag niet vóór de start liggen.
      const dag = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
      if ((body.start_date && !dag(body.start_date)) || (body.end_date && !dag(body.end_date))) {
        return NextResponse.json({ error: 'Ongeldige datum.' }, { status: 400 })
      }
      const oud = rijOfFout(await admin.from('contracts').select('start_date, end_date, title').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      // Een datum die niet meekomt, blijft zoals ze op het contract staat.
      const start_date = 'start_date' in body ? dag(body.start_date) : oud.start_date ?? null, end_date = 'end_date' in body ? dag(body.end_date) : oud.end_date ?? null
      if (start_date && end_date && String(end_date).slice(0, 10) < String(start_date).slice(0, 10)) {
        return NextResponse.json({ error: 'De einddatum ligt vóór de startdatum.' }, { status: 400 })
      }
      const { error } = await admin.from('contracts').update({ start_date, end_date }).eq('id', id)
      if (error) throw new Error(error.message)
      await logContractEvent(admin, id, 'fields_edited', { actor: user.email ?? user.id, meta: { veld: 'looptijd', oud: { start_date: oud?.start_date ?? null, end_date: oud?.end_date ?? null }, nieuw: { start_date, end_date } } })
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.looptijd_datums', entityType: 'contract', entityId: id,
        summary: `Looptijd van "${oud?.title ?? id}": ${oud?.start_date ?? '—'} → ${oud?.end_date ?? '—'} gewijzigd naar ${start_date ?? '—'} → ${end_date ?? 'onbepaald'}`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { oud: { start_date: oud?.start_date ?? null, end_date: oud?.end_date ?? null }, nieuw: { start_date, end_date } }, ip: m.ip, userAgent: m.userAgent,
      })
      try { revalidatePath('/admin/contracts'); revalidatePath(`/admin/contracts/${id}`) } catch { }
      return NextResponse.json({ ok: true, start_date, end_date })
    } else if (action === 'gegevens') {
      // Titel, klant, dienst, ondertekenaar en contractduur aanpassen. Bij een
      // getekend contract blijven de ondertekening en het archief ongewijzigd;
      // enkel de gegevens in de app veranderen (met logboek).
      const oud = rijOfFout(await admin.from('contracts').select('title, client_id, service_slug, signer_name, signer_email, duration_type, status').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const heeft = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
      const txt = (v: unknown, max: number) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null }
      const patch: Record<string, unknown> = {}
      if (heeft('title')) { const t = txt(body.title, 300); if (!t) return NextResponse.json({ error: 'Een contract heeft een titel nodig.' }, { status: 400 }); patch.title = t }
      if (heeft('client_id') && body.client_id !== oud.client_id && !(await magKlantKoppelen(user.id, body.client_id as string | null))) return NextResponse.json({ error: 'Geen toegang tot deze klant' }, { status: 403 })
      if (heeft('client_id')) patch.client_id = /^[0-9a-f-]{36}$/i.test(String(body.client_id ?? '')) ? body.client_id : null
      if (heeft('service_slug')) patch.service_slug = txt(body.service_slug, 100)
      if (heeft('signer_name')) patch.signer_name = txt(body.signer_name, 200)
      if (heeft('signer_email')) {
        const e = txt(body.signer_email, 200)
        if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return NextResponse.json({ error: 'Ongeldig e-mailadres van de ondertekenaar.' }, { status: 400 })
        patch.signer_email = e
      }
      if (heeft('duration_type')) patch.duration_type = txt(body.duration_type, 50)
      const gewijzigd = Object.keys(patch).filter((k) => (oud as Record<string, unknown>)[k] !== patch[k])
      if (!gewijzigd.length) return NextResponse.json({ ok: true })
      const p = Object.fromEntries(gewijzigd.map((k) => [k, patch[k]]))
      for (let i = 0; i < 4; i++) {
        const { error } = await admin.from('contracts').update(p).eq('id', id)
        if (!error) break
        const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
        if (col && col in p) { delete p[col]; continue }
        throw new Error(error.message)
      }
      const oudW = Object.fromEntries(gewijzigd.map((k) => [k, (oud as Record<string, unknown>)[k] ?? null]))
      await logContractEvent(admin, id, 'fields_edited', { actor: user.email ?? user.id, meta: { veld: 'gegevens', oud: oudW, nieuw: p } })
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.gegevens', entityType: 'contract', entityId: id,
        summary: `Gegevens van "${oud.title}" aangepast (${gewijzigd.join(', ')})`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { oud: oudW, nieuw: p }, ip: m.ip, userAgent: m.userAgent,
      })
      try {
        revalidatePath('/admin/contracts'); revalidatePath(`/admin/contracts/${id}`)
        for (const c of new Set([oud.client_id, p.client_id as string | null | undefined])) if (c) revalidatePath(`/admin/clients/${c}`)
      } catch { }
      if ('client_id' in p) {
        try { await klantVolgtContract(admin, id, oud.client_id, p.client_id as string | null) } catch (e) {
          console.error('[contract] klant op de kaart:', id, e)
          return NextResponse.json({ error: 'Het contract is aangepast, maar de kaart in de Pipeline of het project volgde niet. Pas de klant daar ook aan.' }, { status: 500 })
        }
        return NextResponse.json({ ok: true, facturen: await facturenBijVorigeKlant(admin, id, p.client_id as string | null) })
      }
      return NextResponse.json({ ok: true })
    } else if (action === 'contract_type') {
      // Contracttype aanpassen vanaf het detailscherm. Leeg → 'Niet toegewezen',
      // zodat een contract nooit zonder type staat.
      const nieuw = typeVanContract(body.contract_type)
      const oud = rijOfFout(await admin.from('contracts').select('contract_type, title').eq('id', id).maybeSingle())
      const { error } = await admin.from('contracts').update({ contract_type: nieuw }).eq('id', id)
      if (error) {
        if (/Could not find the 'contract_type' column/i.test(error.message)) {
          return NextResponse.json({ error: 'Contracttype vereist een database-migratie (contract_type).' }, { status: 400 })
        }
        throw new Error(error.message)
      }
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.type_changed', entityType: 'contract', entityId: id,
        summary: `Contracttype van "${oud?.title ?? id}" gewijzigd naar "${nieuw}"`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { van: oud?.contract_type ?? null, naar: nieuw }, ip: m.ip, userAgent: m.userAgent,
      })
      try { revalidatePath('/admin/contracts'); revalidatePath(`/admin/contracts/${id}`) } catch { }
      return NextResponse.json({ ok: true, contract_type: nieuw })
    } else if (action === 'manueel_getekend') {
      // Buiten de app ondertekend (bv. per mail bevestigd): op getekend zetten,
      // met optionele notitie. Bewust GEEN archief/certificaat en GEEN
      // Legal-melding: er is in de app niets ondertekend om te certificeren.
      const oud = rijOfFout(await admin.from('contracts').select('*').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const nee = redenNietOpGetekend(oud.status)
      if (nee) return NextResponse.json({ error: nee }, { status: 409 })
      const vandaag = vandaagBrussel()
      const v = valideerOpGetekend(body, vandaag)
      if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 })
      const p: Record<string, unknown> = {
        status: 'signed', signed_at: signedAtVoor(v.datum, vandaag),
        ondertekening_wijze: MANUEEL, ondertekening_notitie: v.notitie, ondertekening_door: user.email ?? user.id,
        ondertekening_via: v.via ?? null, ...(v.bestelbon ? { bestelbon_nummer: v.bestelbon } : {}),
      }
      for (let i = 0; i < 4; i++) {
        // Enkel als de status nog is zoals net gelezen: tekende de klant intussen, dan blijft zijn handtekening staan.
        const { data: gezet, error } = await admin.from('contracts').update(p).eq('id', id).eq('status', oud.status).select('id')
        if (!error && !gezet?.length) return NextResponse.json({ error: STATUS_VERANDERD }, { status: 409 })
        if (!error) break
        const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
        // Zonder ondertekening_wijze zou het contract later een vals certificaat kunnen krijgen.
        if (col === 'ondertekening_wijze') return NextResponse.json({ error: 'Op getekend zetten vereist een database-migratie (ondertekening_wijze).' }, { status: 400 })
        if (col === 'bestelbon_nummer') return NextResponse.json({ error: 'Het bestelbonnummer bewaren vereist een database-migratie (bestelbon_nummer).' }, { status: 400 })
        if (col && col in p) { delete p[col]; continue }
        throw new Error(error.message)
      }
      await logContractEvent(admin, id, 'signed', { actor: user.email ?? user.id, meta: { wijze: MANUEEL, via: v.via ?? null, bestelbon: v.bestelbon ?? null, datum: v.datum, notitie: v.notitie, vorige_status: oud.status ?? null } })
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.manueel_getekend', entityType: 'contract', entityId: id,
        summary: `"${oud.title ?? id}" op getekend gezet (buiten de app, ${v.datum})${v.notitie ? `: ${v.notitie}` : ''}`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { datum: v.datum, notitie: v.notitie, vorige_status: oud.status ?? null }, ip: m.ip, userAgent: m.userAgent,
      })
      if (oud.client_id) try { revalidatePath(`/admin/clients/${oud.client_id}`) } catch { }
      waitUntil(planNaOndertekening(admin, id, user.email ?? null))
    } else if (action === 'bestelbon') {
      // Bestelbonnummer van het contract (ook achteraf). Gaat mee naar elke
      // factuur van dit contract die nog niet verstuurd is.
      const oud = rijOfFout(await admin.from('contracts').select('id, title, bestelbon_nummer').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const nieuw = normaliseerBestelbon(body.bestelbon_nummer)
      const vorig = (oud.bestelbon_nummer as string | null) ?? null
      // Eerst de facturen: lukt dat niet, dan staat het vorige nummer nog op het contract en zet een nieuwe poging ze allemaal juist.
      const { data: open, error: leesFout } = await admin.from('invoices').select('id, klant_referentie').eq('contract_id', id).eq('status', 'te_versturen')
      stopBijLeesfout({ error: leesFout })
      const teZetten = ((open ?? []) as { id: string; klant_referentie: string | null }[]).filter((f) => !f.klant_referentie || f.klant_referentie === vorig).map((f) => f.id)
      const { error: factuurFout } = teZetten.length ? await admin.from('invoices').update({ klant_referentie: nieuw }).in('id', teZetten) : { error: null }
      if (factuurFout) throw new Error(factuurFout.message)
      const { error } = await admin.from('contracts').update({ bestelbon_nummer: nieuw }).eq('id', id)
      if (error) throw new Error(/bestelbon_nummer/.test(error.message) ? 'Het bestelbonnummer bewaren vereist een database-migratie (bestelbon_nummer).' : error.message)
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.bestelbon', entityType: 'contract', entityId: id,
        summary: `Bestelbonnummer van "${oud.title ?? id}": ${nieuw ?? 'leeg'}${teZetten.length ? ` (op ${teZetten.length} factuur${teZetten.length === 1 ? '' : 'en'} gezet)` : ''}`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { oud: vorig, nieuw, facturen: teZetten }, ip: m.ip, userAgent: m.userAgent,
      })
      try { revalidatePath(`/admin/contracts/${id}`); revalidatePath('/admin/invoices') } catch { }
      return NextResponse.json({ ok: true, bestelbon_nummer: nieuw, facturen: teZetten.length })
    } else if (action === 'manueel_getekend_ongedaan') {
      // Enkel voor een contract dat handmatig op getekend gezet werd. Bijlagen blijven staan.
      const oud = rijOfFout(await admin.from('contracts').select('*').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      if (!isManueelGetekend(oud)) return NextResponse.json({ error: 'Enkel een contract dat handmatig op getekend gezet werd, kan zo teruggezet worden.' }, { status: 409 })
      // Wij tekenden al (tegenhandtekening): dan klopt het exemplaar met beide handtekeningen niet meer na terugzetten.
      if (oud.tegengetekend_op) return NextResponse.json({ error: 'NextGenMedia tekende dit contract al. Terugzetten kan niet meer.' }, { status: 409 })
      const ev = rijOfFout(await admin.from('contract_events').select('meta').eq('contract_id', id).eq('event_type', 'signed').order('created_at', { ascending: false }).limit(1).maybeSingle())
      const vorige = (ev?.meta as { wijze?: string; vorige_status?: string | null } | null)
      const status = statusNaOngedaan(vorige?.wijze === MANUEEL ? vorige.vorige_status : null, oud.sent_at)
      // Enkel zolang er niets veranderde: tekende een collega net namens ons, dan blijft het contract getekend.
      const { data: gezet, error } = await admin.from('contracts').update({ status, signed_at: null, ondertekening_wijze: null, ondertekening_notitie: null, ondertekening_door: null, ondertekening_via: null }).eq('id', id).eq('status', oud.status).is('tegengetekend_op', null).select('id')
      if (error) throw new Error(error.message)
      if (!gezet?.length) return NextResponse.json({ error: STATUS_VERANDERD }, { status: 409 })
      await logContractEvent(admin, id, 'manueel_getekend_ongedaan', { actor: user.email ?? user.id, meta: { status, notitie: oud.ondertekening_notitie ?? null } })
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.manueel_getekend_ongedaan', entityType: 'contract', entityId: id,
        summary: `"${oud.title ?? id}" niet langer op getekend (terug naar ${status})`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { status, notitie: oud.ondertekening_notitie ?? null, signed_at: oud.signed_at ?? null }, ip: m.ip, userAgent: m.userAgent,
      })
      if (oud.client_id) try { revalidatePath(`/admin/clients/${oud.client_id}`) } catch { }
    } else if (action === 'send') {
      const oud = rijOfFout(await admin.from('contracts').select('status, enkel_ons').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const k = canonicalStatus(oud.status)
      if (k === 'getekend') return NextResponse.json({ error: 'Dit contract is al getekend.' }, { status: 409 })
      if (k === 'template' || isNietDoorgegaan(oud.status) || oud.enkel_ons) return NextResponse.json({ error: 'Dit contract kan niet op verzonden gezet worden.' }, { status: 409 })
      const { data: rijen, error } = await admin
        .from('contracts')
        .update({ status: 'sent', sent_at: new Date().toISOString() })
        .eq('id', id)
        .not('status', 'in', NIET_NAAR_VERZONDEN)
        .select('id')
      if (error) throw new Error(error.message)
      if (!rijen?.length) return NextResponse.json({ error: STATUS_VERANDERD }, { status: 409 })
      try { await admin.from('contract_events').insert({ contract_id: id, event_type: 'sent' }) } catch { }
    } else if (action === 'cancel' || action === 'niet_geaccepteerd') {
      // Geannuleerd (wij) of niet geaccepteerd (de klant tekende niet). De
      // gekoppelde facturen blijven bestaan maar komen nooit bij "te factureren":
      // dat volgt uit de contractstatus (lib/facturen/contract-stand.ts).
      const oud = rijOfFout(await admin.from('contracts').select('id, title, status, client_id').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const k = canonicalStatus(oud.status)
      if (k === 'getekend') return NextResponse.json({ error: 'Een getekend contract annuleer je niet. Zet de looptijd op stopgezet.' }, { status: 409 })
      const nieuw = action === 'cancel' ? 'cancelled' : 'niet_geaccepteerd'
      if (canonicalStatus(nieuw) === k) return NextResponse.json({ error: 'Het contract staat al op deze status.' }, { status: 409 })
      const reden = typeof body.reden === 'string' && body.reden.trim() ? body.reden.trim().slice(0, 1000) : null
      const { data: gezet, error } = await admin.from('contracts').update({ status: nieuw }).eq('id', id).eq('status', oud.status).select('id')
      if (error) throw new Error(error.message)
      if (!gezet?.length) return NextResponse.json({ error: STATUS_VERANDERD }, { status: 409 })
      await logContractEvent(admin, id, action === 'cancel' ? 'cancelled' : 'niet_geaccepteerd', { actor: user.email ?? user.id, meta: { reden, vorige_status: oud.status ?? null } })
      const m = requestMeta(req)
      await logAudit({
        action: action === 'cancel' ? 'contract.geannuleerd' : 'contract.niet_geaccepteerd', entityType: 'contract', entityId: id,
        summary: `"${oud.title ?? id}" ${action === 'cancel' ? 'geannuleerd' : 'niet geaccepteerd door de klant'}${reden ? `: ${reden}` : ''}`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { reden, vorige_status: oud.status ?? null }, ip: m.ip, userAgent: m.userAgent,
      })
      try { revalidatePath('/admin/invoices'); if (oud.client_id) revalidatePath(`/admin/clients/${oud.client_id}`) } catch { }
    } else if (action === 'heropenen') {
      // Per ongeluk geannuleerd of de klant tekent toch: terug naar de status van ervoor.
      const oud = rijOfFout(await admin.from('contracts').select('id, title, status, sent_at, client_id').eq('id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
      const k = canonicalStatus(oud.status)
      if (k !== 'geannuleerd' && k !== 'niet_geaccepteerd') return NextResponse.json({ error: 'Enkel een geannuleerd of niet-geaccepteerd contract kan terug opengezet worden.' }, { status: 409 })
      const ev = rijOfFout(await admin.from('contract_events').select('meta').eq('contract_id', id).in('event_type', ['cancelled', 'niet_geaccepteerd']).order('created_at', { ascending: false }).limit(1).maybeSingle())
      const status = statusNaOngedaan((ev?.meta as { vorige_status?: string | null } | null)?.vorige_status, oud.sent_at)
      const { data: gezet, error } = await admin.from('contracts').update({ status }).eq('id', id).eq('status', oud.status).select('id')
      if (error) throw new Error(error.message)
      if (!gezet?.length) return NextResponse.json({ error: STATUS_VERANDERD }, { status: 409 })
      await logContractEvent(admin, id, 'heropend', { actor: user.email ?? user.id, meta: { van: oud.status ?? null, status } })
      const m = requestMeta(req)
      await logAudit({
        action: 'contract.heropend', entityType: 'contract', entityId: id,
        summary: `"${oud.title ?? id}" terug opengezet (${status})`,
        actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
        metadata: { van: oud.status ?? null, status }, ip: m.ip, userAgent: m.userAgent,
      })
      try { revalidatePath('/admin/invoices'); if (oud.client_id) revalidatePath(`/admin/clients/${oud.client_id}`) } catch { }
    } else {
      return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
    }

    // Invalidate caches so admin + portal contract pages refresh
    try {
      revalidatePath('/admin/contracts')
      revalidatePath(`/admin/contracts/${id}`)
      revalidatePath('/portal/contracts')
      revalidatePath('/portal')
    } catch { }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** Databasefout bij het verwijderen vertalen naar één leesbare Nederlandse zin. */
function verwijderFoutTekst(message: string): string {
  const m = message || ''
  const fk = m.match(/violates foreign key constraint "[^"]+" on table "([^"]+)"/i)
  if (fk) return `Verwijderen geblokkeerd door een gekoppeld record: ${fk[1]}. Koppel dat eerst los en probeer opnieuw.`
  if (/onveranderlijk/i.test(m)) return 'Het contractarchief is onveranderlijk en wordt niet mee verwijderd; het contract zelf kon niet gewist worden.'
  if (/permission denied/i.test(m)) return 'Geen rechten in de database om dit contract te verwijderen.'
  if (/(fetch failed|ECONNREFUSED|ETIMEDOUT|timeout)/i.test(m)) return 'De database was even niet bereikbaar. Probeer het opnieuw.'
  return safeMessage(new Error(m), 'contracts.DELETE')
}

/** Rijen die naar het contract verwijzen loskoppelen (contract_id → null). Tabel of kolom ontbreekt → 0. */
async function koppelLos(admin: ReturnType<typeof createAdminSupabaseClient>, tabel: string, contractId: string): Promise<number> {
  try {
    const { data, error } = await admin.from(tabel).update({ contract_id: null }).eq('contract_id', contractId).select('id')
    if (error) {
      // Kolom/tabel bestaat (nog) niet vóór migratie: niets te ontkoppelen.
      if (/does not exist|Could not find/i.test(error.message)) return 0
      throw new Error(error.message)
    }
    return (data ?? []).length
  } catch (e) {
    if (e instanceof Error && /does not exist|Could not find/i.test(e.message)) return 0
    throw e
  }
}

/**
 * DELETE — een contract definitief verwijderen.
 *  - Gekoppelde facturen (eenmalig + recurring), opdrachten en vestingcontracten
 *    worden NIET verwijderd maar losgekoppeld: ze blijven als losse records bestaan.
 *  - Het contractarchief (getekende PDF + certificaat) blijft onaangeroerd; het
 *    is onveranderlijk en overleeft het contract.
 *  - Gebeurtenissen, handtekeningen en factuurvoorstellen gaan mee (CASCADE),
 *    het facturatielog wordt expliciet opgeruimd.
 *  - Bestanden in de contracts-bucket: best-effort weg.
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const user = await requireAdmin()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Dit contract bestaat niet (meer).' }, { status: 404 })

    const admin = createAdminSupabaseClient()

    // Body eerst lezen (de stream kan maar één keer gelezen worden).
    const { force } = await req.json().catch(() => ({ force: false })) as { force?: boolean }

    const { data: contract, error: fetchError } = await admin.from('contracts').select('*').eq('id', id).maybeSingle()
    if (fetchError) throw new Error(fetchError.message)
    if (!contract) return NextResponse.json({ error: 'Dit contract bestaat niet (meer).' }, { status: 404 })
    const getekend = contract.status === 'signed' || contract.status === 'getekend'
    if (getekend && !force) {
      return NextResponse.json({ error: 'Dit contract is ondertekend. Bevestig expliciet dat het toch verwijderd mag worden.' }, { status: 409 })
    }

    // 1. Loskoppelen — niet vertrouwen op ON DELETE SET NULL.
    const [facturen, recurring, opdrachten, vesting] = await Promise.all([
      koppelLos(admin, 'invoices', id),
      koppelLos(admin, 'recurring_invoices', id),
      koppelLos(admin, 'opdrachten', id),
      koppelLos(admin, 'vesting_contracten', id),
    ])

    // 2. Facturatielog opruimen (geen FK, dus expliciet).
    try { await admin.from('contract_facturatie_log').delete().eq('contract_id', id) } catch { /* tabel kan ontbreken */ }

    // Bijlagen (bv. mailverkeer bij "op getekend zetten"): rijen gaan mee via CASCADE, de bestanden ruimen we hieronder op.
    let bijlagePaden: string[] = []
    try {
      const { data } = await admin.from('contract_bijlagen').select('pad').eq('contract_id', id)
      bijlagePaden = ((data ?? []) as { pad: string }[]).map((b) => b.pad)
    } catch { /* tabel kan ontbreken vóór migratie */ }

    // 3. Het contract zelf (CASCADE: contract_events, contract_signatures, contract_facturatie_opdrachten, contract_bijlagen).
    const { error } = await admin.from('contracts').delete().eq('id', id)
    if (error) return NextResponse.json({ error: verwijderFoutTekst(error.message) }, { status: 409 })

    // 4. Bestanden in de contracts-bucket — best-effort. Het archief blijft.
    const paths = [contract.pdf_path, contract.signed_pdf_path, contract.klant_getekend_pdf_path, `signed/${id}.pdf`, ...bijlagePaden].filter((p, i, a): p is string => !!p && a.indexOf(p) === i)
    if (paths.length > 0) {
      try { await admin.storage.from('contracts').remove(paths) } catch { }
    }

    // 5. Audit.
    const meta = requestMeta(req)
    await logAudit({
      action: 'contract.deleted', entityType: 'contract', entityId: id,
      summary: `Contract "${contract.title}" verwijderd${getekend ? ' (was getekend)' : ''}; losgekoppeld: ${facturen} facturen, ${recurring} recurring, ${opdrachten} opdrachten, ${vesting} vesting`,
      actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin',
      metadata: { titel: contract.title, status: contract.status, client_id: contract.client_id ?? null, losgekoppeld: { facturen, recurring, opdrachten, vesting }, archief_behouden: true },
      ip: meta.ip, userAgent: meta.userAgent,
    })

    // 6. Caches ongeldig maken zodat het contract meteen uit alle lijsten verdwijnt.
    try {
      revalidatePath('/admin/contracts')
      revalidatePath(`/admin/contracts/${id}`)
      revalidatePath('/admin/invoices')
      revalidatePath('/portal/contracts')
      revalidatePath('/portal')
      if (contract.client_id) revalidatePath(`/admin/clients/${contract.client_id}`)
    } catch { }

    return NextResponse.json({ ok: true, losgekoppeld: { facturen, recurring, opdrachten, vesting } })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: verwijderFoutTekst(msg) }, { status: 400 })
  }
}
