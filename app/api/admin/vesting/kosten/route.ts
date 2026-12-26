import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { logAudit, requestMeta } from '@/lib/audit'
import { controleerBewijsInvoer, controleerKostLijn, kostSoortLabel, somKosten } from '@/lib/vesting-akkoord'
import { BewijsFout, bewijsKolommen, verwerkBewijs } from '@/lib/vesting-bewijs-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Admin = ReturnType<typeof createAdminSupabaseClient>

/**
 * Directe kosten van een vestingcontract (hosting, onderaanneming,
 * advertentiebudget …). Ze gaan van de contractwaarde af voor Marco's deel
 * berekend wordt. De som staat ook in `vesting_contracten.uitgesloten_kosten`,
 * zodat de bestaande berekening en export ongewijzigd werken.
 */
type Lijn = { id: string; bedrag: number }

/** De kostenlijnen van een contract. Lukt dat niet, dan een fout: we lezen ze altijd vóór we iets bewaren. */
async function lijnenVan(admin: Admin, contractId: string): Promise<Lijn[]> {
  const { data, error } = await admin.from('vesting_kosten').select('id, bedrag').eq('vesting_contract_id', contractId)
  if (error) throw new Error(error.message)
  return ((data ?? []) as { id: string; bedrag: unknown }[]).map((r) => ({ id: r.id, bedrag: Number(r.bedrag) || 0 }))
}

/**
 * De som opnieuw op het contract zetten, na het bewaren. Lukt het herlezen dan niet, dan rekenen we met `nu`
 * (wat er vooraf stond plus de wijziging): nooit stil € 0, want dan staat Marco's deel te hoog. De lijn zelf is al
 * bewaard, dus geen fout maar een waarschuwing: anders voegt iemand dezelfde kost nog eens toe.
 */
async function zetSom(admin: Admin, contractId: string, nu: Lijn[]): Promise<{ som: number; waarschuwing?: string }> {
  const som = somKosten(await lijnenVan(admin, contractId).catch(() => nu))
  const zet = () => admin.from('vesting_contracten').update({ uitgesloten_kosten: som, updated_at: new Date().toISOString() }).eq('id', contractId)
  const { error } = await zet()
  if (error && (await zet()).error) return { som, waarschuwing: 'Bewaard, maar het totaal op het contract is nog niet bijgewerkt. Pas de kost over een minuut nog eens aan.' }
  return { som }
}

async function postMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const contractId = typeof b.vesting_contract_id === 'string' && UUID.test(b.vesting_contract_id) ? b.vesting_contract_id : null
    if (!contractId) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const c = controleerKostLijn(b)
    if ('fout' in c) return NextResponse.json({ error: c.fout }, { status: 400 })
    // De factuur mag later: het bedrag gaat meteen van de waarde af.
    const invoer = b.bewijs ? controleerBewijsInvoer(b.bewijs) : null
    if (b.bewijs && !invoer) return NextResponse.json({ error: 'Ongeldig document.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: contract, error: contractFout } = await admin.from('vesting_contracten').select('id, klant, nr').eq('id', contractId).maybeSingle()
    nietTeLezen(contractFout)
    if (!contract) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 404 })
    const voor = await lijnenVan(admin, contractId)
    const bewijs = invoer ? bewijsKolommen(await verwerkBewijs(admin, invoer)) : {}
    const { data: rij, error } = await admin.from('vesting_kosten').insert({ vesting_contract_id: contractId, ...c.lijn, ...bewijs, created_by_email: actor.email ?? null }).select('id').single()
    if (error) throw new Error(error.message)
    const { som, waarschuwing } = await zetSom(admin, contractId, [...voor, { id: (rij as { id: string }).id, bedrag: c.lijn.bedrag }])
    const meta = requestMeta(req)
    await logAudit({
      action: 'vesting.kost_toegevoegd', entityType: 'vesting_contract', entityId: contractId,
      summary: `Vesting ${(contract as { nr: string }).nr}: kost ${kostSoortLabel(c.lijn.soort)} €${c.lijn.bedrag} (totaal €${som})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true, id: (rij as { id: string }).id, som, waarschuwing })
  } catch (e) {
    if (e instanceof BewijsFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e, 'Bewaren mislukt') }, { status: 500 })
  }
}

async function deleteMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: lijn, error: lijnFout } = await admin.from('vesting_kosten').select('id, vesting_contract_id, soort, bedrag').eq('id', id).maybeSingle()
    nietTeLezen(lijnFout)
    if (!lijn) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
    const l = lijn as { vesting_contract_id: string; soort: string; bedrag: number }
    const voor = await lijnenVan(admin, l.vesting_contract_id)
    const { error } = await admin.from('vesting_kosten').delete().eq('id', id)
    if (error) throw new Error(error.message)
    const { som, waarschuwing } = await zetSom(admin, l.vesting_contract_id, voor.filter((x) => x.id !== id))
    const meta = requestMeta(req)
    await logAudit({
      action: 'vesting.kost_verwijderd', entityType: 'vesting_contract', entityId: l.vesting_contract_id,
      summary: `Vesting: kost ${kostSoortLabel(l.soort)} €${l.bedrag} verwijderd (totaal €${som})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true, som, waarschuwing })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'Verwijderen mislukt') }, { status: 500 })
  }
}

