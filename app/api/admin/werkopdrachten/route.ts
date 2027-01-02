import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { leesActorNamen } from '@/lib/actor-namen'
import { safeMessage } from '@/lib/api-error'
import * as wo from '@/lib/werkopdrachten/server'
import { leesInspraak } from '@/lib/werkopdrachten/inspreken-server'
import { klantenVoor, magKaartZien, magKlantKoppelen, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { rijVanVast } from '@/lib/bedrijven/afscherming'
import { bedrijfVanKaart } from '@/lib/opdrachten-kanban'
import { stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
// Inspreken laat de AI een lange inspraak lezen.
export const maxDuration = 60

/**
 * Werkopdrachten (admin). Module `werkopdrachten` (de middleware schermt af per
 * module en actie). GET: overzicht, ?id= detail, ?opdracht= bij een projectkaart,
 * ?koppelen=<klant> kaarten en contracten om te koppelen, ?bestand=&id= een link.
 * POST { actie, id, … }: zie hieronder. Wie aan één bedrijf vastzit, ziet en wijzigt
 * enkel de werkopdrachten van dat bedrijf en koppelt enkel wat hij elders ook ziet.
 */

async function wie(actie: 'bekijken' | 'toevoegen' | 'aanpassen' | 'verwijderen') {
  const p = await magIk('werkopdrachten', actie)
  if (!p) return null
  const admin = createAdminSupabaseClient()
  const [namen, bedrijf] = await Promise.all([leesActorNamen(admin, [p.userId]), vastVoor(p.userId)])
  const naam = namen[p.userId]?.kort || p.naam || p.email.split('@')[0]
  return { admin, door: { soort: 'team' as const, naam, userId: p.userId }, vast: bedrijf ? { bedrijf, userId: p.userId } : null }
}

/** De klant, projectkaart en het contract die hij koppelt, ziet hij zelf ook. */
async function eisKoppeling(userId: string, b: Record<string, unknown>) {
  const id = (k: string) => (typeof b[k] === 'string' && b[k] ? String(b[k]) : null)
  const contract = id('contract_id')
  const mag = await Promise.all([magKlantKoppelen(userId, id('client_id')), magKaartZien(userId, id('opdracht_id')), contract ? magRijZien(userId, 'contracts', contract) : true])
  if (mag.includes(false)) throw new Error('Klant, project of contract niet gevonden.')
}

export async function GET(req: NextRequest) {
  try {
    const w = await wie('bekijken')
    if (!w) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const sp = req.nextUrl.searchParams
    const id = sp.get('id')
    if (id) await wo.eisZichtbaar(w.admin, id, w.vast)
    const bestand = sp.get('bestand')
    if (id && bestand) {
      const url = await wo.bestandUrl(w.admin, id, bestand, w.door, sp.get('download') === '1')
      return sp.get('json') === '1' ? NextResponse.json({ url }) : NextResponse.redirect(url)
    }
    if (id) return NextResponse.json(await wo.detail(w.admin, id))
    if (sp.get('opdracht')) return NextResponse.json({ werkopdrachten: await wo.bijProject(w.admin, sp.get('opdracht')!, w.vast) })
    if (sp.get('opvolgen') === '1') return NextResponse.json({ items: await wo.opTeVolgen(w.admin, w.vast) })
    const koppelen = sp.get('koppelen')
    if (koppelen) {
      if (!(await magKlantKoppelen(w.door.userId, koppelen))) return NextResponse.json({ kaarten: [], contracten: [] })
      const [kaarten, contracten] = await Promise.all([
        w.admin.from('opdrachten').select('id, titel, status, merk, bedrijf, diensten').eq('client_id', koppelen).order('created_at', { ascending: false }).limit(50),
        w.admin.from('contracts').select('id, title, status, bedrijf, created_by').eq('client_id', koppelen).order('created_at', { ascending: false }).limit(50),
      ])
      stopBijLeesfout(kaarten, contracten)
      const vast = w.vast?.bedrijf ?? null
      return NextResponse.json({
        kaarten: (kaarten.data ?? []).filter((k) => !vast || bedrijfVanKaart(k) === vast).map((k) => ({ id: k.id, titel: k.titel, status: k.status })),
        contracten: (contracten.data ?? []).filter((c) => rijVanVast(vast, w.door.userId, c)).map((c) => ({ id: c.id, titel: c.title ?? 'Contract', status: c.status })),
      })
    }
    if (sp.get('medewerkers') === '1') return NextResponse.json({ medewerkers: await wo.kiesbareMedewerkers(w.admin) })
    return NextResponse.json(await wo.overzicht(w.admin, { archief: sp.get('archief') === '1', clientId: sp.get('klant') ?? undefined, vast: w.vast }))
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e) }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const actie = String(b.actie ?? '')
    const soort = actie === 'maak' || actie === 'inspreek' ? 'toevoegen' : actie === 'archiveer' ? 'verwijderen' : 'aanpassen'
    const w = await wie(soort)
    if (!w) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    // Inspreken: enkel een voorstel voor het formulier, er wordt niets bewaard.
    if (actie === 'inspreek') return NextResponse.json({ voorstel: await leesInspraak(w.admin, b.tekst, w.door.naam, w.vast ? await klantenVoor(w.door.userId, w.vast.bedrijf) : null) })
    const id = typeof b.id === 'string' ? b.id : ''
    if (actie !== 'maak' && !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Geen werkopdracht.' }, { status: 400 })
    if (w.vast) {
      if (actie !== 'maak') await wo.eisZichtbaar(w.admin, id, w.vast)
      if (actie === 'maak' || actie === 'wijzig') await eisKoppeling(w.door.userId, b)
      // Wat hij maakt of aanpast, is van zijn bedrijf.
      if (actie === 'maak' || 'bedrijf' in b) b.bedrijf = w.vast.bedrijf
    }
    switch (actie) {
      case 'maak': return NextResponse.json({ ok: true, ...(await wo.maak(w.admin, b, w.door)) })
      case 'links': await wo.zetLinks(w.admin, id, b.links, w.door, b.gezien); break
      case 'update': return NextResponse.json({ ok: true, ...(await wo.update(w.admin, id, b, w.door)) })
      case 'wijzig': await wo.wijzig(w.admin, id, b, w.door); break
      case 'mensen': await wo.zetMensen(w.admin, id, Array.isArray(b.personeel_ids) ? (b.personeel_ids as unknown[]).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)) : [], w.door, b.gezien); break
      case 'aanbieden': await wo.aanbieden(w.admin, id, w.door); break
      case 'goedkeuren': await wo.goedkeuren(w.admin, id, w.door); break
      case 'terugsturen': await wo.terugsturen(w.admin, id, b.reden, w.door); break
      case 'annuleren': await wo.annuleren(w.admin, id, w.door); break
      case 'archiveer': await wo.archiveer(w.admin, id, b.terug !== true, w.door); break
      case 'fase': await wo.fase(w.admin, id, b, w.door); break
      case 'taak': return NextResponse.json({ ok: true, ...(await wo.taak(w.admin, id, b, w.door)) })
      case 'uren': await wo.uren(w.admin, id, b, w.door); break
      case 'bestand.link': return NextResponse.json({ ok: true, ...(await wo.bestandLink(w.admin, id, b, w.door)) })
      case 'bestand.bewaar': await wo.bestandBewaar(w.admin, id, b, w.door); break
      case 'bestand.weg': await wo.bestandWeg(w.admin, id, String(b.bestand_id ?? ''), w.door); break
      case 'bestand.intern': await wo.bestandIntern(w.admin, id, String(b.bestand_id ?? ''), b.intern === true); break
      case 'bericht': await wo.bericht(w.admin, id, b.tekst, w.door, b.intern === true); break
      default: return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    const status = (e as { status?: number }).status === 409 ? 409 : 400
    return NextResponse.json({ error: safeMessage(e) }, { status })
  }
}
