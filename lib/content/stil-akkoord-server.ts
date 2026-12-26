import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { lijstOfFout, nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { leesWerking, type MediaInstellingen } from '@/lib/werking/instellingen'
import { effectieveDeadline, goedkeuringDeadline, magStilGoedkeuren, extraRondeOpen, STIL_LABEL } from '@/lib/contentplanning/kwartaal'
import { maandBereik, maandenTekst, vandaagBrussel } from './deadline-model'
import { logContentActiviteit } from './kalender-beheer-server'

/**
 * Goedkeuring van posts (nieuwe werking fase 7).
 *
 * Elke post die ter goedkeuring gaat, krijgt een deadline (databanktrigger
 * `social_content_goedkeuring_stempel`: vandaag + de termijn uit Instellingen →
 * Werking → Media). Een open termijn van "Goedkeuring aanvragen" voor die maand
 * gaat voor. Staat **stil akkoord** aan bij de klant (`clients.stil_akkoord`,
 * standaard uit), dan krijgt wat na de deadline nog op de klant wacht de status
 * "Goedgekeurd (geen reactie)", met een regel in de tijdlijn. Nooit met
 * terugwerkende kracht: enkel deadlines vanaf de dag dat het aan ging.
 * Zonder stil akkoord blijft alles zoals het was: wij keuren met de hand goed.
 */

export async function leesMedia(admin: SupabaseClient): Promise<MediaInstellingen> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  return leesWerking(data?.value).media
}

/** Voor wie met de instelling iets bewaart of weigert (termijn, rondes, pakket): niet te lezen is een fout, geen beginwaarde. */
export async function mediaOfFout(admin: SupabaseClient): Promise<MediaInstellingen> {
  return leesWerking(rijOfFout(await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle())?.value).media
}

type Termijn = { id: string; client_id: string; maanden: string[]; deadline: string }
type Post = { id: string; client_id: string; planned_date: string | null; status: string; goedkeuring_deadline: string | null }

/** Open termijnen ("Goedkeuring aanvragen") per klant. */
async function openTermijnen(admin: SupabaseClient, klantIds: string[]): Promise<Map<string, Termijn[]>> {
  const uit = new Map<string, Termijn[]>()
  if (!klantIds.length) return uit
  const { data, error } = await admin.from('content_goedkeuring_deadlines').select('id, client_id, maanden, deadline').eq('status', 'open').in('client_id', klantIds)
  if (error) throw new Error(error.message) // zonder de termijn uit de mail keuren we niets stil goed
  for (const t of (data ?? []) as Termijn[]) uit.set(t.client_id, [...(uit.get(t.client_id) ?? []), t])
  return uit
}

/** De deadline die de klant ziet, per post (voor de klantapp en de admin). */
export async function deadlinesVoorKlant(admin: SupabaseClient, clientId: string, posts: { id: string; planned_date: string | null; goedkeuring_deadline?: string | null }[]): Promise<Map<string, string | null>> {
  const t = (await openTermijnen(admin, [clientId])).get(clientId) ?? []
  return new Map(posts.map((p) => [p.id, effectieveDeadline({ planned_date: p.planned_date, goedkeuring_deadline: p.goedkeuring_deadline ?? null }, t)]))
}

/**
 * De dagelijkse ronde (pg_cron `media-stil-akkoord` → /api/cron/media). Enkel
 * klanten met stil akkoord. Eerst de termijnen van "Goedkeuring aanvragen" die
 * voorbij zijn (zoals "Alles goedkeuren", maar met de status zonder reactie),
 * daarna de posts met een eigen deadline. Voorwaardelijk op de status: wat de
 * klant intussen goedkeurde of afkeurde, blijft staan.
 */