/** PATCH { id, updated_at, soort?, omschrijving?, bedrag?, verantwoording? }: een kost achteraf aanpassen (iedereen tekent daarna opnieuw). */
async function patchMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
    if (!id) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: oud, error: oudFout } = await admin.from('vesting_kosten').select('*').eq('id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
    const o = oud as { vesting_contract_id: string; soort: string; omschrijving: string | null; bedrag: number; verantwoording: string | null; updated_at?: string | null }
    const c = controleerKostLijn({
      soort: b.soort ?? o.soort, omschrijving: b.omschrijving ?? o.omschrijving ?? '', bedrag: b.bedrag ?? o.bedrag,
      verantwoording: b.verantwoording ?? o.verantwoording ?? '',
    })
    if ('fout' in c) return NextResponse.json({ error: c.fout }, { status: 400 })
    let extra: Record<string, unknown> = {}
    if (b.bewijs !== undefined) {
      const invoer = controleerBewijsInvoer(b.bewijs)
      if (!invoer) return NextResponse.json({ error: 'Ongeldig document.' }, { status: 400 })
      extra = bewijsKolommen(await verwerkBewijs(admin, invoer))
    }
    const voor = await lijnenVan(admin, o.vesting_contract_id)
    // Het venster stuurt alle velden mee: enkel bewaren als het toonde wat er nu staat (updated_at, leeg = nog nooit
    // aangepast). Factuur toevoegen stuurt geen cijfers mee: dat kan zolang er nog geen document bij staat.
    const metCijfers = [b.soort, b.omschrijving, b.bedrag, b.verantwoording].some((x) => x !== undefined)
    const gezien = metCijfers ? b.updated_at : o.updated_at
    let zet = admin.from('vesting_kosten').update({ ...c.lijn, ...extra, updated_at: new Date().toISOString() }).eq('id', id)
    zet = typeof gezien === 'string' ? zet.eq('updated_at', gezien) : zet.is('updated_at', null)
    if (!metCijfers) zet = zet.is('bewijs_pad', null)
    const { data: bewaard, error } = await zet.select('id')
    if (error) throw new Error(error.message)
    if (!(bewaard ?? []).length) return NextResponse.json({ error: 'Dit werd intussen aangepast. Herlaad de pagina.' }, { status: 409 })
    const { som, waarschuwing } = await zetSom(admin, o.vesting_contract_id, voor.map((x) => (x.id === id ? { id, bedrag: c.lijn.bedrag } : x)))
    const meta = requestMeta(req)
    await logAudit({
      action: 'vesting.kost_aangepast', entityType: 'vesting_contract', entityId: o.vesting_contract_id,
      summary: `Vesting: kost ${kostSoortLabel(c.lijn.soort)} €${o.bedrag} → €${c.lijn.bedrag} (totaal €${som})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true, som, waarschuwing })
  } catch (e) {
    if (e instanceof BewijsFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e, 'Bewaren mislukt') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['vesting'], postMetAkkoord)
export const PATCH = metAkkoordTaken(['vesting'], patchMetAkkoord)
export const DELETE = metAkkoordTaken(['vesting'], deleteMetAkkoord)
