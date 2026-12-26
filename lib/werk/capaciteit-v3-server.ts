import 'server-only'
import { leesWerking } from '@/lib/werking/instellingen'
import { beschikbaarMinuten, geplandMinuten, capaciteit, type Capaciteit } from '@/lib/agenda/team'
import { laadBeschikbaarheid } from '@/lib/agenda/team-server'
import { appPersonen, kiesPersoon } from '@/lib/agenda/app-taken-server'
import { alleRijen } from '@/lib/alle-rijen'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { zelfdePersoon } from '@/lib/klanten/v3'
import { bouwStand, wekenOpRijRood, vorigeWeken, dagenVanWeek, maandag, type BouwRij } from './capaciteit-v3'

/**
 * Capaciteit en aanwerven (werking versie 3, fase 9). Enkel lezen, plus één rij
 * per bedrijf per week in `capaciteit_weken` (de stand van de bouw bij Solutions,
 * zodat "4 weken op rij rood" ook achteraf te zien is). Nooit iets ingepland.
 * Lukt een lezing niet, dan een fout: zonder de agenda of de beschikbaarheid leek een gewone week rood.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

export type MediaWeek = Capaciteit & { week: string; rood: boolean }
export type CapaciteitV3 = { bouw: BouwRij[]; solutionsRood: boolean; media: MediaWeek[]; mediaPersonen: string[]; weken: number }

/** Enkel de bouw bij Solutions (licht, voor het belletje): wie meer in bouw of in de wachtrij heeft dan hij tegelijk aankan. */
export async function bouwNu(admin: Admin): Promise<BouwRij[]> {
  const [ws, wfs] = await Promise.all([
    admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle(),
    admin.from('ngs_workflows').select('naam, verantwoordelijke, fase').is('verwijderd_op', null).in('fase', ['gepland', 'bouw']).limit(2000),
  ])
  stopBijLeesfout(ws, wfs)
  const w = leesWerking(ws.data?.value)
  return bouwStand(w.capaciteit, (wfs.data ?? []) as never, w.levering.verantwoordelijke)
}

export async function capaciteitV3(admin: Admin): Promise<CapaciteitV3> {
  const w = leesWerking(rijOfFout<{ value: unknown } | null>(await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle())?.value)
  const n = w.aanwerven.rode_weken
  const weken = vorigeWeken(vandaag(), n)
  const van = weken[weken.length - 1]
  const tot = dagenVanWeek(weken[0])[6]
  const mediaNamen = [...new Set(Object.values(w.planning).map((x) => x.trim()).filter(Boolean))]

  const [wfs, personen, beschikbaarheid, items] = await Promise.all([
    alleRijen((a, b) => admin.from('ngs_workflows').select('id, naam, verantwoordelijke, fase').is('verwijderd_op', null).in('fase', ['gepland', 'bouw']).order('id').range(a, b)),
    appPersonen(admin),
    laadBeschikbaarheid(admin, { streng: true }),
    alleRijen((a, b) => admin.from('ag_items').select('id, start_op, eind_op, heel_dag, deadline_op, ag_toegewezen(persoon_id)').is('verwijderd_op', null)
      .gte('start_op', `${van}T00:00:00Z`).lte('start_op', `${tot}T23:59:59Z`).not('eind_op', 'is', null).order('id').range(a, b)),
  ])
  const bouw = bouwStand(w.capaciteit, wfs as never, w.levering.verantwoordelijke)
  const solutionsRood = bouw.some((b) => b.rood)

  // Media: wie Media doet (Instellingen → Werking → wie doet wat), gepland tegenover beschikbaar in de teamagenda.
  const ids = mediaNamen.map((naam) => kiesPersoon(personen as never, { naam })).filter((x): x is string => !!x)
  const lijst = (items as { start_op: string; eind_op: string; heel_dag: boolean; deadline_op: string | null; ag_toegewezen: { persoon_id: string }[] | null }[])
    .map((i) => ({ ...i, toegewezen: (i.ag_toegewezen ?? []).map((t) => t.persoon_id) }))
  const media: MediaWeek[] = weken.map((week) => {
    const dagen = dagenVanWeek(week)
    const gepland = ids.reduce((t, id) => t + geplandMinuten(lijst as never, id, dagen), 0)
    const beschikbaar = ids.reduce((t, id) => t + beschikbaarMinuten(beschikbaarheid as never, id, dagen), 0)
    const c = capaciteit(gepland, beschikbaar)
    return { ...c, week, rood: c.over }
  })

  // De stand van deze week bewaren (Solutions en Media), voor de telling van rode weken.
  const deze = maandag(vandaag())
  await admin.from('capaciteit_weken').upsert([
    { bedrijf: 'nextgensolutions', week: deze, rood: solutionsRood, details: { bouw: bouw.map((b) => ({ naam: b.naam, inBouw: b.inBouw, wachtrij: b.wachtrij, tegelijk: b.tegelijk })) }, bijgewerkt_op: new Date().toISOString() },
    { bedrijf: 'nextgenmedia', week: deze, rood: media[0]?.rood ?? false, details: { gepland: media[0]?.gepland ?? 0, beschikbaar: media[0]?.beschikbaar ?? 0 }, bijgewerkt_op: new Date().toISOString() },
  ], { onConflict: 'bedrijf,week' }).then(() => null, () => null)

  return { bouw, solutionsRood, media, mediaPersonen: mediaNamen, weken: n }
}

/** Hoeveel weken op rij elk bedrijf rood stond (Solutions uit de bewaarde weken, Media uit de agenda). */
export async function rodeWeken(admin: Admin): Promise<{ nextgenmedia: number; nextgensolutions: number; drempel: number }> {
  const stand = await capaciteitV3(admin)
  const { data } = await admin.from('capaciteit_weken').select('week, rood').eq('bedrijf', 'nextgensolutions').order('week', { ascending: false }).limit(stand.weken)
  return {
    nextgenmedia: wekenOpRijRood(stand.media),
    nextgensolutions: wekenOpRijRood(((data ?? []) as { week: string; rood: boolean }[])),
    drempel: stand.weken,
  }
}

/** "Tijd om aan te werven" voor de verantwoordelijke van de tak die zoveel weken op rij rood stond. */
export async function aanwervenMeldingVoor(admin: Admin, ikNaam: string | null): Promise<{ id: string; kind: string; priority: 'high'; title: string; date: string | null; href: string }[]> {
  if (!ikNaam) return []
  const w = leesWerking(rijOfFout<{ value: unknown } | null>(await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle())?.value)
  const mijn = (['nextgenmedia', 'nextgensolutions'] as const).filter((t) => zelfdePersoon(t === 'nextgenmedia' ? w.domeinen.media : w.domeinen.solutions, ikNaam))
  if (!mijn.length) return []
  const r = await rodeWeken(admin)
  return mijn.filter((t) => r[t] >= r.drempel).map((t) => ({
    id: `aanwerven:${t}:${maandag(vandaag())}`, kind: 'personeel', priority: 'high' as const,
    title: `Tijd om aan te werven: ${t === 'nextgenmedia' ? 'Media' : 'Solutions'} staat al ${r[t]} weken op rij in het rood.`,
    date: null, href: '/admin/instellingen?tab=medewerkers&nieuw=1',
  }))
}
