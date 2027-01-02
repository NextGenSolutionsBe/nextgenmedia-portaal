import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { weigerActie } from '@/lib/uitvoering/rechten-server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { magKlantKoppelen, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { NgsFout, laadNgs, maakDeal, notities, verplaatsDeal, verwijderDeal, voegNotitieToe, wijzigDeal, zetVervolg, belpoging, auditStap, contractenVoorDeal, zetBeslisser } from '@/lib/ngs/server'
import { RapportLinkFout, rapportAkkoord, rapportBuitenApp, rapportBuitenAppTerug } from '@/lib/ngs/rapport-link-server'
import { zorgVoorDealKaart } from '@/lib/sales/deal-kaarten-server'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/**
 * NextGenSolutions-pipeline. Toegang: module nextgensolutions (middleware per methode) en actief teamlid.
 *  GET            → alle deals en de opvolgtaken (laatst gekend)
 *  GET ?deal=<id> → de notities van één deal
 *  GET ?contracten=<deal> → de contracten van de klant van de deal (getekend voorstel kiezen)
 *  GET ?rapport=<deal> → het auditrapport bij de klant: links, geopend, getekend en de gekozen workflows
 *  POST { actie: 'nieuw' | 'wijzig' | 'verplaats' | 'verwijder' | 'notitie' | 'vervolg' | 'belpoging' | 'auditstap'
 *         | 'beslisser' | 'rapport.buiten' | 'rapport.buiten_terug', … }
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function wie(user: { email?: string | null }) {
  const ident = await leesAdminIdentiteit().catch(() => null)
  return ident?.naam || user.email || null
}

/**
 * Naar Audit krijgt de deal de klant van het getekende contract (of de klant die meekomt), en het contract de deal.
 * Wie aan één bedrijf vastzit, kiest daarvoor enkel een contract en een klant van zijn bedrijf.
 */
async function auditFout(userId: string, b: Record<string, unknown>): Promise<string | null> {
  const contract = typeof b.audit_contract_id === 'string' && b.audit_contract_id ? b.audit_contract_id : null
  const klant = typeof b.client_id === 'string' && b.client_id ? b.client_id : null
  const [magContract, magKlant] = await Promise.all([
    contract ? magRijZien(userId, 'contracts', contract) : true,
    klant ? magKlantKoppelen(userId, klant) : true,
  ])
  return !magContract ? 'Dit contract hoort bij het andere bedrijf.' : !magKlant ? 'Deze klant hoort bij het andere bedrijf.' : null
}

export async function GET(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const admin = createAdminSupabaseClient()
    const deal = req.nextUrl.searchParams.get('deal')
    if (deal) return NextResponse.json({ notities: await notities(admin, deal) })
    const contractenVan = req.nextUrl.searchParams.get('contracten')
    if (contractenVan) {
      const vast = await vastVoor(user.id)
      return NextResponse.json({ contracten: await contractenVoorDeal(admin, contractenVan, (c) => rijVanVast(vast, user.id, c)) })
    }
    const rapportVan = req.nextUrl.searchParams.get('rapport')
    if (rapportVan) return NextResponse.json(await rapportAkkoord(admin, rapportVan), { headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json(await laadNgs(admin, await wie(user)), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof RapportLinkFout || e instanceof NgsFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs.GET') }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const geenRecht = await weigerActie(['nextgensolutions'], b.actie)
    if (geenRecht) return geenRecht
    const admin = createAdminSupabaseClient()
    const door = await wie(user)
    const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
    const moetId = () => { if (!id) throw new NgsFout('Deal niet gevonden.', 404); return id }
    let antwoord: Record<string, unknown> = { ok: true }
    let samenvatting = ''
    switch (b.actie) {
      case 'nieuw': { const nieuw = await maakDeal(admin, b, door); antwoord = { ok: true, id: nieuw }; samenvatting = `Deal ${String(b.bedrijf ?? '')}`; b.id = nieuw; break }
      case 'wijzig': {
        // Enkel wat je aanpaste komt mee; de rest blijft zoals de deal nu bewaard staat.
        const nu = rijOfFout(await admin.from('ngs_deals').select('*').eq('id', moetId()).is('verwijderd_op', null).maybeSingle())
        await wijzigDeal(admin, moetId(), { ...nu, ...b }, door); samenvatting = 'Deal aangepast'; break
      }
      case 'verplaats': {
        const fout = b.naar === 'audit' ? await auditFout(user.id, b) : null
        if (fout) throw new NgsFout(fout, 403)
        const r = await verplaatsDeal(admin, moetId(), b, door)
        antwoord = { ok: true, deal: r.deal, waarschuwing: r.waarschuwing }
        samenvatting = `Naar ${r.deal.fase}`
        break
      }
      case 'vervolg': await zetVervolg(admin, moetId(), b.vervolg_op, door); samenvatting = 'Vervolgafspraak'; break
      case 'belpoging': { const r = await belpoging(admin, moetId(), b, door); antwoord = { ok: true, voorstel: r.voorstel }; samenvatting = `Belpoging: ${String(b.uitkomst ?? '')}`; break }
      case 'auditstap': await auditStap(admin, moetId(), b.stap, b.aan, door); samenvatting = `Audit: ${String(b.stap ?? '')}`; break
      case 'verwijder': await verwijderDeal(admin, moetId(), door); samenvatting = 'Deal verwijderd'; break
      case 'notitie': await voegNotitieToe(admin, moetId(), b.tekst, door); samenvatting = 'Notitie'; break
      case 'beslisser': await zetBeslisser(admin, moetId(), b, door); samenvatting = 'Wie beslist'; break
      case 'rapport.buiten': await rapportBuitenApp(admin, moetId(), b, door); samenvatting = `Rapport getekend buiten de app (${String(b.via ?? '')})`; break
      case 'rapport.buiten_terug': await rapportBuitenAppTerug(admin, moetId(), door); samenvatting = 'Rapport buiten de app: teruggezet'; break
      default: throw new NgsFout('Onbekende actie.')
    }
    const meta = requestMeta(req)
    await logAudit({ action: `ngs.${String(b.actie)}`, entityType: 'ngs_deal', entityId: typeof b.id === 'string' ? b.id : null, summary: samenvatting.slice(0, 300), actorUserId: user.id, actorEmail: user.email ?? null, ip: meta.ip, userAgent: meta.userAgent })
    try { revalidatePath('/admin/nextgensolutions') } catch { }
    // Projecten = één overzicht (29 nov 2026): de kaart van de deal volgt, na het antwoord.
    if (typeof b.id === 'string') waitUntil(zorgVoorDealKaart(admin, b.id))
    return NextResponse.json(antwoord)
  } catch (e) {
    if (e instanceof NgsFout || e instanceof RapportLinkFout) return NextResponse.json({ error: e.message }, { status: e.status })
    return NextResponse.json({ error: safeMessage(e, 'ngs.POST') }, { status: 500 })
  }
}
