import 'server-only'
import { leesWerking, isEigenaar, verantwoordelijkeVanDomein, type WerkingInstellingen } from '@/lib/werking/instellingen'
import { alleRijen } from '@/lib/alle-rijen'
import { laadDeliverables } from '@/lib/bedrijven/server'
import { maandStand, type Deliverable } from '@/lib/bedrijven/deliverables'
import { perWeek, weken, leesScorecard, type Week, type CijferKey } from './model'
import { hoogsteRang, trechterSolutions, doelCalculator, jaardoelVoor, capaciteit, type Trechter, type Calculator, type CapaciteitRij, type Scenario } from './doelen'

/**
 * Nieuwe werking fase 8: de cijfers achter de scorecard van Marco, Bram en
 * Chiara, de trechter en de doelcalculator van Solutions, en de bouwcapaciteit.
 * Enkel lezen; niets wordt aangepast.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

const veilig = async <T,>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> => {
  try { const r = await q; return r.error ? [] : (r.data ?? []) } catch { return [] }
}
const brussel = (ts: string | null | undefined) => (ts ? new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }) : null)
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const maandPlus = (m: string, n: number) => { const [j, mm] = m.split('-').map(Number); return new Date(Date.UTC(j, mm - 1 + n, 1)).toISOString().slice(0, 7) }

export async function leesWerkingUit(admin: Admin): Promise<WerkingInstellingen> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  return leesWerking(data?.value)
}

/** Alles, ook boven de 1000 rijen; lukt het lezen niet, dan leeg zoals bij `veilig`. */
const alles = <T,>(maak: Parameters<typeof alleRijen>[0]): Promise<T[]> => alleRijen<T>(maak).catch(() => [])

/** Belnotities met een uitkomst vanaf `van`, bij de ABM-bedrijven van een bedrijf ("Voor: …"). De databank koppelt ze: een lijst telt duizenden leads. */
async function belletjesVoor(admin: Admin, bedrijf: 'nextgensolutions' | 'nextgenmedia', vanTs: string): Promise<string[]> {
  const notities = await alles<{ created_at: string }>((a, b) => admin.from('abm_notities').select('id, created_at, abm_bedrijven!inner(bedrijf)')
    .eq('abm_bedrijven.bedrijf', bedrijf).not('uitkomst', 'is', null).gte('created_at', vanTs).order('id').range(a, b))
  return notities.map((n) => n.created_at)
}
const belletjesSolutions = (admin: Admin, vanTs: string) => belletjesVoor(admin, 'nextgensolutions', vanTs)

/** Verkoopafspraken in Calendar voor NextGenMedia, op de dag dat ze gezet werden (niet geannuleerd). */
async function afsprakenMedia(admin: Admin, vanTs: string): Promise<string[]> {
  const [pipes, afspraken, bel] = await Promise.all([
    veilig<{ id: string; key: string }>(admin.from('sales_pipelines').select('id, key')),
    veilig<{ created_at: string; status: string | null; pipeline_id: string | null }>(admin.from('sales_appointments').select('created_at, status, pipeline_id').gte('created_at', vanTs).limit(20000)),
    // Sinds 15 dec 2026 ook de afspraken uit de bellijsten (Verkoop) voor NextGenMedia.
    alles<{ created_at: string }>((a, b) => admin.from('abm_notities').select('id, created_at, abm_bedrijven!inner(bedrijf, afspraak_op)')
      .eq('abm_bedrijven.bedrijf', 'nextgenmedia').not('abm_bedrijven.afspraak_op', 'is', null).eq('uitkomst', 'afspraak').gte('created_at', vanTs).order('id').range(a, b)),
  ])
  const media = new Set(pipes.filter((p) => p.key === 'nextgenmedia').map((p) => p.id))
  return [
    ...afspraken.filter((a) => a.pipeline_id && media.has(a.pipeline_id) && a.status !== 'cancelled').map((a) => a.created_at),
    ...bel.map((n) => n.created_at),
  ]
}

export type NieuweCijfers = Partial<Record<CijferKey, (number | null)[]>>

