import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { bedrijfVanKaart } from '@/lib/opdrachten-kanban'
import { magKaartZien } from '@/lib/bedrijven/afscherming-server'
import { UitvoeringFout } from '@/lib/uitvoering/server'
import { weigerActie } from '@/lib/uitvoering/rechten-server'
import {
  leesVoorstel, zetVoorstel, voorstelKlaar, werkVan, uploadLink, bewaarBestand, bewaarLink, haalBijlageWeg, bijlageAdres,
} from '@/lib/uitvoering/werk-server'
import { nietTeLezen } from '@/lib/leesfout'
import { appPersonen } from '@/lib/agenda/app-taken-server'

export const dynamic = 'force-dynamic'

/**
 * Voorstel voorbereiden op een pipelinekaart (2 dec 2026): wie maakt het, wat
 * moet erin, tegen wanneer, met bestanden en links. Wie het maakt krijgt een
 * taak in de agenda. Toegang: module Pipeline (middleware op /api/admin/opdrachten).
 *  GET ?opdracht=<id>   → { voorstel, bijlagen, personen }
 *  GET ?bijlage=<id>    → het bestand (link van 2 minuten) of de website
 *  POST { actie: zet | klaar | bijlage.upload | bijlage.bewaar | bijlage.link | bijlage.weg, opdracht_id, … }
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Admin = ReturnType<typeof createAdminSupabaseClient>

async function kaart(admin: Admin, id: unknown) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new UitvoeringFout('Onbekende kaart.', 404)
  const { data, error: leesFout } = await admin.from('opdrachten').select('id, titel, klant_vrij, client_id, merk, bedrijf, diensten').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new UitvoeringFout('Deze kaart bestaat niet (meer).', 404)
  const o = data as { id: string; titel: string | null; klant_vrij: string | null; client_id: string | null; merk: string | null; bedrijf: string | null; diensten: string[] | null }
  let klant = o.klant_vrij || o.titel || 'klant'
  if (o.client_id) {
    const { data: c } = await admin.from('clients').select('company_name').eq('id', o.client_id).maybeSingle()
    klant = (c as { company_name: string | null } | null)?.company_name || klant
  }
  const merk = bedrijfVanKaart(o)
  return { ...o, klant, bedrijf: merk === 'nextgensolutions' ? 'nextgensolutions' as const : 'nextgenmedia' as const }
}

const fout = (e: unknown, plek: string) => e instanceof UitvoeringFout
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })

export async function GET(req: NextRequest) {
  const ik = await requireStaff()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    const bijlage = sp.get('bijlage')
    if (bijlage) {
      const b = await bijlageAdres(admin, bijlage)
      if (!b || b.doel.soort !== 'opdracht') return NextResponse.json({ error: 'Dit bestand bestaat niet meer.' }, { status: 404 })
      if (!(await magKaartZien(ik.id, b.doel.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.redirect(b.adres)
    }
    const k = await kaart(admin, sp.get('opdracht'))
    if (!(await magKaartZien(ik.id, k.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    // Wie je kan kiezen: iedereen met een account, want de taak komt in de agenda.
    const [voorstel, werk, personen] = await Promise.all([leesVoorstel(admin, k.id), werkVan(admin, { soort: 'opdracht', id: k.id }), appPersonen(admin as never)])
    return NextResponse.json({ voorstel, bijlagen: werk.bijlagen, personen: personen.map((p) => p.naam) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) { return fout(e, 'voorstel.GET') }
}

export async function POST(req: NextRequest) {
  const user = await requireStaff()
  if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const geenRecht = await weigerActie(['opdrachten'], b.actie)
    if (geenRecht) return geenRecht
    const admin = createAdminSupabaseClient()
    const door = (await leesAdminIdentiteit().catch(() => null))?.naam || user.email || null
    const k = await kaart(admin, b.opdracht_id)
    if (!(await magKaartZien(user.id, k.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const doel = { soort: 'opdracht' as const, id: k.id }
    switch (String(b.actie ?? '')) {
      case 'zet': return NextResponse.json({ ok: true, voorstel: await zetVoorstel(admin, k.id, b, { bedrijf: k.bedrijf, klant: k.klant, client_id: k.client_id, door }) })
      case 'klaar': await voorstelKlaar(admin, k.id, b.klaar !== false, door); return NextResponse.json({ ok: true })
      case 'bijlage.upload': return NextResponse.json({ ok: true, ...(await uploadLink(admin, doel, b.naam, b.grootte)) })
      case 'bijlage.bewaar': return NextResponse.json({ ok: true, id: await bewaarBestand(admin, doel, b, door) })
      case 'bijlage.link': return NextResponse.json({ ok: true, id: await bewaarLink(admin, doel, b.url, b.naam, door) })
      case 'bijlage.weg': await haalBijlageWeg(admin, doel, b.bijlage_id); return NextResponse.json({ ok: true })
      default: return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    }
  } catch (e) { return fout(e, 'voorstel.POST') }
}
