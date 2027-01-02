import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { vandaag, plusDagen, zoneNaarIso, plaatsVan, opDag, isUuid, type Item } from '@/lib/agenda/model'
import { kijkerVan, laadZicht, metToegewezen, meetingsInBereik, meetingsVoorKijker, shootsInBereik, itemsInBereik, alleRijen, ITEM_VELDEN, type RuwItem } from '@/lib/agenda/server'
import { laatsteDag } from '@/lib/agenda/dag-afsluiten'
import { reeksenInBereik } from '@/lib/agenda/team-server'
import { maakTakenlijstPdf, type PdfRegel } from '@/lib/agenda/pdf'
import { stopBijLeesfout } from '@/lib/leesfout'
import { safeMessage } from '@/lib/api-error'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * De takenlijst van een dag als pdf (?dag=JJJJ-MM-DD, standaard vandaag;
 * ?personen=<id>,<id> enkel hun taken; ?klaar=1 ook wat al afgevinkt is).
 * Zelfde zichtbaarheid als de agenda.
 */
export async function GET(req: NextRequest) {
  try {
    return await takenlijst(req)
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'agenda.print') }, { status: 500 })
  }
}

async function takenlijst(req: NextRequest) {
  const persoon = await magIk('agenda', 'bekijken')
  if (!persoon) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  const k = await kijkerVan(admin, persoon)
  if (!k) return NextResponse.json({ error: 'Je account is nog niet gekend in de agenda.' }, { status: 403 })
  const q = req.nextUrl.searchParams
  const d = /^\d{4}-\d{2}-\d{2}$/.test(q.get('dag') ?? '') ? q.get('dag')! : vandaag()
  const wie = (q.get('personen') ?? '').split(',').filter(isUuid).slice(0, 20)
  const metKlaar = q.get('klaar') === '1'
  const van = zoneNaarIso(d, '00:00'), tot = zoneNaarIso(plusDagen(d, 1), '00:00')
  const vroeger = zoneNaarIso(plusDagen(d, -60), '00:00')

  const magMeetings = !!(await magIk('meetings', 'bekijken')) || !!(await magIk('sales', 'bekijken'))
  const magShoots = !!(await magIk('shoots', 'bekijken'))
  const V = `"${vroeger}"`, D = `"${van}"`
  const [z, ruw, laat, dl, pers, lab] = await Promise.all([
    laadZicht(admin, k),
    itemsInBereik(admin, van, tot),
    // Wat nog open staat van de voorbije 60 dagen (einde of, zonder einde, het begin of de deadline).
    alleRijen<RuwItem>((a, b) => admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).eq('status', 'open').eq('soort', 'taak')
      .or(`and(eind_op.gte.${V},eind_op.lte.${D}),and(eind_op.is.null,deadline_op.gte.${V},deadline_op.lt.${D}),and(eind_op.is.null,start_op.gte.${V},start_op.lt.${D})`).order('id').range(a, b), 3000),
    // Deadlines van die dag, ook van taken die op een andere dag gepland staan.
    alleRijen<RuwItem>((a, b) => admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).eq('status', 'open')
      .gte('deadline_op', van).lt('deadline_op', tot).order('id').range(a, b), 1000),
    admin.from('ag_personen').select('id, naam, email, user_id'),
    admin.from('ag_labels').select('id, naam'),
  ])
  // Zonder de personen staat er niemand op een meeting en lijkt een lijst voor één persoon er een voor iedereen.
  stopBijLeesfout(pers, lab)
  const personen = new Map(((pers.data ?? []) as { id: string; naam: string; email: string | null; user_id: string | null }[]).map((p) => [p.id, p]))
  const opEmail = new Map([...personen.values()].filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p.id]))
  const opAccount = new Map([...personen.values()].filter((p) => p.user_id).map((p) => [p.user_id!, p.id]))
  const labels = new Map(((lab.data ?? []) as { id: string; naam: string }[]).map((l) => [l.id, l.naam]))
  // Net als in de agenda: ook shoots, vaste blokken en herhalende taken staan op de lijst van die dag.
  const [mt, alleShoots, reeksen] = await Promise.all([
    magMeetings ? meetingsInBereik(admin, van, tot, opEmail) : { items: [] as Item[], clickupIds: new Set<string>() },
    magShoots ? shootsInBereik(admin, van, tot, opEmail, opAccount) : [] as Item[],
    reeksenInBereik(admin, z, van, tot),
  ])
  const shoots = alleShoots.filter((s) => opDag(s, d) && (!k.vast || s.bedrijf === k.vast || s.toegewezen.includes(k.persoonId)))
  const metDeadline = [...ruw, ...dl.filter((r) => !ruw.some((x) => x.id === r.id))]
  const vandaagItems = [...await metToegewezen(admin, metDeadline.filter((r) => !r.clickup_id || !mt.clickupIds.has(r.clickup_id)), z), ...meetingsVoorKijker(k, mt.items), ...shoots, ...reeksen]
  // Te laat = de laatste dag van de taak ligt voor deze dag. Zoals in de kalender: 22:00 tot middernacht is van gisteren, een taak van maandag tot en met deze dag nog niet.
  const teLaatItems = await metToegewezen(admin, laat.filter((r) => (laatsteDag(r) ?? '') < d), z)
  const voorWie = (i: Item) => !wie.length || i.toegewezen.some((p) => wie.includes(p))

  const [{ data: lijsten }, { data: mappen }] = await Promise.all([
    admin.from('ag_lijsten').select('id, naam, map_id'),
    admin.from('ag_mappen').select('id, naam'),
  ])
  const lijstPer = new Map(((lijsten ?? []) as { id: string; naam: string; map_id: string | null }[]).map((l) => [l.id, l]))
  const mapPer = new Map(((mappen ?? []) as { id: string; naam: string }[]).map((m) => [m.id, m.naam]))
  const regel = (i: Item): PdfRegel => {
    const l = i.lijst_id ? lijstPer.get(i.lijst_id) : null
    return {
      item: i,
      pad: l ? [l.map_id ? mapPer.get(l.map_id) : null, l.naam].filter(Boolean).join(' › ') : '',
      wie: i.toegewezen.map((p) => personen.get(p)?.naam.split(' ')[0] ?? '').filter(Boolean),
      labels: i.labels.map((x) => labels.get(x) ?? '').filter(Boolean),
    }
  }
  const sorteer = (a: Item, b: Item) => Number(b.urgent) - Number(a.urgent) || (a.start_op ?? a.eind_op ?? '').localeCompare(b.start_op ?? b.eind_op ?? '') || a.titel.localeCompare(b.titel)
  // Wat tot middernacht liep, raakt het begin van deze dag maar hoort bij gisteren.
  const heeftDeadline = (i: Item) => !!i.deadline_op && Date.parse(i.deadline_op) >= Date.parse(van) && Date.parse(i.deadline_op) < Date.parse(tot)
  const dezeDag = vandaagItems.filter((i) => voorWie(i) && (opDag(i, d) || heeftDeadline(i)))
  // Deadlines bovenaan, op uur. Wat daar staat, staat niet nog eens bij de afspraken of taken.
  const deadlines = dezeDag.filter((i) => i.status === 'open' && heeftDeadline(i))
    .sort((a, b) => a.deadline_op!.localeCompare(b.deadline_op!) || a.titel.localeCompare(b.titel))
  const isDeadline = new Set(deadlines.map((i) => i.id))
  const afspraken = dezeDag.filter((i) => !isDeadline.has(i.id) && plaatsVan(i)?.soort === 'rooster' && (i.status === 'open' || i.soort === 'meeting')).sort((a, b) => (a.start_op ?? a.eind_op ?? '').localeCompare(b.start_op ?? b.eind_op ?? ''))
  const taken = dezeDag.filter((i) => !isDeadline.has(i.id) && plaatsVan(i)?.soort === 'dag' && i.status === 'open').sort(sorteer)
  const klaar = metKlaar ? dezeDag.filter((i) => i.status === 'klaar' && i.soort !== 'meeting').sort(sorteer) : []
  // Oudste eerst. Is het er te veel voor een blad, dan blijft het recentste staan en zegt de kop hoeveel er in totaal open staat.
  const alleTeLaat = teLaatItems.filter((i) => voorWie(i) && !isDeadline.has(i.id)).sort((a, b) => (laatsteDag(a) ?? '').localeCompare(laatsteDag(b) ?? '') || a.titel.localeCompare(b.titel))
  const teLaat = alleTeLaat.slice(-60)

  const namen = wie.map((p) => personen.get(p)?.naam).filter(Boolean)
  const bytes = await maakTakenlijstPdf({
    dag: d, voor: namen.length ? `Voor ${namen.join(', ')}` : 'Voor iedereen',
    deadlines: deadlines.map(regel), afspraken: afspraken.map(regel), taken: taken.map(regel), teLaat: teLaat.map(regel), teLaatTotaal: alleTeLaat.length, klaar: klaar.map(regel),
  })
  return new NextResponse(Buffer.from(bytes), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="takenlijst-${d}.pdf"`, 'Cache-Control': 'no-store' },
  })
}
