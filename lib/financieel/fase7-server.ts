import 'server-only'
import { projectOnderwerp } from '@/lib/opdrachten-kanban'
import { maandIsGefactureerd } from '@/lib/invoices'
import { stopBijLeesfout } from '@/lib/leesfout'
import { metReeksContract, zonderWachtend } from '@/lib/facturen/wacht-op-contract'
import { openMaanden, type Reeks } from '@/lib/ritme/maandreeksen'
import type { RuweMaand } from '@/lib/omzet/analyse'
import { klantWaarde, margePerProject, kostTotaal, type GeldRij, type Waarde } from './fase7'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export const UURTARIEF_SLEUTEL = 'intern_uurtarief'
const UITGEREIKT = ['verstuurd', 'gefactureerd', 'betaald']
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

export async function leesUurtarief(admin: Admin): Promise<number | null> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', UURTARIEF_SLEUTEL).maybeSingle()
  stopBijLeesfout({ error })
  const n = Number((data?.value as { tarief?: unknown } | null)?.tarief)
  return Number.isFinite(n) && n > 0 ? n : null
}

export type KlantWaardeAntwoord = Waarde & { projecten: { id: string; naam: string; gefactureerd: number; kosten: number; marge: number; margePct: number | null }[]; uurtarief: number | null }

/**
 * Klantwaarde en marge van één klant (verbeterplan fase 7, punten 81 en 84).
 * Enkel lezen. Facturen = uitgereikte facturen (geen WAM of setter, geen
 * gecrediteerde) en gefactureerde maanden van terugkerende facturatie. Nog te
 * factureren = de open facturen en de open maanden van een reeks, zoals in
 * Facturen en de Werkvoorraad.
 * Kosten = kosten met deze klant (eenmalig of tot vandaag) en goedgekeurde
 * aankopen die nog geen kost werden. Uren = shoots en Solutions-stories,
 * enkel als er een intern uurtarief is.
 */
