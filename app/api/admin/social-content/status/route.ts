import { naContentWijziging } from '@/lib/content/agenda-sync-server'
import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { NextRequest, NextResponse } from 'next/server'
import { logContentActiviteit } from '@/lib/content/kalender-beheer-server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { mediaOfFout } from '@/lib/content/stil-akkoord-server'
import { extraRondeOpen } from '@/lib/contentplanning/kwartaal'
import { waitUntil } from '@vercel/functions'
import { planRonde } from '@/lib/content/metricool-plannen-server'
import { contentControle, contentMaandenControle } from '@/lib/team/nakijken-server'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (data?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const admin = createAdminSupabaseClient()
    const { id, status, actie } = await req.json()

    // Een aanpassingsronde boven het aantal dat inbegrepen is: het team bevestigt dat we ze doen.
    if (actie === 'ronde_bevestigen') {
      const { data: rij, error } = await admin.from('social_content_items')
        .update({ extra_ronde_bevestigd_op: new Date().toISOString(), extra_ronde_bevestigd_door: user.email ?? null })
        .eq('id', String(id ?? '')).eq('status', 'changes_requested').select('id, client_id, rondes').maybeSingle()
      if (error) throw new Error(error.message)
      if (!rij) return NextResponse.json({ error: 'Dit item wacht niet (meer) op een bevestiging.' }, { status: 409 })
      await logContentActiviteit(admin, { item_id: rij.id, client_id: rij.client_id, door: user.email ?? null, rol: 'nextgenmedia', actie: `bevestigde aanpassingsronde ${rij.rondes}`, details: { ronde: rij.rondes } })
      return NextResponse.json({ ok: true, extra_ronde_bevestigd_op: new Date().toISOString() })
    }

    // Terug naar de klant met een ronde die nog niet bevestigd is: eerst bevestigen.
    if (status === 'ready_for_review') {
      const oud = rijOfFout(await admin.from('social_content_items').select('status, rondes, reviewed_at, extra_ronde_bevestigd_op').eq('id', String(id ?? '')).maybeSingle())
      const max = (await mediaOfFout(admin)).rondes
      if (oud && extraRondeOpen(oud, max)) return NextResponse.json({ error: `Dit is aanpassingsronde ${oud.rondes}. Er zitten er ${max} in per post: bevestig eerst dat we deze ronde doen.`, bevestigen: true }, { status: 409 })
      // De eerste keren nakijken (versie 3, fase 4): per klant en maand ter controle.
      const controle = await contentControle(admin, user.id, String(id ?? ''))
      if (controle) return NextResponse.json(controle.body, { status: controle.status })
    }

    // Meteen goedkeuren of inplannen vanaf een concept zet de post in Metricool klaar zonder dat iemand ze zag:
    // ook dan de eerste keren nakijken. Enkel wat al bij de klant lag of goedgekeurd was, is nagekeken.
    if ((status === 'approved' || status === 'scheduled') && data?.role !== 'admin') {
      const { data: oud, error: leesFout } = await admin.from('social_content_items').select('status, client_id, planned_date').eq('id', String(id ?? '')).maybeSingle()
      if (leesFout) throw new Error(leesFout.message)
      if (oud?.client_id && oud.planned_date && !['ready_for_review', 'approved', 'scheduled'].includes(oud.status)) {
        const controle = await contentMaandenControle(admin, user.id, oud.client_id, [String(oud.planned_date).slice(0, 7)])
        if (controle) return NextResponse.json(controle.body, { status: controle.status })
      }
    }

    // Een mens kiest de status: het label "geen reactie" hoort er dan niet meer bij.
    const patch: Record<string, unknown> = { status, stil_goedgekeurd_op: null }
    if (status === 'published') patch.published_at = new Date().toISOString()
    const { data: rij, error } = await admin.from('social_content_items').update(patch).eq('id', id).select('id, client_id, status, goedkeuring_deadline, stil_goedgekeurd_op, rondes').maybeSingle()
    if (error) throw new Error(error.message)
    if (!rij) return NextResponse.json({ error: 'Item niet gevonden.' }, { status: 404 })
    const LABEL: Record<string, string> = { draft: 'Concept', ready_for_review: 'naar de klant gestuurd', approved: 'Goedgekeurd', changes_requested: 'Aanpassing gevraagd', scheduled: 'ingepland', published: 'als gepubliceerd gemarkeerd' }
    await logContentActiviteit(admin, { item_id: rij.id, client_id: rij.client_id, door: user.email ?? null, rol: 'nextgenmedia', actie: status === 'published' || status === 'scheduled' || status === 'ready_for_review' ? String(LABEL[status]) : `status: ${LABEL[status] ?? status}`, details: { naar: status } })

    try {
      revalidatePath('/admin/services/social-media')
      revalidatePath('/portal/social-media')
      revalidatePath('/portal')
    } catch { }

    // De stand in Metricool volgt de status (goedgekeurd = inplannen, terug naar concept = terugzetten).
    waitUntil(planRonde(admin, { itemIds: [String(id)], vanzelf: true }).catch((e) => console.error('[metricool:plannen]', e)))
    naContentWijziging(admin, rij.client_id)
    return NextResponse.json({ ok: true, item: { status: rij.status, goedkeuring_deadline: rij.goedkeuring_deadline, stil_goedgekeurd_op: rij.stil_goedgekeurd_op, rondes: rij.rondes } })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
