import 'server-only'
import { billingDateFor, recurringActiveInMonth, inclFromExcl, normalizeInvoiceStatus, shiftYM, type RecurringInvoice } from '@/lib/invoices'
import { logAudit } from '@/lib/audit'
import { reeksMaandVertrokken } from '@/lib/facturen/nummer-vertrokken'
import { uitgegevenNummer } from '@/lib/facturatie/factuurnummer-server'
import { moetGezien, VerwijderFout } from '@/lib/facturen/verwijder'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'
import { vandaagBrussel, ymVan } from './planner-model'

/**
 * Terugkerende facturaties: stopzetten (nooit hard verwijderen) en de
 * maandstatus met momentopname. Er gaat niets naar ClickUp: de facturenlijst
 * en de planner zijn de werklijst.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }
type Actor = { id: string; email?: string | null }

export const ANNULERING_OPMERKING = 'Deze facturatieopdracht werd automatisch geannuleerd omdat de terugkerende facturatie in de applicatie werd verwijderd.'

async function klantNaam(admin: Admin, clientId: string | null): Promise<string> {
  if (!clientId) return 'Onbekende klant'
  try { const { data } = await admin.from('clients').select('company_name').eq('id', clientId).maybeSingle(); return data?.company_name ?? 'Onbekende klant' } catch { return 'Onbekende klant' }
}

/**
 * Veerkrachtige upsert (kolommen die nog niet gemigreerd zijn vallen weg). Met `enkelOpen` enkel zolang de maand open
 * staat: factureert een collega ze net nu, dan blijft ze staan.
 */
async function upsertMaand(admin: Admin, rij: Record<string, unknown>, enkelOpen = false): Promise<void> {
  const r = { ...rij }, tabel = () => admin.from('recurring_invoice_months')
  const zet = async () => {
    if (!enkelOpen) return tabel().upsert(r, { onConflict: 'recurring_id,month' })
    const open = await tabel().update(r).eq('recurring_id', r.recurring_id).eq('month', r.month).not('status', 'in', '(verstuurd,gefactureerd,betaald)').select('id')
    // Geen open rij: de maand heeft er nog geen, of ze is net gefactureerd (een tweede rij weigert de databank).
    return open.error || open.data?.length ? open : tabel().insert(r)
  }
  for (let i = 0; i < 8; i++) {
    const { error } = await zet()
    if (!error) return
    const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (col && col in r) { delete r[col]; continue }
    if (enkelOpen && error.code === '23505') throw new VerwijderFout('Dit item is intussen aangepast. Herlaad de pagina.')
    throw new Error(error.message)
  }
}

export type MaandStatusResultaat = { ok: true; taskId: null; warning: string | null }

/**
 * Status van één maand van een terugkerende facturatie. Bij 'verstuurd' wordt
 * het bedrag en de factuurdatum van dat moment vastgelegd (momentopname), zodat
 * een latere wijziging van de definitie de historiek niet meer raakt. Lukt een lezing
 * niet, dan leggen we niets vast: de maand kan een eigen bedrag of datum hebben.
 * `extra` gaat in dezelfde schrijfactie mee (bv. de verzenddatum): alles of niets.
 */
export async function zetMaandStatus(admin: Admin, recurringId: string, month: string, status: string, actor: Actor, extra: Record<string, unknown> = {}): Promise<MaandStatusResultaat> {
  const [reeks, eigen] = await Promise.all([
    admin.from('recurring_invoices').select('*').eq('id', recurringId).maybeSingle(),
    admin.from('recurring_invoice_months').select('*').eq('recurring_id', recurringId).eq('month', month).maybeSingle(),
  ])
  stopBijLeesfout(reeks, eigen)
  const r = reeks.data as RecurringInvoice | null, bestaand = eigen.data
  const datum = bestaand?.billing_date ?? (r ? billingDateFor(month, r.invoice_day) : null)
  const rij: Record<string, unknown> = { recurring_id: recurringId, month, status }
  if (status === 'verstuurd' && r) {
    const excl = bestaand?.amount_excl != null ? Number(bestaand.amount_excl) : Number(r.amount_excl) || 0
    const btw = bestaand?.vat_pct != null ? Number(bestaand.vat_pct) : Number(r.vat_pct) || 0
    Object.assign(rij, { amount_excl: excl, vat_pct: btw, amount_incl: inclFromExcl(excl, btw), billing_date: datum })
  }
  if (status !== 'geannuleerd') Object.assign(rij, { cancelled_at: null, cancelled_by_email: null })
  await upsertMaand(admin, { ...rij, ...extra })
  void actor
  return { ok: true, taskId: null, warning: null }
}