export async function klantWaardeVan(admin: Admin, clientId: string): Promise<KlantWaardeAntwoord> {
  const vandaag = vandaagBrussel()
  const kostenQ = async () => {
    const a = await admin.from('cost_entries').select('type, amount_excl, cost_date, start_date, end_date, billing_frequency, bedrijf, opdracht_id').eq('client_id', clientId)
    return a.error ? await admin.from('cost_entries').select('type, amount_excl, cost_date, start_date, end_date, billing_frequency, bedrijf').eq('client_id', clientId) : a
  }
  const [uurtarief, ...gelezen] = await Promise.all([
    leesUurtarief(admin),
    admin.from('invoices').select('id, amount_excl, invoice_date, status, kind, bedrijf, contract_id, voorstel_sleutel').eq('client_id', clientId).limit(2000),
    admin.from('recurring_invoices').select('id, client_id, description, service_slug, bedrijf, contract_id, amount_excl, start_month, end_month, invoice_day, active, deleted_at').eq('client_id', clientId),
    kostenQ(),
    admin.from('purchases').select('amount_excl, entry_date, bedrijf, opdracht_id, status, cost_entry_id, deleted_at').eq('client_id', clientId),
    admin.from('opdrachten').select('id, titel, diensten, contract_id').eq('client_id', clientId),
    admin.from('shoot_briefings').select('tijd_rijden_min, tijd_shoot_min, tijd_nabewerking_min, status').eq('client_id', clientId),
    admin.from('ngs_projecten').select('id').eq('client_id', clientId).is('gearchiveerd_op', null),
  ])
  // Niet te lezen is geen € 0: dan liever een fout dan een verkeerde marge.
  stopBijLeesfout(...gelezen)
  const [{ data: inv }, { data: reeksen }, { data: kos }, { data: aank }, { data: kaarten }, { data: shoots }, { data: ngs }] = gelezen
  const kaartVanContract = new Map(((kaarten ?? []) as { id: string; contract_id: string | null }[]).filter((k) => k.contract_id).map((k) => [k.contract_id!, k.id]))
  type Factuur = { id: string; amount_excl: number | null; invoice_date: string | null; status: string | null; kind: string | null; bedrijf: string | null; contract_id: string | null; voorstel_sleutel: string | null }
  const rs = (reeksen ?? []) as (Reeks & { contract_id: string | null })[]
  const vanMaanden = rs.length ? await admin.from('recurring_invoice_months').select('recurring_id, month, status, amount_excl, billing_date, invoice_id, verwijderd_op').in('recurring_id', rs.map((r) => r.id)) : { data: [] }
  stopBijLeesfout(vanMaanden)
  const maanden = (vanMaanden.data ?? []) as (RuweMaand & { invoice_id: string | null })[]
  const per = new Map(rs.map((r) => [r.id, r]))
  const alle = metReeksContract((inv ?? []) as Factuur[], rs, maanden)
  const isOpen = (f: Factuur) => f.status === 'te_versturen'
  const facturen: GeldRij[] = [], gepland: GeldRij[] = []
  for (const f of [...alle.filter((x) => !isOpen(x)), ...await zonderWachtend(admin, alle.filter(isOpen))]) {
    const kind = String(f.kind ?? 'client')
    if (kind === 'wam' || kind.startsWith('setter')) continue
    const r: GeldRij = { bedrijf: f.bedrijf, bedrag: Number(f.amount_excl) || 0, datum: f.invoice_date, project: f.contract_id ? kaartVanContract.get(f.contract_id) ?? null : null }
    if (UITGEREIKT.includes(String(f.status))) facturen.push(r)
    else if (f.status === 'te_versturen') gepland.push(r)
  }
  for (const m of maanden) {
    if (!maandIsGefactureerd(m)) continue
    const r = per.get(m.recurring_id)
    facturen.push({ bedrijf: r?.bedrijf ?? null, bedrag: Number(m.amount_excl ?? r?.amount_excl) || 0, datum: `${m.month.slice(0, 7)}-01`, project: r?.contract_id ? kaartVanContract.get(r.contract_id) ?? null : null })
  }
  for (const m of openMaanden(await zonderWachtend(admin, rs), maanden, vandaag.slice(0, 7))) gepland.push({ bedrijf: m.bedrijf, bedrag: m.amount_excl, datum: m.invoice_date, project: null })
  type KostRij = Parameters<typeof kostTotaal>[0] & { bedrijf: string | null; opdracht_id?: string | null }
  const kosten: GeldRij[] = ((kos ?? []) as KostRij[])
    .map((c) => ({ bedrijf: c.bedrijf, bedrag: kostTotaal(c, vandaag), datum: c.cost_date ?? c.start_date ?? null, project: c.opdracht_id ?? null }))
    .filter((c) => c.bedrag > 0)
  for (const a of (aank ?? []) as { amount_excl: number | null; entry_date: string | null; bedrijf: string | null; opdracht_id: string | null; status: string; cost_entry_id: string | null; deleted_at: string | null }[]) {
    if (a.deleted_at || a.cost_entry_id || !['approved', 'approved_under_threshold'].includes(a.status)) continue
    kosten.push({ bedrijf: a.bedrijf, bedrag: Number(a.amount_excl) || 0, datum: a.entry_date, project: a.opdracht_id })
  }
  let minuten = 0
  for (const s of (shoots ?? []) as { tijd_rijden_min: number | null; tijd_shoot_min: number | null; tijd_nabewerking_min: number | null; status: string | null }[]) {
    if (s.status === 'geannuleerd') continue
    minuten += (s.tijd_rijden_min ?? 0) + (s.tijd_shoot_min ?? 0) + (s.tijd_nabewerking_min ?? 0)
  }
  let uren = minuten / 60
  const ngsIds = ((ngs ?? []) as { id: string }[]).map((p) => p.id)
  if (ngsIds.length) {
    const st = await admin.from('ngs_user_stories').select('bestede_uren').in('project_id', ngsIds).is('verwijderd_op', null)
    stopBijLeesfout(st)
    uren += ((st.data ?? []) as { bestede_uren: number | null }[]).reduce((t, x) => t + Number(x.bestede_uren ?? 0), 0)
  }
  const w = klantWaarde({ facturen, gepland, kosten, uren, uurtarief })
  const naam = new Map(((kaarten ?? []) as { id: string; titel: string | null; diensten: string[] | null }[]).map((k) => [k.id, projectOnderwerp(k.diensten, k.titel) || k.titel || 'Project']))
  const projecten = margePerProject(facturen, kosten).map((p) => ({ id: p.project, naam: naam.get(p.project) ?? 'Project', gefactureerd: p.gefactureerd, kosten: p.kosten, marge: p.marge, margePct: p.margePct }))
  return { ...w, projecten, uurtarief }
}
