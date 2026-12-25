import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { alleRijen } from '@/lib/alle-rijen'
import { logAudit, requestMeta } from '@/lib/audit'
import { akkoordVan, laadVestingData } from '@/lib/vesting-data-server'
import { zorgVoorCertificaat } from '@/lib/vesting-certificaat-server'
import { VENNOOT_NAAM, beschrijfAkkoord, controleerHandtekening, isLaatsteTekenaar, isOnderwerp, vennootVan, type Akkoord } from '@/lib/vesting-akkoord'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Tekenen voor een vestingcontract, een WAM-contract, een inkomst of een kost. Enkel Marco, Bram
 * en Chiara, elk met het eigen account. De server rekent de cijfers opnieuw uit
 * en weigert als ze niet meer gelijk zijn aan wat de vennoot op het scherm zag:
 * zo hoort een handtekening altijd bij exact die cijfers. Handtekeningen worden
 * nooit gewijzigd of verwijderd (getekend is getekend).
 */
async function postMetAkkoord(req: NextRequest) {
  const actor = await requireAdmin()
  if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as { onderwerp?: unknown; onderwerp_id?: unknown; inhoud_tekst?: unknown; handtekening?: unknown }
    const onderwerp = isOnderwerp(b.onderwerp) ? b.onderwerp : null
    const id = typeof b.onderwerp_id === 'string' && UUID.test(b.onderwerp_id) ? b.onderwerp_id : null
    const gezien = typeof b.inhoud_tekst === 'string' ? b.inhoud_tekst : null
    const handtekening = controleerHandtekening(b.handtekening)
    if (!onderwerp || !id || !gezien) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    if (!handtekening) return NextResponse.json({ error: 'Zet eerst je handtekening in het vak.' }, { status: 400 })

    const admin = createAdminSupabaseClient()
    const data = await laadVestingData(admin, { streng: true })
    const vennoot = vennootVan(actor.id, data.vennoten)
    if (!vennoot) return NextResponse.json({ error: 'Enkel Marco, Bram en Chiara tekenen, elk met het eigen account.' }, { status: 403 })

    const info = akkoordVan(data, onderwerp, id)
    if (!info) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
    if (info.tekst !== gezien) return NextResponse.json({ error: 'De cijfers zijn intussen gewijzigd. Kijk ze opnieuw na en teken dan.', gewijzigd: true }, { status: 409 })
    if (info.stand.per[vennoot].stand === 'getekend') return NextResponse.json({ ok: true, al: true })

    const meta = requestMeta(req)
    const naam = String((actor.user_metadata as { full_name?: unknown } | undefined)?.full_name ?? '').trim() || data.vennoten[vennoot].naam
    const { error } = await admin.from('vesting_handtekeningen').insert({
      onderwerp, onderwerp_id: id, vennoot, user_id: actor.id, naam, email: actor.email ?? null,
      inhoud: info.inhoud, inhoud_tekst: info.tekst, handtekening,
      ip: meta.ip ?? null, user_agent: meta.userAgent ?? null,
    })
    if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message)

    await logAudit({
      action: 'vesting.getekend', entityType: onderwerp === 'contract' ? 'vesting_contract' : onderwerp === 'wam' ? 'vesting_wam' : 'vesting_registratie', entityId: id,
      summary: `Vesting: ${VENNOOT_NAAM[vennoot]} tekende · ${beschrijfAkkoord(info.inhoud)}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
      metadata: { vennoot, inhoud: info.inhoud },
    })
    // Was dit de derde handtekening? Dan het certificaat maken en één keer naar legal@ mailen.
    // Pas na het bewaren gekeken, want twee vennoten kunnen tegelijk tekenen; enkel wie het laatst tekende, maakt het.
    let certificaat: { nummer: string; mail_status: string } | null = null
    try {
      const { data: nu } = await admin.from('vesting_handtekeningen').select('vennoot, getekend_op').eq('onderwerp', onderwerp).eq('onderwerp_id', id).eq('inhoud_tekst', info.tekst)
      if (isLaatsteTekenaar((nu ?? []) as { vennoot: string; getekend_op: string }[], vennoot)) {
        const na = await laadVestingData(admin, { streng: true })
        const rij = await zorgVoorCertificaat(admin, na, onderwerp, id, { mail: true })
        if (rij) certificaat = { nummer: rij.nummer, mail_status: rij.mail_status }
      }
    } catch (e) {
      console.error('[vesting] certificaat na ondertekening mislukt', e instanceof Error ? e.message : e)
    }
    revalidatePath('/admin/vesting')
    return NextResponse.json({ ok: true, certificaat })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'Tekenen mislukt') }, { status: 500 })
  }
}

/**
 * GET ?onderwerp=&id=   — alle handtekeningen van één kaart, met de afbeelding (alle versies).
 * GET ?register=1       — het volledige register (zonder afbeeldingen), nieuwste eerst.
 * GET ?handtekening=<id> — één handtekening met afbeelding.
 */
export async function GET(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const sp = req.nextUrl.searchParams
    const admin = createAdminSupabaseClient()

    if (sp.get('register') === '1') {
      const data = await alleRijen<{ inhoud: Akkoord }>((a, b) => admin.from('vesting_handtekeningen')
        .select('id, onderwerp, onderwerp_id, vennoot, naam, email, getekend_op, inhoud, ip')
        .order('getekend_op', { ascending: false }).order('id').range(a, b))
      const rijen = data.map((h) => ({ ...h, beschrijving: beschrijfAkkoord(h.inhoud) }))
      return NextResponse.json({ handtekeningen: rijen })
    }

    const een = sp.get('handtekening') ?? ''
    if (een) {
      if (!UUID.test(een)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
      const { data, error: leesFout } = await admin.from('vesting_handtekeningen').select('id, vennoot, naam, email, getekend_op, handtekening').eq('id', een).maybeSingle()
      nietTeLezen(leesFout)
      if (!data) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
      return NextResponse.json({ handtekening: data })
    }

    const onderwerp = sp.get('onderwerp')
    const id = sp.get('id') ?? ''
    if (!isOnderwerp(onderwerp) || !UUID.test(id)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
    const { data, error } = await admin.from('vesting_handtekeningen')
      .select('id, vennoot, naam, email, getekend_op, inhoud_tekst, inhoud, handtekening')
      .eq('onderwerp', onderwerp).eq('onderwerp_id', id).order('getekend_op', { ascending: false })
    if (error) throw new Error(error.message)
    const rijen = ((data ?? []) as { inhoud: Akkoord }[]).map((h) => ({ ...h, beschrijving: beschrijfAkkoord(h.inhoud) }))
    return NextResponse.json({ handtekeningen: rijen })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'Laden mislukt') }, { status: 500 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['vesting'], postMetAkkoord)