export type StopResultaat = {
  ok: true
  geannuleerdeMaanden: string[]
  behoudenMaanden: string[]
  eindmaand: string | null
  prognoseAangepast: boolean
}

/**
 * Terugkerende facturatie stopzetten ("verwijderen" in het scherm):
 *  - toekomstige en nog niet uitgevoerde maanden → 'geannuleerd'
 *  - de definitie krijgt einddatum = laatste uitgevoerde maand, plus deleted_at/door
 *  - uitgevoerde (verstuurde) maanden en hun facturen blijven staan
 *  - de automatisch aangemaakte prognose (revenue_entries) stopt op dezelfde maand
 * Er wordt niets hard verwijderd.
 */
export async function stopRecurring(admin: Admin, recurringId: string, actor: Actor, ip?: string | null, userAgent?: string | null): Promise<StopResultaat> {
  const { data: rec, error: recFout } = await admin.from('recurring_invoices').select('*').eq('id', recurringId).maybeSingle()
  nietTeLezen(recFout)
  const r = rec as (RecurringInvoice & { deleted_at?: string | null }) | null
  if (!r) throw new Error('Terugkerende facturatie niet gevonden.')
  const vandaag = vandaagBrussel()
  const vandaagYM = ymVan(vandaag)
  const { data: rijen, error: maandFout } = await admin.from('recurring_invoice_months').select('*').eq('recurring_id', recurringId)
  // Zonder de maanden zou de reeks stoppen vóór wat al gefactureerd is.
  if (maandFout) throw new Error(maandFout.message)
  type Rij = { month: string; status: string | null; invoice_id: string | null; billing_date: string | null }
  const maanden = (rijen ?? []) as Rij[]

  const uitgevoerd = maanden.filter((m) => normalizeInvoiceStatus(m.status) === 'verstuurd' || !!m.invoice_id).map((m) => m.month).sort()
  const laatsteUitgevoerd = uitgevoerd.length ? uitgevoerd[uitgevoerd.length - 1] : null
  const start = (r.start_month ?? '').slice(0, 7)
  const eindmaand = laatsteUitgevoerd ?? shiftYM(start || vandaagYM, -1)
  // Een maand die de klant al kreeg, valt niet weg omdat niemand ze markeerde.
  const vertrokken = await reeksMaandVertrokken(admin, recurringId, (m) => m > eindmaand)
  if (vertrokken) throw new Error(vertrokken)

  const teAnnuleren = maanden.filter((m) => m.month > eindmaand && normalizeInvoiceStatus(m.status) !== 'verstuurd' && m.status !== 'geannuleerd' && !m.invoice_id)
  const geannuleerd: string[] = []
  for (const m of teAnnuleren) {
    await upsertMaand(admin, {
      recurring_id: recurringId, month: m.month, status: 'geannuleerd',
      cancelled_at: new Date().toISOString(), cancelled_by_email: actor.email ?? null,
      billing_date: m.billing_date ?? billingDateFor(m.month, r.invoice_day),
    }, true)
    geannuleerd.push(m.month)
  }

  const patch: Record<string, unknown> = { end_month: eindmaand, deleted_at: new Date().toISOString(), deleted_by_email: actor.email ?? null }
  if (!laatsteUitgevoerd) patch.active = false
  {
    const p = { ...patch }
    for (let i = 0; i < 4; i++) {
      const { error } = await admin.from('recurring_invoices').update(p).eq('id', recurringId)
      if (!error) break
      const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
      if (col && col in p) { delete p[col]; continue }
      throw new Error(error.message)
    }
  }

  let prognoseAangepast = false
  if (r.revenue_id) {
    try {
      const { data: prog } = await admin.from('revenue_entries').select('id, type, notes, title, end_month').eq('id', r.revenue_id).maybeSingle()
      if (prog && prog.type === 'recurring' && (/automatisch/i.test(String(prog.notes ?? '')) || /automatische prognose/i.test(String(prog.title ?? '')))) {
        const nieuwEind = `${eindmaand}-01`
        if (!prog.end_month || String(prog.end_month).slice(0, 7) > eindmaand) {
          const { error } = await admin.from('revenue_entries').update({ end_month: nieuwEind }).eq('id', prog.id)
          prognoseAangepast = !error
        }
      }
    } catch { /* best-effort */ }
  }

  const behouden = maanden.filter((m) => !teAnnuleren.includes(m)).map((m) => m.month).sort()
  await logAudit({
    action: 'invoice.recurring.stopgezet', entityType: 'recurring_invoice', entityId: recurringId,
    summary: `Terugkerende facturatie stopgezet (${await klantNaam(admin, r.client_id)}, € ${Number(r.amount_excl).toFixed(2)}/maand): ${geannuleerd.length} toekomstige maand(en) geannuleerd, einde ${eindmaand}`,
    actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff',
    metadata: { geannuleerd, behouden, eindmaand, prognoseAangepast, revenue_id: r.revenue_id },
    ip: ip ?? null, userAgent: userAgent ?? null,
  })
  return { ok: true, geannuleerdeMaanden: geannuleerd, behoudenMaanden: behouden, eindmaand, prognoseAangepast }
}