/** De tien cijfers van fase 8, per week. */
export async function nieuweCijfers(admin: Admin, w: Week[]): Promise<NieuweCijfers> {
  const van = w[0].van, vanTs = `${van}T00:00:00Z`, tot = w[w.length - 1].tot
  // De maand na de maand van elke week (week tot zo 29 nov → december).
  const doelMaanden = w.map((x) => maandPlus(x.tot.slice(0, 7), 1))
  const eersteDoel = doelMaanden[0], laatsteDoel = maandPlus(doelMaanden[doelMaanden.length - 1], 1)
  const [werking, belletjes, fases, wfs, care, contracten, reeksen, social, items, klanten, catalogus, goed, belMedia, afsprMedia, gezet] = await Promise.all([
    leesWerkingUit(admin),
    belletjesSolutions(admin, vanTs),
    veilig<{ deal_id: string; naar: string; op: string }>(admin.from('ngs_deal_fases').select('deal_id, naar, op').gte('op', vanTs).limit(20000)),
    veilig<{ oplevering_op: string | null }>(admin.from('ngs_workflows').select('oplevering_op').is('verwijderd_op', null).gte('oplevering_op', vanTs).limit(5000)),
    veilig<{ maandbedrag: number | null; care_contract: boolean | null; created_at: string; gearchiveerd_op: string | null }>(admin.from('ngs_care').select('maandbedrag, care_contract, created_at, gearchiveerd_op').limit(5000)),
    veilig<{ client_id: string | null; signed_at: string | null }>(admin.from('contracts').select('client_id, signed_at').eq('bedrijf', 'nextgenmedia').not('signed_at', 'is', null).limit(20000)),
    veilig<{ amount_excl: number | null; start_month: string | null; end_month: string | null; active: boolean | null }>(admin.from('recurring_invoices').select('amount_excl, start_month, end_month, active').eq('bedrijf', 'nextgenmedia').is('deleted_at', null).limit(5000)),
    veilig<{ client_id: string }>(admin.from('client_services').select('client_id').eq('service_slug', 'social-media').eq('active', true)),
    alles<{ client_id: string; planned_date: string; content_type: string | null; created_at: string }>((a, b) => admin.from('social_content_items').select('id, client_id, planned_date, content_type, created_at').gte('planned_date', `${eersteDoel}-01`).lt('planned_date', `${laatsteDoel}-01`).order('id').range(a, b)),
    veilig<{ id: string; media_pakket: string | null }>(admin.from('clients').select('id, media_pakket').not('media_pakket', 'is', null)),
    laadDeliverables(admin as never).catch(() => ({} as Record<string, Deliverable[]>)),
    veilig<{ ter_goedkeuring_op: string | null; reviewed_at: string | null }>(admin.from('social_content_items').select('ter_goedkeuring_op, reviewed_at').in('status', ['approved', 'scheduled', 'published']).is('stil_goedgekeurd_op', null).not('ter_goedkeuring_op', 'is', null).gte('reviewed_at', vanTs).limit(20000)),
    belletjesVoor(admin, 'nextgenmedia', vanTs),
    afsprakenMedia(admin, vanTs),
    veilig<{ id: string; gezet_door: string | null }>(admin.from('ngs_deals').select('id, gezet_door').not('gezet_door', 'is', null).limit(5000)),
  ])
  const telFase = (f: string) => perWeek(fases.filter((x) => x.naar === f).map((x) => ({ datum: brussel(x.op) })), w)

  // Stand op het einde van elke week.
  const stand = (f: (eind: string) => number) => w.map((x) => Math.round(f(x.tot) * 100) / 100)
  const carePerWeek = stand((eind) => care.filter((c) => c.care_contract && (Number(c.maandbedrag) || 0) > 0 && (brussel(c.created_at) ?? '') <= eind && (!c.gearchiveerd_op || (brussel(c.gearchiveerd_op) ?? '') > eind)).reduce((s, c) => s + Number(c.maandbedrag), 0))
  const mediaPerWeek = stand((eind) => {
    const m = eind.slice(0, 7)
    return reeksen.filter((r) => r.start_month && r.start_month <= m && (r.end_month ? r.end_month >= m : r.active !== false)).reduce((s, r) => s + (Number(r.amount_excl) || 0), 0)
  })

  // Nieuwe Media-klanten: de week van het eerste getekende contract van NextGenMedia.
  const eerste = new Map<string, string>()
  for (const c of contracten) { if (!c.client_id || !c.signed_at) continue; const d = brussel(c.signed_at)!; const o = eerste.get(c.client_id); if (!o || d < o) eerste.set(c.client_id, d) }

  // Content op schema: voor de maand na elke week, wat er toen gepland stond tegenover wat afgesproken is.
  const pakketVan = new Map(klanten.map((k) => [k.id, werking.media.pakketten.find((p) => p.key === k.media_pakket) ?? null]))
  const catalogusDeliv = Object.entries(catalogus).filter(([slug]) => slug.startsWith('social')).flatMap(([, l]) => l).filter((d) => d.per === 'maand')
  const afspraakVan = (cid: string): Deliverable[] => {
    const p = pakketVan.get(cid)
    if (p) return ([['posts', p.posts], ['reels', p.reels], ['stories', p.stories]] as const).filter(([, n]) => n > 0).map(([wat, aantal]) => ({ aantal, wat, per: 'maand' as const }))
    return catalogusDeliv
  }
  const socialKlanten = [...new Set(social.map((s) => s.client_id))]
  const opSchema = w.map((x, i) => {
    const maand = doelMaanden[i]
    const eindTs = `${x.tot}T23:59:59Z`
    let gepland = 0, afgesproken = 0
    for (const cid of socialKlanten) {
      const deliv = afspraakVan(cid)
      if (!deliv.length) continue
      const eigen = items.filter((it) => it.client_id === cid && it.created_at <= eindTs)
      for (const s of maandStand(deliv, eigen, maand)) { afgesproken += s.afgesproken; gepland += Math.min(s.gepland, s.afgesproken) }
    }
    return afgesproken ? Math.round((gepland / afgesproken) * 100) : null
  })

  // Tijd tot goedkeuring: gemiddeld per week van het akkoord.
  const tijd = w.map((x) => {
    const dagen = goed.flatMap((g) => {
      const d = brussel(g.reviewed_at)
      if (!d || d < x.van || d > x.tot || !g.ter_goedkeuring_op || !g.reviewed_at) return []
      const n = (Date.parse(g.reviewed_at) - Date.parse(g.ter_goedkeuring_op)) / 86_400_000
      return n >= 0 ? [n] : []
    })
    return dagen.length ? Math.round((dagen.reduce((s, n) => s + n, 0) / dagen.length) * 10) / 10 : null
  })

  // Afspraken voor Solutions gezet door de verantwoordelijke van Media (veld "Afspraak gezet door").
  const mediaEigenaar = verantwoordelijkeVanDomein(werking, 'media')
  const doorMedia = new Set(gezet.filter((d) => isEigenaar(mediaEigenaar, d.gezet_door)).map((d) => d.id))

  return {
    belletjes_solutions: perWeek(belletjes.map((b) => ({ datum: brussel(b) })), w),
    belletjes_media: perWeek(belMedia.map((b) => ({ datum: brussel(b) })), w),
    afspraken_media: perWeek(afsprMedia.map((b) => ({ datum: brussel(b) })), w),
    afspraken_gezet_door: perWeek(fases.filter((x) => x.naar === 'afspraak' && doorMedia.has(x.deal_id)).map((x) => ({ datum: brussel(x.op) })), w),
    afspraken_solutions: telFase('afspraak'),
    voorstellen_solutions: telFase('voorstel'),
    audits_verkocht: telFase('audit'),
    workflows_opgeleverd: perWeek(wfs.map((r) => ({ datum: brussel(r.oplevering_op) })), w),
    care_per_maand: carePerWeek,
    nieuwe_media_klanten: perWeek([...eerste.values()].filter((d) => d >= van && d <= tot).map((d) => ({ datum: d })), w),
    terugkerend_media: mediaPerWeek,
    content_op_schema: opSchema,
    tijd_tot_goedkeuring: tijd,
  }
}

