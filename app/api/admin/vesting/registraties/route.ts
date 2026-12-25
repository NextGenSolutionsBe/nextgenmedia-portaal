import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { controleerBewijsInvoer, controleerRegistratie, naarRegistratie } from '@/lib/vesting-akkoord'
import { BewijsFout, bewijsKolommen, verwerkBewijs } from '@/lib/vesting-bewijs-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const eur = (n: number) => `€${n.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}`

/**
 * Inkomsten (via WAM of een andere weg) en algemene kosten registreren, altijd
 * met een verantwoording. Aanpassen kan altijd (bv. een factuur die achteraf
 * lager uitviel); daarna tekenen Marco, Bram en Chiara opnieuw. Verwijderen
 * bestaat niet: schrappen telt voor €0 en ook dat wordt getekend.
 */
async function postMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const c = controleerRegistratie(b, true)
    if ('fout' in c) return NextResponse.json({ error: c.fout }, { status: 400 })
    // Het contract of de factuur mag later: het bedrag telt meteen mee, het document voeg je toe zodra je het hebt.
    const invoer = b.bewijs ? controleerBewijsInvoer(b.bewijs) : null
    if (b.bewijs && !invoer) return NextResponse.json({ error: 'Ongeldig document.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const bewijs = invoer ? bewijsKolommen(await verwerkBewijs(admin, invoer)) : {}
    const nu = new Date().toISOString()
    const { data, error } = await admin.from('vesting_registraties')
      .insert({ ...c.rij, ...bewijs, created_by_email: actor.email ?? null, updated_at: nu, updated_by_email: actor.email ?? null })
      .select('*').single()
    if (error) throw new Error(error.message)
    const r = naarRegistratie(data as Record<string, unknown>)
    const meta = requestMeta(req)
    await logAudit({
      action: `vesting.${r.soort}_geregistreerd`, entityType: 'vesting_registratie', entityId: r.id,
      summary: `Vesting: ${r.soort} ${r.omschrijving} ${eur(r.bedrag)} geregistreerd`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
      metadata: { registratie: r },
    })
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true, id: r.id })
  } catch (e) {
    if (e instanceof BewijsFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e, 'Bewaren mislukt') }, { status: 500 })
  }
}

/** PATCH { id, updated_at, ...velden } of { id, actie: 'schrappen' | 'herstellen' }. */
async function patchMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
    if (!id) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: oud, error: oudFout } = await admin.from('vesting_registraties').select('*').eq('id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
    const voor = naarRegistratie(oud as Record<string, unknown>)
    const nu = new Date().toISOString()

    let wijziging: Record<string, unknown>, metCijfers = false
    if (b.actie === 'schrappen') wijziging = { geschrapt_op: nu, geschrapt_door: actor.email ?? null }
    else if (b.actie === 'herstellen') wijziging = { geschrapt_op: null, geschrapt_door: null }
    else {
      const { soort: _soort, bewijs: nieuwBewijs, ...rest } = b
      void _soort
      const c = controleerRegistratie(rest, false)
      if ('fout' in c) return NextResponse.json({ error: c.fout }, { status: 400 })
      wijziging = c.rij
      metCijfers = Object.keys(c.rij).length > 0
      if (nieuwBewijs !== undefined) {
        const invoer = controleerBewijsInvoer(nieuwBewijs)
        if (!invoer) return NextResponse.json({ error: 'Ongeldig document.' }, { status: 400 })
        wijziging = { ...wijziging, ...bewijsKolommen(await verwerkBewijs(admin, invoer)) }
      }
      if (!Object.keys(wijziging).length) return NextResponse.json({ ok: true })
    }
    // Het venster stuurt alle velden mee: enkel bewaren als het toonde wat er nu staat (updated_at). Factuur toevoegen stuurt
    // geen cijfers mee: dat kan zolang er nog geen document bij staat.
    let zet = admin.from('vesting_registraties').update({ ...wijziging, updated_at: nu, updated_by_email: actor.email ?? null }).eq('id', id)
    if (metCijfers) zet = typeof b.updated_at === 'string' ? zet.eq('updated_at', b.updated_at) : zet.is('updated_at', null)
    else if (wijziging.bewijs_pad) zet = zet.is('bewijs_pad', null)
    const { data, error } = await zet.select('*').maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ error: 'Dit werd intussen aangepast. Herlaad de pagina.' }, { status: 409 })
    const na = naarRegistratie(data as Record<string, unknown>)
    const meta = requestMeta(req)
    const wat = b.actie === 'schrappen' ? 'geschrapt' : b.actie === 'herstellen' ? 'teruggezet' : `aangepast${voor.bedrag !== na.bedrag ? ` (${eur(voor.bedrag)} → ${eur(na.bedrag)})` : ''}${voor.bewijs?.sha256 !== na.bewijs?.sha256 ? ' (nieuw document)' : ''}`
    await logAudit({
      action: `vesting.registratie_${b.actie === 'schrappen' ? 'geschrapt' : b.actie === 'herstellen' ? 'hersteld' : 'aangepast'}`, entityType: 'vesting_registratie', entityId: id,
      summary: `Vesting: ${na.soort} ${na.omschrijving} ${wat}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
      metadata: { voor, na },
    })
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof BewijsFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e, 'Bewaren mislukt') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['vesting'], postMetAkkoord)
export const PATCH = metAkkoordTaken(['vesting'], patchMetAkkoord)