export async function stilAkkoordRonde(admin: SupabaseClient): Promise<{ klanten: number; goedgekeurd: number; termijnen: number }> {
  const { data: kl, error: klFout } = await admin.from('clients').select('id, company_name, stil_akkoord_sinds').eq('stil_akkoord', true).limit(1000)
  if (klFout) throw new Error(klFout.message)
  const klanten = (kl ?? []) as { id: string; company_name: string | null; stil_akkoord_sinds: string | null }[]
  if (!klanten.length) return { klanten: 0, goedgekeurd: 0, termijnen: 0 }
  const vandaag = vandaagBrussel()
  const nu = new Date().toISOString()
  const termijnen = await openTermijnen(admin, klanten.map((k) => k.id))
  let goedgekeurd = 0, afgerond = 0

  const keurGoed = async (k: (typeof klanten)[number], ids: string[], deadline: string) => {
    if (!ids.length) return 0
    const { data, error } = await admin.from('social_content_items')
      .update({ status: 'approved', reviewed_at: nu, stil_goedgekeurd_op: nu })
      .in('id', ids).eq('client_id', k.id).eq('status', 'ready_for_review').select('id')
    if (error) throw new Error(error.message)
    const rijen = (data ?? []) as { id: string }[]
    for (const r of rijen) await logContentActiviteit(admin, { item_id: r.id, client_id: k.id, door: null, rol: 'nextgenmedia', actie: `status: ${STIL_LABEL}`, details: { van: 'ready_for_review', naar: 'approved', stil: true, deadline } })
    return rijen.length
  }

  for (const k of klanten) {
    const sinds = k.stil_akkoord_sinds
    const eigen = termijnen.get(k.id) ?? []
    // 1. Termijnen van "Goedkeuring aanvragen" die voorbij zijn.
    for (const t of eigen) {
      if (!magStilGoedkeuren({ status: 'x', goedkeuring_deadline: t.deadline }, true, vandaag, 'x', sinds)) continue
      const { data: nogOpen } = await admin.from('content_goedkeuring_deadlines').update({ updated_at: nu }).eq('id', t.id).eq('status', 'open').select('id')
      if (!nogOpen?.length) continue
      let n = 0
      try {
        for (const m of t.maanden) {
          const b = maandBereik(m)
          const { data: ids, error } = await admin.from('social_content_items').select('id').eq('client_id', k.id).eq('status', 'ready_for_review').gte('planned_date', b.van).lt('planned_date', b.tot)
          if (error) throw new Error(error.message)
          n += await keurGoed(k, ((ids ?? []) as { id: string }[]).map((x) => x.id), t.deadline)
        }
        const { error } = await admin.from('content_goedkeuring_deadlines').update({ status: 'afgerond', afgerond_op: nu, auto_goedgekeurd: n, updated_at: nu }).eq('id', t.id).eq('status', 'open')
        if (error) throw new Error(error.message)
      } catch (e) {
        // Niet alles gelukt: de termijn staat nog open, dus de volgende ronde doet de rest.
        console.error('[stil-akkoord]', e)
        goedgekeurd += n
        continue
      }
      await logAudit({ action: 'content.stil_akkoord', entityType: 'client', entityId: k.id, summary: `${STIL_LABEL}: ${n} item(s) van ${maandenTekst(t.maanden)} (deadline ${t.deadline.split('-').reverse().join('/')})`, metadata: { deadline_id: t.id, maanden: t.maanden, aantal: n } })
      goedgekeurd += n; afgerond++
    }
    // 2. Posts met een eigen deadline, buiten een open termijn.
    const open = eigen.filter((t) => !magStilGoedkeuren({ status: 'x', goedkeuring_deadline: t.deadline }, true, vandaag, 'x', sinds))
    const { data: posts } = await admin.from('social_content_items').select('id, client_id, planned_date, status, goedkeuring_deadline')
      .eq('client_id', k.id).eq('status', 'ready_for_review').lt('goedkeuring_deadline', vandaag).limit(500)
    const teDoen = ((posts ?? []) as Post[]).filter((p) => magStilGoedkeuren({ status: p.status, goedkeuring_deadline: effectieveDeadline(p, open) }, true, vandaag, 'ready_for_review', sinds))
    const n = await keurGoed(k, teDoen.map((p) => p.id), vandaag).catch((e) => { console.error('[stil-akkoord]', e); return 0 }) // morgen opnieuw
    if (n) await logAudit({ action: 'content.stil_akkoord', entityType: 'client', entityId: k.id, summary: `${STIL_LABEL}: ${n} item(s) na de deadline`, metadata: { aantal: n } })
    goedgekeurd += n
  }
  return { klanten: klanten.length, goedgekeurd, termijnen: afgerond }
}

/**
 * Stil akkoord aan of uit voor één klant. Aanzetten geeft de posts die al op de
 * klant wachten en nog geen deadline hebben er één vanaf vandaag: niemand wordt
 * verrast door een deadline die al voorbij is.
 */
export async function zetStilAkkoord(admin: SupabaseClient, clientId: string, aan: boolean): Promise<{ sinds: string | null; nieuweDeadlines: number }> {
  const { data: oud, error: oudFout } = await admin.from('clients').select('stil_akkoord, stil_akkoord_sinds').eq('id', clientId).maybeSingle()
  nietTeLezen(oudFout)
  if (!oud) throw new Error('Onbekende klant.')
  const sinds = aan ? (oud.stil_akkoord ? oud.stil_akkoord_sinds ?? new Date().toISOString() : new Date().toISOString()) : null
  // Eerst de deadlines, dan pas aan: anders bleven die posts voorgoed zonder.
  let nieuweDeadlines = 0
  if (aan && !oud.stil_akkoord) {
    const dagen = (await mediaOfFout(admin)).goedkeuring_dagen
    const nu = new Date().toISOString()
    const { data, error: deadlineFout } = await admin.from('social_content_items')
      .update({ ter_goedkeuring_op: nu, goedkeuring_deadline: goedkeuringDeadline(vandaagBrussel(), dagen) })
      .eq('client_id', clientId).eq('status', 'ready_for_review').is('goedkeuring_deadline', null).select('id')
    if (deadlineFout) throw new Error(deadlineFout.message)
    nieuweDeadlines = data?.length ?? 0
  }
  const { error } = await admin.from('clients').update({ stil_akkoord: aan, stil_akkoord_sinds: sinds }).eq('id', clientId)
  if (error) throw new Error(error.message)
  return { sinds, nieuweDeadlines }
}

/** Gevraagde aanpassingen boven het aantal rondes die nog op een bevestiging van het team wachten (belletje). */
export async function extraRondesOpen(admin: SupabaseClient): Promise<{ id: string; client_id: string; title: string; rondes: number }[]> {
  const max = (await mediaOfFout(admin)).rondes
  const rijen = await lijstOfFout(admin.from('social_content_items').select('id, client_id, title, status, rondes, reviewed_at, extra_ronde_bevestigd_op')
    .eq('status', 'changes_requested').gt('rondes', max).limit(200))
  return (rijen as { id: string; client_id: string; title: string; status: string; rondes: number; reviewed_at: string | null; extra_ronde_bevestigd_op: string | null }[])
    .filter((p) => extraRondeOpen(p, max)).map((p) => ({ id: p.id, client_id: p.client_id, title: p.title, rondes: p.rondes }))
}
