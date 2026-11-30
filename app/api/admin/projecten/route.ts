import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff, getStaffRow } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { vastBedrijf } from '@/lib/team/rollen'
import { BEDRIJF_VAN_PAD, isUitvoeringBedrijf, type UitvoeringBedrijf } from '@/lib/uitvoering/model'
import {
  UitvoeringFout, laadBord, kaartDetail, wijzigKaart, notitie, archiveer, kiesSoort, voegLopendeToe, bewaarFases,
} from '@/lib/uitvoering/server'

export const dynamic = 'force-dynamic'

/**
 * Projecten (30 nov 2026): de borden met het werk na de Pipeline.
 *  GET ?bedrijf=media|solutions[&archief=1]  → het bord
 *  GET ?kaart=<id>                           → één kaart met tijdlijn
 *  POST { actie: wijzig | notitie | archiveer | kies | toevoegen | fases, … }
 * Toegang (de middleware liet enkel projecten, ngs_levering of nextgensolutions door):
 * Media met het recht projecten, Solutions met een van de drie; wie aan één bedrijf
 * vastzit, ziet enkel dat bord. Fases aanpassen: enkel zaakvoerders.
 */
async function toegang() {
  const user = await requireStaff()
  if (!user) return null
  const ident = await leesAdminIdentiteit().catch(() => null)
  const zaakvoerder = ident?.role === 'admin'
  const modules = ident?.modules ?? []
  const vast = zaakvoerder ? null : vastBedrijf((await getStaffRow(user.id))?.bedrijven ?? null)
  const media = zaakvoerder || (modules.includes('projecten') && vast !== 'nextgensolutions')
  const solutions = zaakvoerder || (['projecten', 'ngs_levering', 'nextgensolutions'].some((m) => modules.includes(m)) && vast !== 'nextgenmedia')
  return { user, door: ident?.naam || user.email || null, zaakvoerder, mag: (b: UitvoeringBedrijf) => (b === 'nextgenmedia' ? media : solutions) }
}

const fout = (e: unknown, plek: string) => e instanceof UitvoeringFout
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })

export async function GET(req: NextRequest) {
  const t = await toegang()
  if (!t) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    const kaart = sp.get('kaart')
    if (kaart) {
      const d = await kaartDetail(admin, kaart)
      if (!t.mag(d.kaart.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.json(d, { headers: { 'Cache-Control': 'no-store' } })
    }
    const bedrijf = BEDRIJF_VAN_PAD[sp.get('bedrijf') ?? ''] ?? (isUitvoeringBedrijf(sp.get('bedrijf')) ? sp.get('bedrijf') as UitvoeringBedrijf : null)
    if (!bedrijf) return NextResponse.json({ error: 'Kies Media of Solutions.' }, { status: 400 })
    if (!t.mag(bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const bord = await laadBord(admin, bedrijf, { archief: sp.get('archief') === '1' })
    return NextResponse.json({ ...bord, zaakvoerder: t.zaakvoerder }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return fout(e, 'projecten.GET')
  }
}

export async function POST(req: NextRequest) {
  const t = await toegang()
  if (!t) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const admin = createAdminSupabaseClient()
    const actie = String(b.actie ?? '')

    if (actie === 'fases') {
      if (!t.zaakvoerder) return NextResponse.json({ error: 'Enkel de zaakvoerders passen de fases aan.' }, { status: 403 })
      return NextResponse.json({ ok: true, fases: await bewaarFases(admin, b.soort, b.fases) })
    }
    if (actie === 'toevoegen') {
      const bedrijf = BEDRIJF_VAN_PAD[String(b.bedrijf ?? '')] ?? (isUitvoeringBedrijf(b.bedrijf) ? b.bedrijf : null)
      if (!bedrijf || !t.mag(bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.json({ ok: true, nieuw: await voegLopendeToe(admin, bedrijf, b.ids, b.soort, t.door) })
    }

    // Acties op één kaart: eerst nakijken of je dat bord mag zien.
    const id = String(b.id ?? '')
    const { kaart } = await kaartDetail(admin, id)
    if (!t.mag(kaart.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (actie === 'wijzig') return NextResponse.json({ ok: true, kaart: await wijzigKaart(admin, id, b, t.door) })
    if (actie === 'notitie') return NextResponse.json({ ok: true, notitie: await notitie(admin, id, b.tekst, t.door) })
    if (actie === 'archiveer') { await archiveer(admin, id, b.terug === true, t.door); return NextResponse.json({ ok: true }) }
    if (actie === 'kies') return NextResponse.json({ ok: true, kaart: await kiesSoort(admin, id, b.soort, t.door) })
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    return fout(e, 'projecten.POST')
  }
}
