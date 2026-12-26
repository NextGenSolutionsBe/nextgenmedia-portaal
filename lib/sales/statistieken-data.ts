import 'server-only'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { getOrCreateSalesOrg } from '@/lib/sales/service'
import { listSalesMedewerkers } from '@/lib/sales/medewerkers'
import {
  bereken, bouwAccounts, kiesTrendPer, legacyGesprekken,
  type AccountRij, type LegacyGesprek, type StatActiviteit, type StatFilter, type StatLead, type StatMedewerker,
  type Statistieken, type TrendPer,
} from '@/lib/sales/statistieken'
import { laadAlleLopende, laadBeltijd } from '@/lib/sales/beltijd-data'
import { laadOpdrachtenPerLead } from '@/lib/sales/lead-opdrachten'
import { leadWaardeCents } from '@/lib/sales/opdrachten-model'
import { lijstOfFout } from '@/lib/leesfout'
import { brusselNaarIso, dagBrussel, plusDagen } from '@/lib/personeel/tijd'

/**
 * Het ophaalwerk achter de statistiekenpagina. Het rekenen zelf gebeurt in
 * lib/sales/statistieken.ts (puur, getest).
 *
 * BRON: sales_activiteiten (niet zacht verwijderd), gefilterd op het moment
 * van registreren. Oude belregistraties (sales_lead_events kind='call') van
 * vóór de eerste activiteitenrij tellen mee als telefoongesprek zonder duur.
 * Bestaat de tabel nog niet (migratie niet gedraaid), dan tellen enkel die
 * oude belregistraties.
 */

export type Periode = { van: Date; tot: Date }

/** De maand waarin `d` valt. */
export function maandPeriode(d = new Date()): Periode {
  const [jaar, maand] = dagBrussel(d).split('-').map(Number)
  const eerste = (n: number) => new Date(brusselNaarIso(new Date(Date.UTC(jaar, maand - 1 + n, 1)).toISOString().slice(0, 10), '00:00'))
  return { van: eerste(0), tot: eerste(1) }
}

const isDag = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

/** Losse datums uit de URL (tot en met), met de huidige maand als terugval. */
export function leesPeriode(van: string | null, tot: string | null): Periode {
  if (!isDag(van) || !isDag(tot)) return maandPeriode()
  const [start, eind] = van <= tot ? [van, tot] : [tot, van]
  return { van: new Date(brusselNaarIso(start, '00:00')), tot: new Date(brusselNaarIso(plusDagen(eind, 1), '00:00')) }
}

export type Filter = StatFilter & {
  periode: Periode
  trendPer?: TrendPer
  /**
   * Admin: ook het overzicht per account berekenen. Dan wordt alles geladen en
   * pas in het geheugen op de gekozen medewerker gefilterd.
   */
  accountsOverzicht?: boolean
}

export type Uitkomst = {
  stats: Statistieken
  medewerkers: StatMedewerker[]
  /** false = sales_activiteiten bestaat nog niet; enkel oude belregistraties. */
  metActiviteiten: boolean
  /** Eén rij per account (admin: iedereen; anders enkel jezelf), ongeacht de medewerkerfilter. */
  accounts: AccountRij[]
  /** false = sales_beltijd bestaat nog niet (migratie). */
  metBeltijd: boolean
}

const BLOK = 500
const PAGINA = 1000
const MAX_RIJEN = 50_000

function isTabelFout(msg: string): boolean {
  return /sales_activiteiten|does not exist|could not find|relation/i.test(msg)
}

