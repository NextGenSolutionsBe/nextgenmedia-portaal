import { createAdminSupabaseClient, trySignedUrl } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { PortalCalendar } from './portal-calendar'
import { ShootBriefingView, type Shoot } from '@/components/portal/shoot-briefing-view'
import { type Feedback } from '@/components/portal/shoot-feedback'
import { type Idea } from '@/components/portal/shoot-ideas'
import { requirePortalView, sessionCan } from '@/lib/portal-auth'
import { MODULE_IMPLEMENTED, type PortalModule } from '@/lib/portal-permissions'
import { leesKalenderStijl } from '@/lib/content/kalender-stijl-server'
import { leegStijl } from '@/lib/content/kalender-stijl'
import { magPersonaliseren } from '@/lib/content/kalender-rol'
import { KalenderCta } from '@/components/portal/kalender-cta'
import { kalenderRechtenVoorSessie } from '@/lib/content/kalender-beheer-server'
import { ROL_INFO, kanGoedkeuren } from '@/lib/content/kalender-rol'
import { klantZietShoot } from '@/lib/shoots/klant'
import { ShootDocumentKnop } from '@/components/shoot-document-knop'
import { getLang } from '@/lib/i18n-server'
import { goedkeuringenVoorKlant } from '@/lib/content/goedkeuring-deadlines'
import { mediaOfFout } from '@/lib/content/stil-akkoord-server'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { juridischIngevuld } from '@/lib/werking/instellingen'
import { alleRijen } from '@/lib/alle-rijen'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

type FeedbackRow = Feedback & { shoot_id: string }
type IdeaRow = Idea & { shoot_id: string; attachment_path: string | null }