/** Is een maand van een (eventueel gestopte) terugkerende facturatie nog actief? */
export const maandActief = (r: RecurringInvoice, month: string): boolean => recurringActiveInMonth(r, month)

/**
 * Eén maand van een reeks verwijderen ("Alleen dit item verwijderen"): de maand
 * krijgt verwijderd_op en duikt nooit meer op (ook niet na verversen). De reeks
 * zelf en de andere maanden blijven ongemoeid.
 */
export async function verwijderMaand(admin: Admin, recurringId: string, maand: string, actor: Actor, gezien?: unknown): Promise<void> {
  const { data: rec, error: recFout } = await admin.from('recurring_invoices').select('*').eq('id', recurringId).maybeSingle()
  nietTeLezen(recFout)
  const r = rec as RecurringInvoice | null
  if (!r) throw new Error('Terugkerende facturatie niet gevonden.')
  const { data: rij, error: leesFout } = await admin.from('recurring_invoice_months').select('status, invoice_id, billing_date').eq('recurring_id', recurringId).eq('month', maand).maybeSingle()
  stopBijLeesfout({ error: leesFout }) // haar eigen datum blijft bewaard
  moetGezien(gezien, rij?.status)
  const vertrokken = await reeksMaandVertrokken(admin, recurringId, (m) => m === maand)
  if (vertrokken) throw new Error(vertrokken)
  // Ook gemarkeerd als gefactureerd: wat de klant heeft, moet bewaard blijven.
  const weg = await uitgegevenNummer(admin, [`rec:${recurringId}:${maand}`])
  if (weg) throw new Error(`Deze factuur vertrok al als ${weg}. Een factuur die de klant heeft, moet bewaard blijven en kan je niet verwijderen.`)
  // Wat nog open stond, gaat enkel weg zolang het open staat.
  await upsertMaand(admin, {
    recurring_id: recurringId, month: maand, status: 'geannuleerd', verwijderd_op: new Date().toISOString(), verwijderd_door: actor.email ?? null,
    billing_date: rij?.billing_date ?? billingDateFor(maand, r.invoice_day),
  }, normalizeInvoiceStatus(rij?.status) !== 'verstuurd')
  await logAudit({
    action: 'invoice.recurring.maand_verwijderd', entityType: 'recurring_invoice', entityId: recurringId,
    summary: `Maand ${maand} van terugkerende facturatie verwijderd (${await klantNaam(admin, r.client_id)})`,
    actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', metadata: { maand, vorige_status: rij?.status ?? null },
  })
}

