import { NextRequest, NextResponse } from 'next/server'
import { capaciteitV3 } from '@/lib/werk/capaciteit-v3-server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesPersoon, leesInstellingen } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { wieBenIk } from '@/lib/team/medewerkers-server'
import { kwartaalVan } from '@/lib/ritme/model'
import {
  RitmeFout, scorecard, bewaarScorecard, werkvoorraadPerBedrijf, overleg, overlegActie, doelen, doelActie, beslissingen, beslissingActie, beloftes, zetVastMoment, type Ik,
} from '@/lib/ritme/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Ritme van de zaakvoerders (verbeterplan fase 7): scorecard, weekoverleg,
 * kwartaaldoelen, beslissingen (klein door de verantwoordelijke, groot unaniem), beloftes en werkvoorraad.
 * Enkel voor de zaakvoerders. Niets wordt ingepland of verstuurd.
 *  GET ?deel=scorecard|werkvoorraad|overleg(&week=)|doelen(&kwartaal=)|beslissingen|beloftes
 *  POST { actie } (scorecard.instellingen, overleg.*, doel.*, beslissing.*)
 */
async function zaakvoerder(metNaam = true): Promise<Ik | null> {
  const p = await leesPersoon()
  if (!p?.isAdmin) return null
  // Een zaakvoerder heeft geen naam in staff_members: ze komt uit de agenda. Zonder naam kan niemand een kleine beslissing nemen.
  const naam = metNaam ? (await wieBenIk(createAdminSupabaseClient(), p)).naam : p.naam
  return { userId: p.userId, email: p.email, naam, isAdmin: true }
}
const fout = (e: unknown) => e instanceof RitmeFout ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: safeMessage(e) }, { status: 400 })
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const deel = sp.get('deel')
    const ik = await zaakvoerder(deel === 'beslissingen')
    if (!ik) return NextResponse.json({ error: 'Enkel voor de zaakvoerders' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    if (deel === 'mensen') {
      // De vennoten uit Instellingen → Werking (domeinen), nooit uit de code.
      const inst = await leesInstellingen()
      const namen = [...new Set(Object.values(inst.werking.domeinen).map((n) => n.trim()).filter(Boolean))]
      return NextResponse.json({ mensen: namen })
    }
    if (deel === 'scorecard') return NextResponse.json(await scorecard(admin))
    if (deel === 'werkvoorraad') {
      // Capaciteit (versie 3, fase 9): de bouw bij Solutions en de teamagenda van Media, per week.
      const [werkvoorraad, cap] = await Promise.all([werkvoorraadPerBedrijf(admin), capaciteitV3(admin).catch(() => null)])
      return NextResponse.json({ werkvoorraad, bouw: cap?.bouw ?? [], media: cap?.media ?? [], mediaPersonen: cap?.mediaPersonen ?? [] })
    }
    if (deel === 'overleg') {
      const w = sp.get('week')
      const [o, inst] = await Promise.all([overleg(admin, w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? w : vandaag()), leesInstellingen()])
      return NextResponse.json({ ...o, moment: inst.werking.weekoverleg })
    }
    if (deel === 'doelen') { const k = sp.get('kwartaal'); const kw = k && /^\d{4}-Q[1-4]$/.test(k) ? k : kwartaalVan(vandaag()); return NextResponse.json({ kwartaal: kw, doelen: await doelen(admin, kw) }) }
    if (deel === 'beslissingen') {
      const [lijst, inst] = await Promise.all([beslissingen(admin), leesInstellingen()])
      return NextResponse.json({ beslissingen: lijst, ik: ik.naam, domeinen: inst.werking.domeinen, drempel: inst.werking.beslissen.groot_vanaf })
    }
    if (deel === 'beloftes') return NextResponse.json({ beloftes: await beloftes(admin), vandaag: vandaag() })
    return NextResponse.json({ error: 'Onbekend onderdeel' }, { status: 400 })
  } catch (e) { return fout(e) }
}

export async function POST(req: NextRequest) {
  try {
    const ik = await zaakvoerder()
    if (!ik) return NextResponse.json({ error: 'Enkel voor de zaakvoerders' }, { status: 403 })
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b || typeof b.actie !== 'string') return NextResponse.json({ error: 'Ongeldige vraag' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (b.actie === 'scorecard.instellingen') return NextResponse.json({ instellingen: await bewaarScorecard(admin, b.instellingen, ik, b.gezien) })
    if (b.actie === 'overleg.vast_moment') return NextResponse.json(await zetVastMoment(admin, ik))
    if (b.actie.startsWith('overleg.')) return NextResponse.json({ overleg: await overlegActie(admin, b, ik) })
    if (b.actie.startsWith('doel.')) { await doelActie(admin, b, ik); return NextResponse.json({ ok: true }) }
    if (b.actie.startsWith('beslissing.')) { await beslissingActie(admin, b, ik); return NextResponse.json({ ok: true }) }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (e) { return fout(e) }
}