export default async function PortalSocialMediaPage({ searchParams }: { searchParams?: { item?: string } }) {
  const session = await requirePortalView('social_media')
  const clientId = session.clientId
  const admin = createAdminSupabaseClient()

  // Lukt het lezen niet, dan zegt de pagina dat (error.tsx): nooit een lege kalender, een andere termijn of "geen feedback".
  const [klant, media, inst] = await Promise.all([
    admin.from('clients').select('id, company_name, stil_akkoord').eq('id', clientId).maybeSingle(),
    mediaOfFout(admin),
    leesInstellingen().catch(() => null),
  ])
  const client = rijOfFout(klant)
  // De clausule over stil akkoord (Instellingen → Werking → Juridische teksten), enkel zodra ze ingevuld is.
  const clausule = inst && juridischIngevuld(inst.werking.juridisch.stil_akkoord_clausule) ? inst.werking.juridisch.stil_akkoord_clausule : null

  // Guard: redirect if client doesn't have social-media service
  const svcRow = rijOfFout(await admin
    .from('client_services')
    .select('active')
    .eq('client_id', clientId)
    .eq('service_slug', 'social-media')
    .maybeSingle())
  if (!svcRow?.active) redirect('/portal')
  // Wat deze gebruiker mag: de rol van de klant in de contentplanning × eigen portaalrechten.
  // "Geen toegang" opent de kalender niet (ook de API's weigeren).
  const rechten = await kalenderRechtenVoorSessie(admin, session)
  if (!rechten.bekijken) redirect('/portal')
  const magGoedkeuren = kanGoedkeuren(rechten)

  // Wat op goedkeuring wacht (met aftelling): enkel tonen aan wie ook kan goedkeuren.
  const lang = await getLang()
  const goedkeuringen = magGoedkeuren ? await goedkeuringenVoorKlant(admin, clientId) : []
  // ?item=<id> (vanuit het dashboard of de mail): dat item meteen openen, als het van deze klant is.
  const openItem = /^[0-9a-f-]{36}$/i.test(searchParams?.item ?? '') ? searchParams!.item! : null

  // Expliciete kolommen: geen interne velden (ClickUp, aanmaker, contract) naar de klant.
  // Ontbreekt de kolom labels nog (vóór de migratie), dan zonder: de kalender blijft altijd zichtbaar.
  const KOLOMMEN = 'id, client_id, planned_date, planned_time, platform, platforms, content_type, title, caption, script, media_notes, status, client_feedback, reviewed_at, created_at, klant_aangemaakt_op, published_at, published_url, published_platform'
  const GOEDKEURING = 'goedkeuring_deadline, stil_goedgekeurd_op, rondes, extra_ronde_bevestigd_op'
  const leesItems = (kolommen: string) => alleRijen<unknown>((a, b) => admin.from('social_content_items').select(kolommen).eq('client_id', clientId).order('planned_date', { ascending: true }).order('id').range(a, b))
    .then((data) => ({ data, error: null }), (e: Error) => ({ data: null, error: e }))
  let res = await leesItems(`${KOLOMMEN}, labels, ${GOEDKEURING}, ingepland_op`)
  const mistKolom = () => /does not exist|could not find/i.test(res.error?.message ?? '')
  if (mistKolom()) res = await leesItems(`${KOLOMMEN}, labels, ${GOEDKEURING}`)
  if (mistKolom()) res = await leesItems(`${KOLOMMEN}, labels`)
  if (mistKolom()) res = await leesItems(KOLOMMEN)
  stopBijLeesfout(res)
  const items = (res.data ?? []) as unknown as Array<{ status: string; platform: string; platforms: unknown } & Record<string, unknown>>
  const stijl = await leesKalenderStijl(admin, clientId).catch(() => leegStijl)
  const magModule = (m: PortalModule) => MODULE_IMPLEMENTED[m] && sessionCan(session, m, 'view')
  const cta = { diensten: magModule('diensten'), consultancy: magModule('consultancy'), meetings: magModule('meetings') }

  // Shoot briefings. Resilient: tabel kan nog ontbreken vóór de migratie.
  const shootRows = await lijstOfFout(admin
    .from('shoot_briefings')
    .select('*')
    .eq('client_id', clientId)
    .order('shoot_date', { ascending: false, nullsFirst: false }))
  const shoots = (shootRows as (Shoot & { laatst_verstuurd_op?: string | null })[]).filter(klantZietShoot)

  const feedbackByShoot: Record<string, FeedbackRow[]> = {}
  if (shoots.length > 0) {
    const fbRows = await lijstOfFout(admin
      .from('shoot_briefing_feedback')
      .select('*')
      .in('shoot_id', shoots.map((s) => s.id))
      .order('created_at', { ascending: true }))
    for (const f of fbRows as FeedbackRow[]) {
      ;(feedbackByShoot[f.shoot_id] ??= []).push(f)
    }
  }

  // Shoot-ideeën van de klant (+ signed urls voor bijlagen). Veld per veld: de rij gaat naar
  // de browser en heeft ook onze interne notitie.
  const ideasByShoot: Record<string, Idea[]> = {}
  if (shoots.length > 0) {
    const ideaRows = await lijstOfFout(admin
      .from('shoot_ideas')
      .select('id, shoot_id, title, description, status, created_at, attachment_path')
      .in('shoot_id', shoots.map((s) => s.id))
      .order('created_at', { ascending: false }))
    for (const r of ideaRows as IdeaRow[]) {
      const attachment_url = r.attachment_path ? await trySignedUrl(admin, 'contracts', r.attachment_path) : null
      ;(ideasByShoot[r.shoot_id] ??= []).push({ id: r.id, title: r.title, description: r.description, status: r.status, created_at: r.created_at, attachment_url })
    }
  }

  const pendingCount = items.filter((i) => i.status === 'ready_for_review').length

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Social Media Kalender</h1>
          <p className="text-sm text-gray-500 mt-0.5">{client?.company_name}</p>
          {ROL_INFO[rechten.rol].klant && <p className="text-xs text-gray-500 mt-1">{ROL_INFO[rechten.rol].klant}</p>}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          {pendingCount > 0 && magGoedkeuren && (
            <div className="status-badge bg-amber-100 text-amber-700 text-sm px-3 py-1.5 self-start sm:self-auto">
              {pendingCount} wachten op goedkeuring
            </div>
          )}
          <ShootDocumentKnop
            href="/api/portal/social-media/shoot-document"
            label="Shootdocument downloaden"
            className="w-full sm:w-auto justify-center"
            title="Print-klare checklist voor de eerstvolgende shoot (scripts + medianotities)"
          />
        </div>
      </div>


      <PortalCalendar
        initialItems={items.map((it) => ({
          ...it,
          platforms: Array.isArray(it.platforms) ? it.platforms : it.platform ? [it.platform] : [],
        })) as never}
        stijl={stijl}
        magStijl={magPersonaliseren(rechten)}
        clientId={clientId}
        rechten={rechten}
        goedkeuringen={goedkeuringen}
        goedkeuring={{ rondes: media.rondes, stilAkkoord: !!(client as { stil_akkoord?: boolean } | null)?.stil_akkoord, termijnen: goedkeuringen.map((g) => ({ maanden: g.maanden, deadline: g.deadline })), clausule }}
        lang={lang}
        openItem={openItem}
      />

      <KalenderCta mag={cta} />

      <ShootBriefingView shoots={shoots} feedbackByShoot={feedbackByShoot} ideasByShoot={ideasByShoot} />
    </div>
  )
}
