import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { leesMedia, zetStilAkkoord } from '@/lib/content/stil-akkoord-server'
import { MEDIA_PAKKET_KEYS } from '@/lib/werking/instellingen'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i
const OPTIES = ['community_management'] as const

/**
 * Social media van één klant (nieuwe werking fase 7): pakket, opties, start van
 * de kwartaalcyclus en stil akkoord. Lezen met content of klanten; aanpassen met
 * het recht aanpassen op een van beide.
 */
async function mag(actie: 'bekijken' | 'aanpassen') {
  return (await magIk('content', actie)) ?? (await magIk('clients', actie))
}

export async function GET(req: NextRequest) {
  try {
    const p = await mag('bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('client_id') ?? ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Onbekende klant' }, { status: 400 })
    if (!(await magKlantZien(p.userId, id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [{ data: k }, media, { data: svc }, { data: termijnen }] = await Promise.all([
      admin.from('clients').select('media_pakket, media_opties, media_start, media_start_bron, stil_akkoord, stil_akkoord_sinds').eq('id', id).maybeSingle(),
      leesMedia(admin),
      admin.from('client_services').select('active').eq('client_id', id).eq('service_slug', 'social-media').maybeSingle(),
      admin.from('content_goedkeuring_deadlines').select('maanden, deadline').eq('client_id', id).eq('status', 'open'),
    ])
    if (!k) return NextResponse.json({ error: 'Onbekende klant' }, { status: 404 })
    return NextResponse.json({
      klant: { ...k, media_opties: Array.isArray(k.media_opties) ? k.media_opties : [] },
      socialActief: !!svc?.active,
      termijnen: termijnen ?? [],
      instellingen: { pakketten: media.pakketten, community_management: media.community_management, goedkeuring_dagen: media.goedkeuring_dagen, rondes: media.rondes },
      kanAanpassen: !!(await mag('aanpassen')),
    })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}

export async function POST(req: NextRequest) {
  try {
    const p = await mag('aanpassen')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const id = String(b.client_id ?? '')
    if (!UUID.test(id)) return NextResponse.json({ error: 'Onbekende klant' }, { status: 400 })
    if (!(await magKlantZien(p.userId, id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()

    if (b.actie === 'stil_akkoord') {
      const aan = b.aan === true
      const r = await zetStilAkkoord(admin, id, aan)
      await logAudit({ action: 'content.stil_akkoord_instelling', entityType: 'client', entityId: id, summary: aan ? `Stil akkoord aan${r.nieuweDeadlines ? ` (${r.nieuweDeadlines} post(s) kregen een deadline vanaf vandaag)` : ''}` : 'Stil akkoord uit', actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
      return NextResponse.json({ ok: true, ...r })
    }

    if (b.actie === 'gegevens') {
      // Wat niet meekomt, blijft zoals het bewaard is.
      const oud = rijOfFout(await admin.from('clients').select('media_pakket, media_opties, media_start, media_start_bron').eq('id', id).maybeSingle())
      const v: Record<string, unknown> = { ...oud, ...b }
      const pakket = v.media_pakket == null || v.media_pakket === '' ? null : String(v.media_pakket)
      if (pakket && !(MEDIA_PAKKET_KEYS as readonly string[]).includes(pakket)) return NextResponse.json({ error: 'Onbekend pakket' }, { status: 400 })
      const opties = Array.isArray(v.media_opties) ? [...new Set((v.media_opties as unknown[]).map(String).filter((o) => (OPTIES as readonly string[]).includes(o)))] : []
      const start = v.media_start == null || v.media_start === '' ? null : String(v.media_start)
      if (start && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(Date.parse(`${start}T12:00:00Z`)))) return NextResponse.json({ error: 'Kies een geldige startdatum.' }, { status: 400 })
      const bron = start === (oud?.media_start ?? null) ? oud?.media_start_bron ?? null : start ? 'hand' : null
      const { error } = await admin.from('clients').update({ media_pakket: pakket, media_opties: opties, media_start: start, media_start_bron: bron }).eq('id', id)
      if (error) throw new Error(error.message)
      await logAudit({ action: 'content.media_klant', entityType: 'client', entityId: id, summary: `Social media: pakket ${pakket ?? 'geen'}, ${opties.length ? opties.join(', ') : 'geen opties'}, start ${start ?? 'geen'}`, actorUserId: p.userId, actorEmail: p.email, ...requestMeta(req) })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (e) { return NextResponse.json({ error: safeMessage(e) }, { status: 400 }) }
}