export async function laadStatistieken(filter: Filter): Promise<Uitkomst> {
  const admin = createAdminSupabaseClient()
  const org = await getOrCreateSalesOrg()
  const vanIso = filter.periode.van.toISOString()
  const totIso = filter.periode.tot.toISOString()
  // In de query filteren kan enkel als er geen accountoverzicht nodig is.
  const qMedewerker = filter.accountsOverzicht ? undefined : filter.medewerkerId

  // ── 1) Wanneer begon de activiteitenregistratie? ─────────────────────────
  let metActiviteiten = true
  let eersteActiviteitOp: string | null = null
  {
    const { data, error } = await admin.from('sales_activiteiten')
      .select('created_at').order('created_at', { ascending: true }).limit(1).maybeSingle()
    if (error) {
      if (!isTabelFout(error.message)) throw new Error(error.message)
      metActiviteiten = false
    } else {
      eersteActiviteitOp = (data as { created_at: string } | null)?.created_at ?? null
    }
  }

  // ── 2) Activiteiten in de periode ────────────────────────────────────────
  const activiteiten: StatActiviteit[] = []
  if (metActiviteiten) {
    for (let van = 0; van < MAX_RIJEN; van += PAGINA) {
      let q = admin.from('sales_activiteiten')
        .select('id, lead_id, medewerker_id, medewerker_email, type, duur_seconden, uitkomst, afspraak_id, created_at, verwijderd_op')
        .is('verwijderd_op', null)
        .gte('created_at', vanIso).lt('created_at', totIso)
        .order('created_at', { ascending: true }).order('id', { ascending: true })
        .range(van, van + PAGINA - 1)
      if (qMedewerker) q = q.eq('medewerker_id', qMedewerker)
      const { data, error } = await q
      if (error) throw new Error(error.message)
      const stuk = (data ?? []) as StatActiviteit[]
      activiteiten.push(...stuk)
      if (stuk.length < PAGINA) break
    }
  }

  // ── 3) Oude belregistraties van vóór de eerste activiteit ────────────────
  const legacy: LegacyGesprek[] = []
  const legacyTot = eersteActiviteitOp && eersteActiviteitOp < totIso ? eersteActiviteitOp : totIso
  if (legacyTot > vanIso) {
    for (let van = 0; van < MAX_RIJEN; van += PAGINA) {
      let q = admin.from('sales_lead_events')
        .select('id, lead_id, actor_id, actor_email, created_at')
        .eq('kind', 'call')
        .gte('created_at', vanIso).lt('created_at', legacyTot)
        .order('created_at', { ascending: true }).order('id', { ascending: true })
        .range(van, van + PAGINA - 1)
      if (qMedewerker) q = q.eq('actor_id', qMedewerker)
      const { data, error } = await q
      if (error) throw new Error(error.message)
      const stuk = (data ?? []) as LegacyGesprek[]
      legacy.push(...stuk)
      if (stuk.length < PAGINA) break
    }
  }
  // ── 3b) Oude afspraken en sluitingen van vóór de eerste activiteit ────────
  // Afspraken staan in sales_appointments (geboekt door setter_id); gewonnen
  // en verloren stonden enkel als fasewissel op de tijdlijn. Zonder deze
  // terugval zou de historiek van vóór de activiteitenregistratie wegvallen.
  const historiek: StatActiviteit[] = []
  if (legacyTot > vanIso) {
    const afs = await lijstOfFout(admin.from('sales_appointments')
      .select('id, lead_id, setter_id, created_at, status')
      .gte('created_at', vanIso).lt('created_at', legacyTot).not('lead_id', 'is', null).limit(MAX_RIJEN))
    for (const a of afs as { id: string; lead_id: string; setter_id: string | null; created_at: string; status: string }[]) {
      if (qMedewerker && a.setter_id !== qMedewerker) continue
      historiek.push({ id: `legacy-afspraak-${a.id}`, lead_id: a.lead_id, medewerker_id: a.setter_id, type: 'afspraak_gepland', duur_seconden: null, uitkomst: null, afspraak_id: a.id, created_at: a.created_at, verwijderd_op: null })
    }
    let q = admin.from('sales_lead_events')
      .select('id, lead_id, actor_id, actor_email, to_stage, created_at')
      .eq('kind', 'stage').in('to_stage', ['won', 'gewonnen', 'lost', 'not_interested', 'verloren'])
      .gte('created_at', vanIso).lt('created_at', legacyTot).limit(MAX_RIJEN)
    if (qMedewerker) q = q.eq('actor_id', qMedewerker)
    const sluit = await lijstOfFout(q)
    for (const e of sluit as { id: string; lead_id: string; actor_id: string | null; actor_email: string | null; to_stage: string; created_at: string }[]) {
      historiek.push({ id: `legacy-fase-${e.id}`, lead_id: e.lead_id, medewerker_id: e.actor_id, medewerker_email: e.actor_email, type: e.to_stage === 'won' || e.to_stage === 'gewonnen' ? 'deal_gewonnen' : 'deal_verloren', duur_seconden: null, uitkomst: null, afspraak_id: null, created_at: e.created_at, verwijderd_op: null })
    }
  }
  const alles = [...activiteiten, ...legacyGesprekken(legacy, eersteActiviteitOp), ...historiek]

  // ── 4) De leads erbij (leadbron, dienst, dealwaarde), enkel van onze org ──
  const leadIds = [...new Set(alles.map((a) => a.lead_id).filter(Boolean))]
  const leads: StatLead[] = []
  let breed = true
  for (let i = 0; i < leadIds.length; i += BLOK) {
    const ids = leadIds.slice(i, i + BLOK)
    let rijen: Record<string, unknown>[] = []
    if (breed) {
      const { data, error } = await admin.from('sales_leads')
        .select('id, leadbron, dienst, deal_waarde_cents, labels')
        .eq('sales_client_id', org.id).in('id', ids)
      if (error) breed = false
      else rijen = (data ?? []) as Record<string, unknown>[]
    }
    if (!breed) {
      const { data, error } = await admin.from('sales_leads')
        .select('id, labels').eq('sales_client_id', org.id).in('id', ids)
      if (error) throw new Error(error.message)
      rijen = (data ?? []) as Record<string, unknown>[]
    }
    for (const r of rijen) {
      const labels = Array.isArray(r.labels) ? (r.labels as string[]) : []
      let bron = typeof r.leadbron === 'string' ? r.leadbron : null
      // Harrie-leads van vóór de leadbron-kolom herkennen aan hun label.
      if ((!bron || bron === 'outbound') && labels.includes('Harrie')) bron = 'harrie'
      leads.push({
        id: String(r.id),
        leadbron: bron,
        dienst: typeof r.dienst === 'string' ? r.dienst : null,
        deal_waarde_cents: typeof r.deal_waarde_cents === 'number' ? r.deal_waarde_cents : null,
      })
    }
  }
  // Waarde van een lead = som van zijn opdrachten, anders de dealwaarde —
  // dezelfde regel als op het bord (lib/sales/opdrachten-model.ts).
  try {
    const perLead = await laadOpdrachtenPerLead(admin, new Set(leads.map((l) => l.id)))
    if (perLead) for (const l of leads) {
      const lijst = perLead.get(l.id)
      if (lijst?.length) l.deal_waarde_cents = leadWaardeCents({ opdrachten: lijst, deal_waarde_cents: l.deal_waarde_cents })
    }
  } catch { /* opdrachten optioneel: dan de dealwaarde */ }
  const bekend = new Set(leads.map((l) => l.id))
  const eigen = alles.filter((a) => bekend.has(a.lead_id))

  // ── 5) Geannuleerde afspraken tellen niet ────────────────────────────────
  const afspraakIds = [...new Set(eigen.map((a) => a.afspraak_id).filter((x): x is string => !!x))]
  const geannuleerd: string[] = []
  for (let i = 0; i < afspraakIds.length; i += BLOK) {
    const data = await lijstOfFout(admin.from('sales_appointments')
      .select('id, status').in('id', afspraakIds.slice(i, i + BLOK)))
    for (const r of data as { id: string; status: string }[]) {
      if (r.status === 'cancelled') geannuleerd.push(r.id)
    }
  }

  const medewerkers = await listSalesMedewerkers()
  const dagen = Math.max(1, Math.round((filter.periode.tot.getTime() - filter.periode.van.getTime()) / 86_400_000))

  // ── 6) Gelogde beltijd (belsessies) in de periode ────────────────────────
  const beltijd = await laadBeltijd(admin, { van: filter.periode.van, tot: filter.periode.tot, medewerkerId: qMedewerker })
    .catch(() => null)
  const metBeltijd = beltijd !== null
  const lopend = metBeltijd ? (await laadAlleLopende(admin)).map((s) => s.medewerker_id) : []
  const nu = Date.now()

  const bron = {
    activiteiten: eigen,
    leads,
    medewerkers,
    geannuleerdeAfspraken: geannuleerd,
    trendPer: filter.trendPer ?? kiesTrendPer(dagen),
    beltijd: beltijd ?? undefined,
    nu,
  }
  const rest = { richting: filter.richting, dienst: filter.dienst, leadbron: filter.leadbron }
  const stats = bereken(bron, { ...rest, medewerkerId: filter.medewerkerId })

  // Het accountoverzicht negeert de medewerkerfilter (klik op een kaart = filter).
  let accounts: AccountRij[]
  if (filter.accountsOverzicht) {
    const alle = filter.medewerkerId ? bereken(bron, rest) : stats
    accounts = bouwAccounts(alle.perMedewerker, medewerkers, lopend, metBeltijd)
  } else {
    const ik = filter.medewerkerId
    const eigenLijst = ik ? medewerkers.filter((m) => m.id === ik) : []
    accounts = bouwAccounts(stats.perMedewerker.filter((r) => r.sleutel === ik), eigenLijst, lopend, metBeltijd)
  }

  return { stats, medewerkers, metActiviteiten, accounts, metBeltijd }
}
