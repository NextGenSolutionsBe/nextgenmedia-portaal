import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { weigerActie } from '@/lib/uitvoering/rechten-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { netteId } from '@/lib/bedrijven/afscherming'
import { magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { controleerStory, type StoryInvoer } from '@/lib/ngs/levering'
import {
  LeveringFout, laadLevering, projectDetail, dealKlant, projectStarten, projectVanDeal, wijzigProject, bevestigBriefing, naarFase,
  archiveerProject, voegStoriesToe, wijzigStory, archiveerStory, planReview, actiesUitReview, zetActie,
  bewaarCare, careGecontroleerd, archiveerCare, klantSolutions, rapportTekstVoorAi, briefingUitRapportOvernemen,
} from '@/lib/ngs/levering-server'
import { voorstelUitRapport } from '@/lib/ngs/levering-ai'
import { workflowControle } from '@/lib/team/nakijken-server'
import { CareFout, careDetail, careActie } from '@/lib/ngs/care-server'
import { rijOfFout } from '@/lib/leesfout'
import { WfFout, workflowsVanProject, overnemenUitRapport, nieuweWorkflow, workflowActie, videoMailVoorstel } from '@/lib/ngs/workflow-levering-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Levering van NextGenSolutions (verbeterplan fase 5). Toegang: module
 * nextgensolutions (middleware) en actief teamlid.
 *  GET                → projecten en Care
 *  GET ?project=<id>  → één project met stories, deal en Care
 *  GET ?deal=<id>     → het project van een deal (of null)
 *  GET ?klant=<id>    → alles van Solutions bij een klant (klantfiche)
 *  GET ?workflows=<project>  → de workflows van een project (fase 4) met hun nazorgcalls
 *  GET ?videomail=<workflow> → voorstel voor de mail met de video (enkel een voorstel)
 *  POST { actie, … }  → zie hieronder; nooit iets definitief verwijderd
 */
async function wie(user: { email?: string | null }) {
  const ident = await leesAdminIdentiteit().catch(() => null)
  return ident?.naam || user.email || null
}

/**
 * Mag deze gebruiker deze klant op de deal, het project of de Care-rij zetten? Wie aan één bedrijf vastzit,
 * koppelt enkel een klant van zijn bedrijf. Wat er al staat mag blijven, en een Care-rij krijgt de klant van
 * haar project: het scherm stuurt die bij elke bewaring mee.
 */
async function magKlantHier(admin: ReturnType<typeof createAdminSupabaseClient>, userId: string, b: Record<string, unknown>): Promise<boolean> {
  if (typeof b.client_id !== 'string' || (await magKlantKoppelen(userId, b.client_id))) return true
  const klant = netteId(b.client_id)
  if (!klant) return false
  const rijen: [string, unknown][] = b.actie === 'deal.klant' ? [['ngs_deals', b.deal]]
    : b.actie === 'project.wijzig' ? [['ngs_projecten', b.id]]
      : [['ngs_care', b.id], ['ngs_projecten', b.project_id]]
  const nu = await Promise.all(rijen.map(([tabel, id]) => (netteId(id) ? admin.from(tabel).select('client_id').eq('id', netteId(id)).maybeSingle() : null)))
  return nu.some((r) => !!r && rijOfFout(r)?.client_id === klant)
}

export async function GET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    if (sp.get('care')) return NextResponse.json(await careDetail(admin, sp.get('care')), { headers: { 'Cache-Control': 'no-store' } })
    if (sp.get('workflows')) return NextResponse.json(await workflowsVanProject(admin, sp.get('workflows')), { headers: { 'Cache-Control': 'no-store' } })
    if (sp.get('videomail')) return NextResponse.json(await videoMailVoorstel(admin, sp.get('videomail'), await wie(user)))
    if (sp.get('project')) return NextResponse.json(await projectDetail(admin, sp.get('project')))
    if (sp.get('deal')) return NextResponse.json({ project: await projectVanDeal(admin, String(sp.get('deal'))) })
    if (sp.get('klant')) return NextResponse.json(await klantSolutions(admin, sp.get('klant')))
    return NextResponse.json(await laadLevering(admin), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof LeveringFout || e instanceof WfFout || e instanceof CareFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs-levering.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const geenRecht = await weigerActie(['ngs_levering', 'nextgensolutions'], b.actie)
    if (geenRecht) return geenRecht
    const admin = createAdminSupabaseClient()
    if (['deal.klant', 'project.wijzig', 'care.bewaar'].includes(String(b.actie)) && !(await magKlantHier(admin, user.id, b))) {
      return NextResponse.json({ error: 'Deze klant hoort bij het andere bedrijf.' }, { status: 403 })
    }
    const door = await wie(user)
    let antwoord: Record<string, unknown> = { ok: true }
    switch (b.actie) {
      case 'deal.klant': await dealKlant(admin, b.deal, b.client_id ?? null, door); break
      case 'project.start': antwoord = { ok: true, id: await projectStarten(admin, b.deal, door) }; break
      case 'deal.workflows_overnemen': {
        // Closed Won (werking versie 3): het leveringsproject (of het bestaande) en de workflows die de klant koos, in één klik.
        const id = await projectStarten(admin, b.deal, door)
        // Een oude deal zonder afgerond rapport: het project staat klaar, de workflows voeg je daar zelf toe.
        const aantal = await overnemenUitRapport(admin, id, door).catch((e) => { if (e instanceof WfFout) return 0; throw e })
        antwoord = { ok: true, id, aantal }
        break
      }
      case 'project.wijzig': await wijzigProject(admin, b.id, b, door); break
      case 'project.briefing': await bevestigBriefing(admin, b.id, door); break
      case 'project.fase': await naarFase(admin, b.id, b.naar, door); break
      case 'project.briefing_uit_rapport': antwoord = { ok: true, aantal: await briefingUitRapportOvernemen(admin, b.id, door) }; break
      case 'project.archiveer': await archiveerProject(admin, b.id, door); break
      case 'project.voorstel': {
        // AI: enkel een voorstel terug uit het auditrapport, er wordt niets bewaard.
        const d = await projectDetail(admin, b.id)
        const notities = await rapportTekstVoorAi(admin, d.project.deal_id)
        antwoord = { ok: true, voorstel: await voorstelUitRapport({ notities, briefing: d.project.briefing, klant: d.klant ?? d.project.titel }) }
        break
      }
      case 'story.nieuw': {
        const lijst = (Array.isArray(b.stories) ? b.stories : [b]) as Record<string, unknown>[]
        const nette: StoryInvoer[] = []
        for (const s of lijst.slice(0, 30)) { const c = controleerStory(s); if (!c.ok) throw new LeveringFout(c.fout); nette.push(c.story) }
        antwoord = { ok: true, aantal: await voegStoriesToe(admin, b.id, nette) }
        break
      }
      case 'story.wijzig': await wijzigStory(admin, b.id, b.story, b, door); break
      case 'story.archiveer': await archiveerStory(admin, b.id, b.story); break
      case 'review.plan': await planReview(admin, b.id, b, user.id); break
      case 'review.acties': antwoord = { ok: true, aantal: await actiesUitReview(admin, b.id, b.notities, door) }; break
      case 'actie.zet': await zetActie(admin, b.id, b.actie_id, b); break
      case 'care.bewaar': antwoord = { ok: true, id: await bewaarCare(admin, b, door) }; break
      case 'care.gecontroleerd': await careGecontroleerd(admin, b.id); break
      case 'care.archiveer': await archiveerCare(admin, b.id); break
      case 'care.pakket': case 'care.links': case 'care.gebruik': case 'care.meten': case 'care.uren': case 'care.uren_weg':
      case 'care.support': case 'care.support_opgelost': case 'care.overdracht': case 'care.factuur':
        antwoord = await careActie(admin, b, door); break
      case 'wf.overnemen': antwoord = { ok: true, aantal: await overnemenUitRapport(admin, b.id, door) }; break
      case 'wf.nieuw': antwoord = { ok: true, id: await nieuweWorkflow(admin, b.id, b.naam, door) }; break
      case 'wf.fase': case 'wf.wacht': case 'wf.wacht_stop': case 'wf.links': case 'wf.wijzig': case 'wf.call': case 'wf.call_weg': case 'wf.weg':
        antwoord = await workflowActie(admin, b, door); break
      case 'wf.video_gestuurd': {
        // De controle van de eerste opleveringen hoort bij deze workflow, niet bij wat de mail zegt. De mail is al weg en
        // toen nagekeken: lukt het lezen nu niet, dan komt de video toch op de workflow (of ze echt vertrok, kijkt workflowActie na).
        const controle = await workflowControle(admin, user.id, b.workflow)
        if (controle?.body.controle || controle?.body.wacht) return NextResponse.json(controle.body, { status: controle.status })
        antwoord = await workflowActie(admin, b, door); break
      }
      default: throw new LeveringFout('Onbekende actie.')
    }
    if (b.actie !== 'project.voorstel' && b.actie !== 'actie.zet') {
      const meta = requestMeta(req)
      await logAudit({ action: `ngs.${String(b.actie)}`, entityType: 'ngs_levering', entityId: typeof b.id === 'string' ? b.id : typeof b.workflow === 'string' ? b.workflow : typeof b.deal === 'string' ? b.deal : null, summary: String(b.actie), actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    }
    try { revalidatePath('/admin/nextgensolutions/levering') } catch { /* */ }
    return NextResponse.json(antwoord)
  } catch (e) {
    if (e instanceof LeveringFout || e instanceof WfFout || e instanceof CareFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs-levering.POST') }, { status: 500 })
  }
}