/**
 * "Dit item en toekomstige herhalingen verwijderen": de reeks stopt vóór
 * `maand`. Eerdere maanden blijven altijd staan. Een latere maand die al
 * gefactureerd is, blijft ook staan (de reeks loopt dan tot die maand, en de
 * niet-gefactureerde maanden daartussen worden als verwijderd gemarkeerd).
 * Verwijderde maanden komen nooit automatisch terug.
 */
export async function stopVanaf(admin: Admin, recurringId: string, maand: string, actor: Actor, gezien?: unknown): Promise<{ eindmaand: string; verwijderd: string[] }> {
  const { data: rec, error: recFout } = await admin.from('recurring_invoices').select('*').eq('id', recurringId).maybeSingle()
  nietTeLezen(recFout)
  const r = rec as (RecurringInvoice & { revenue_id?: string | null }) | null
  if (!r) throw new Error('Terugkerende facturatie niet gevonden.')
  const { data: rijen, error: maandFout } = await admin.from('recurring_invoice_months').select('month, status, invoice_id, billing_date').eq('recurring_id', recurringId)
  if (maandFout) throw new Error(maandFout.message)
  const vertrokken = await reeksMaandVertrokken(admin, recurringId, (m) => m >= maand)
  if (vertrokken) throw new Error(vertrokken)
  type Rij = { month: string; status: string | null; invoice_id: string | null; billing_date: string | null }
  const maanden = (rijen ?? []) as Rij[]
  moetGezien(gezien, maanden.find((m) => m.month === maand)?.status)
  const uitgevoerdNa = maanden.filter((m) => m.month >= maand && normalizeInvoiceStatus(m.status) === 'verstuurd').map((m) => m.month).sort()
  const vorige = shiftYM(maand, -1)
  const eindmaand = uitgevoerdNa.length ? uitgevoerdNa[uitgevoerdNa.length - 1] : vorige
  // Niet-gefactureerde maanden vanaf `maand` t.e.m. de nieuwe einde: als verwijderd markeren.
  const verwijderd: string[] = []
  for (let m = maand; m <= eindmaand; m = shiftYM(m, 1)) {
    if (uitgevoerdNa.includes(m)) continue
    if (!recurringActiveInMonth(r, m)) continue
    const rij = maanden.find((x) => x.month === m)
    await upsertMaand(admin, { recurring_id: recurringId, month: m, status: 'geannuleerd', verwijderd_op: new Date().toISOString(), verwijderd_door: actor.email ?? null, billing_date: rij?.billing_date ?? billingDateFor(m, r.invoice_day) }, true)
    verwijderd.push(m)
  }
  const start = (r.start_month ?? '').slice(0, 7)
  const patch: Record<string, unknown> = { end_month: eindmaand }
  if (start && eindmaand < start) { patch.active = false; patch.deleted_at = new Date().toISOString(); patch.deleted_by_email = actor.email ?? null }
  const { error } = await admin.from('recurring_invoices').update(patch).eq('id', recurringId)
  if (error) throw new Error(error.message)
  // De automatisch aangemaakte prognose stopt op dezelfde maand (zoals bij stopzetten).
  if (r.revenue_id) {
    try {
      const { data: prog } = await admin.from('revenue_entries').select('id, type, notes, title, end_month').eq('id', r.revenue_id).maybeSingle()
      if (prog && prog.type === 'recurring' && (/automatisch/i.test(String(prog.notes ?? '')) || /automatische prognose/i.test(String(prog.title ?? ''))) && (!prog.end_month || String(prog.end_month).slice(0, 7) > eindmaand)) {
        await admin.from('revenue_entries').update({ end_month: `${eindmaand}-01` }).eq('id', prog.id)
      }
    } catch { /* best-effort */ }
  }
  await logAudit({
    action: 'invoice.recurring.gestopt_vanaf', entityType: 'recurring_invoice', entityId: recurringId,
    summary: `Terugkerende facturatie (${await klantNaam(admin, r.client_id)}) verwijderd vanaf ${maand}: einde ${eindmaand}${verwijderd.length ? `, ${verwijderd.length} maand(en) verwijderd` : ''}`,
    actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', metadata: { vanaf: maand, eindmaand, verwijderd, behouden_gefactureerd: uitgevoerdNa },
  })
  return { eindmaand, verwijderd }
}
