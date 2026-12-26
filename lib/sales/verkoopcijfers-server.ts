import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { lijstOfFout } from '@/lib/leesfout'
import { laadReeksen } from '@/lib/agenda/team-server'
import { blokIntervallen } from '@/lib/agenda/reeksen'
import {
  mediaTrechter, solutionsTrechter, perBron, verliesRedenen, salesActiviteit, urenVan, salesUren, bereikteStap,
  type KaartKort, type DealKort, type AbmNotitie,
} from './verkoopcijfers'
import { kolomVan } from '@/lib/opdrachten-kanban'
import { brusselNaarIso, plusDagen } from '@/lib/personeel/tijd'

type Admin = ReturnType<typeof createAdminSupabaseClient>

/**
 * Verkoopcijfers (fase 6) voor een periode: alles op aanmaakdatum in die periode.
 * Enkel lezen. Kan één bron niet gelezen worden, dan een fout en geen cijfers die niet kloppen.
 */
export async function laadVerkoopcijfers(admin: Admin, van: string, tot: string) {
  // Van middernacht tot middernacht in België: een lead van nieuwjaarsnacht telt in het nieuwe jaar.
  const vanIso = brusselNaarIso(van, '00:00'), totIso = brusselNaarIso(plusDagen(tot, 1), '00:00')
  const [kaarten, deals, notities, afspraken, reeksen, personen] = await Promise.all([
    lijstOfFout(admin.from('opdrachten').select('status, bron, stop_reden, offerte_op, offerte_via, contract_id, created_at, bedrijf, merk').gte('created_at', vanIso).lt('created_at', totIso).limit(5000)),
    lijstOfFout(admin.from('ngs_deals').select('fase, bron, verloren_reden, created_at').is('verwijderd_op', null).gte('created_at', vanIso).lt('created_at', totIso).limit(5000)),
    alleRijen<AbmNotitie>((a, b) => admin.from('abm_notities').select('id, door, uitkomst, soort, created_at, abm_id').gte('created_at', vanIso).lt('created_at', totIso).order('id').range(a, b)),
    lijstOfFout(admin.from('sales_appointments').select('starts_at, ends_at, aanwezigheid, status').eq('aanwezigheid', 'gehouden').gte('starts_at', vanIso).lt('starts_at', totIso).limit(5000)),
    laadReeksen(admin, van, tot),
    lijstOfFout(admin.from('ag_personen').select('id, naam').limit(500)),
  ]) as [(KaartKort & { merk: string | null })[], DealKort[], AbmNotitie[], { starts_at: string; ends_at: string | null }[], Awaited<ReturnType<typeof laadReeksen>>, { id: string; naam: string }[]]

  const solutionsKaart = (k: { bedrijf: string | null; merk: string | null }) => (k.bedrijf ?? k.merk) === 'nextgensolutions'
  const media = kaarten.filter((k) => !solutionsKaart(k))
  const gewonnenKaart = (k: KaartKort) => bereikteStap(k) >= 3 && kolomVan(k.status) !== 'stopgezet'

  // Geplande salesuren = vaste blokken Sales in de agenda; gedaan = gehouden verkoopafspraken.
  const vanMs = Date.parse(vanIso), totMs = Date.parse(totIso)
  const salesReeksen = reeksen.filter((r) => r.soort === 'blok' && r.blok_type === 'sales')
  const perPersoon = personen.map((p) => ({ naam: p.naam, uren: urenVan(blokIntervallen(salesReeksen, p.id, vanMs, totMs)) })).filter((p) => p.uren > 0).sort((a, b) => b.uren - a.uren)
  const gepland = perPersoon.reduce((t, p) => t + p.uren, 0)
  const gedaan = urenVan(afspraken.map((a) => ({ start: Date.parse(a.starts_at), end: a.ends_at ? Date.parse(a.ends_at) : Date.parse(a.starts_at) + 30 * 60_000 })))

  return {
    media: mediaTrechter(media),
    solutions: solutionsTrechter(deals),
    solutionsKaarten: kaarten.length - media.length,
    bronnen: perBron([
      ...kaarten.map((k) => ({ bron: k.bron, gewonnen: gewonnenKaart(k), verloren: kolomVan(k.status) === 'stopgezet' })),
      ...deals.map((d) => ({ bron: d.bron, gewonnen: d.fase === 'won', verloren: d.fase === 'lost' })),
    ]),
    verlies: {
      media: verliesRedenen(media.filter((k) => kolomVan(k.status) === 'stopgezet').map((k) => k.stop_reden)),
      solutions: verliesRedenen(deals.filter((d) => d.fase === 'lost').map((d) => d.verloren_reden)),
    },
    activiteit: salesActiviteit(await metAbmBedrijf(admin, notities as (AbmNotitie & { abm_id?: string | null })[])),
    uren: { ...salesUren(gepland, gedaan), perPersoon, afspraken: afspraken.length },
  }
}
export type Verkoopcijfers = Awaited<ReturnType<typeof laadVerkoopcijfers>>

/** Het bedrijf van het ABM-bedrijf bij elke belnotitie (voor de activiteit per bedrijf). */
async function metAbmBedrijf(admin: Admin, notities: (AbmNotitie & { abm_id?: string | null })[]): Promise<AbmNotitie[]> {
  const ids = [...new Set(notities.map((n) => n.abm_id).filter((x): x is string => !!x))]
  if (!ids.length) return notities
  const per = new Map((await rijenBijIds<{ id: string; bedrijf: string | null }>(ids, (stuk, a, b) => admin.from('abm_bedrijven').select('id, bedrijf').in('id', stuk).order('id').range(a, b))).map((r) => [r.id, r.bedrijf]))
  return notities.map((n) => ({ ...n, bedrijf: n.abm_id ? per.get(n.abm_id) ?? null : null }))
}