// ── Trechter en doelcalculator (Cijfers van Solutions) ──────────────────────

export type SolutionsDoelen = {
  periode: { van: string; tot: string }
  trechter: Trechter
  /** Eén per jaardoel (scenario voorzichtig), met daarnaast het scenario goed; `standaard` = het eerstvolgende jaar. */
  calculators: (Calculator & { media: number; care: number; goed: Calculator })[]
  standaard: number | null
  belletjesPerWeek: number
}

/** Trechter van de laatste 13 weken en de calculator per jaardoel. */
export async function solutionsDoelen(admin: Admin): Promise<SolutionsDoelen> {
  const w = weken(vandaagBrussel(), 13)
  const van = w[0].van, vanTs = `${van}T00:00:00Z`, tot = w[w.length - 1].tot
  const [werking, sc, belletjes, deals, wfs, care, reeksen] = await Promise.all([
    leesWerkingUit(admin),
    admin.from('app_settings').select('value').eq('key', 'scorecard').maybeSingle().then((r: { data: { value: unknown } | null }) => r.data?.value ?? null, () => null),
    belletjesSolutions(admin, vanTs),
    veilig<{ id: string; fase: string; created_at: string }>(admin.from('ngs_deals').select('id, fase, created_at').is('verwijderd_op', null).limit(5000)),
    veilig<{ deal_id: string | null; prijs: number | null }>(admin.from('ngs_workflows').select('deal_id, prijs').is('verwijderd_op', null).limit(5000)),
    veilig<{ maandbedrag: number | null; care_contract: boolean | null; gearchiveerd_op: string | null }>(admin.from('ngs_care').select('maandbedrag, care_contract, gearchiveerd_op').is('gearchiveerd_op', null).limit(5000)),
    veilig<{ amount_excl: number | null; start_month: string | null; end_month: string | null; active: boolean | null }>(admin.from('recurring_invoices').select('amount_excl, start_month, end_month, active').eq('bedrijf', 'nextgenmedia').is('deleted_at', null).limit(5000)),
  ])
  // Deals die in de periode binnenkwamen: het eerste moment in de geschiedenis, anders de aanmaak.
  const log = deals.length ? await veilig<{ deal_id: string; naar: string; op: string }>(admin.from('ngs_deal_fases').select('deal_id, naar, op').limit(20000)) : []
  const perDeal = new Map<string, { naar: string; op: string }[]>()
  for (const r of log) perDeal.set(r.deal_id, [...(perDeal.get(r.deal_id) ?? []), r])
  const cohort = deals.filter((d) => {
    const eerste = (perDeal.get(d.id) ?? []).map((r) => r.op).sort()[0] ?? d.created_at
    const dag = brussel(eerste) ?? ''
    return dag >= van && dag <= tot
  }).map((d) => ({ rang: hoogsteRang([d.fase, ...(perDeal.get(d.id) ?? []).map((r) => r.naar)]) })).filter((d) => d.rang >= 0)

  const D = werking.doelen
  const trechter = trechterSolutions(belletjes.length, cohort, wfs, D.trechter_doel)
  const standaard = jaardoelVoor(D.jaardoelen, vandaagBrussel())?.jaar ?? null

  // Terugkerend in het doeljaar: de maandreeksen van Media voor de maanden dat ze dat jaar lopen, en Care × 12.
  const maandenIn = (j: number, start: string | null, eind: string | null, actief: boolean | null) => {
    if (!start) return 0
    let n = 0
    for (let m = 1; m <= 12; m++) { const k = `${j}-${String(m).padStart(2, '0')}`; if (start <= k && (eind ? eind >= k : actief !== false)) n++ }
    return n
  }
  const careJaar = Math.round(care.filter((c) => c.care_contract).reduce((s, c) => s + (Number(c.maandbedrag) || 0), 0) * 12)
  const doelBelletjes = leesScorecard(sc).belletjes_solutions.doel
  const belletjesPerWeek = belletjes.length / w.length

  return {
    periode: { van, tot },
    trechter,
    calculators: D.jaardoelen.map((d) => {
      const media = Math.round(reeksen.reduce((s, r) => s + (Number(r.amount_excl) || 0) * maandenIn(d.jaar, r.start_month, r.end_month, r.active), 0))
      const reken = (scenario: Scenario) => doelCalculator({ jaar: d.jaar, jaardoel: d.bedrag, terugkerendPerJaar: media + careJaar, trechter, belletjesPerWeek, doelBelletjes, inst: D, scenario })
      return { ...reken('voorzichtig'), media, care: careJaar, goed: reken('goed') }
    }),
    standaard,
    belletjesPerWeek: Math.round(belletjesPerWeek * 10) / 10,
  }
}

// ── Bouwcapaciteit ──────────────────────────────────────────────────────────

export async function capaciteitStand(admin: Admin): Promise<CapaciteitRij[]> {
  const [werking, wfs] = await Promise.all([
    leesWerkingUit(admin),
    veilig<{ naam: string; verantwoordelijke: string | null; fase: string | null }>(admin.from('ngs_workflows').select('naam, verantwoordelijke, fase').is('verwijderd_op', null).in('fase', ['gepland', 'bouw']).limit(2000)),
  ])
  return capaciteit(werking.capaciteit, wfs, werking.levering.verantwoordelijke)
}
