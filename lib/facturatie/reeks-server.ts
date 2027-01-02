import 'server-only'
import { berekenRegel, normaliseerRegels } from '@/lib/facturen/regels'
import { btwOfStandaard, inclFromExcl, normalizeInvoiceStatus } from '@/lib/invoices'
import { stopBijLeesfout } from '@/lib/leesfout'
import { reeksLijnenMee } from './reeks'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Zet de artikelen van een reeks mee op het nieuwe bedrag of tarief, vóór de reeks zelf bewaard wordt
 * (mislukt het, dan is er niets half veranderd). Geeft een uitleg terug als het niet kan.
 */
export async function zetReeksLijnen(admin: Admin, recurringId: string, oud: { amount_excl: unknown; vat_pct: unknown }, nieuw: { excl: number; btw: number }): Promise<string | null> {
  const was = { excl: Number(oud.amount_excl) || 0, btw: btwOfStandaard(oud.vat_pct) }
  if (Math.abs(was.excl - nieuw.excl) <= 0.005 && was.btw === nieuw.btw) return null
  const { data, error } = await admin.from('invoice_lines').select('*').eq('recurring_id', recurringId).is('invoice_id', null).order('volgnr')
  if (error) throw new Error(error.message)
  const lijnen = ((data ?? []) as Record<string, unknown>[]).flatMap((l) => normaliseerRegels([l], was.btw).map((r) => ({ id: String(l.id), excl: berekenRegel(r).excl, btw_pct: r.btw_pct })))
  const plan = reeksLijnenMee(lijnen, was, nieuw)
  if ('fout' in plan) return plan.fout
  for (const l of plan.lijnen) {
    const { error: e } = await admin.from('invoice_lines').update({ ...l.patch, updated_at: new Date().toISOString() }).eq('id', l.id).eq('recurring_id', recurringId)
    if (e) throw new Error(e.message)
  }
  return null
}

type MetBtw = { lijnen: string[]; maanden: { id: string; status: string; excl: number | null }[] }

/** Wat in een reeks nog btw draagt: haar artikelen, en de maanden met een eigen bedrag die nog niet gefactureerd zijn. null = niets. */
export async function reeksMetBtw(admin: Admin, recurringId: string): Promise<MetBtw | null> {
  const [lijnen, maanden] = await Promise.all([
    admin.from('invoice_lines').select('id, btw_pct').eq('recurring_id', recurringId).is('invoice_id', null),
    admin.from('recurring_invoice_months').select('*').eq('recurring_id', recurringId).is('invoice_id', null),
  ])
  stopBijLeesfout(lijnen, maanden)
  const uit: MetBtw = {
    lijnen: ((lijnen.data ?? []) as { id: string; btw_pct: unknown }[]).filter((l) => Number(l.btw_pct) > 0).map((l) => l.id),
    maanden: ((maanden.data ?? []) as { id: string; status: string; amount_excl: unknown; vat_pct: unknown; verwijderd_op?: string | null }[])
      .filter((m) => !m.verwijderd_op && normalizeInvoiceStatus(m.status) === 'te_versturen' && Number(m.vat_pct) > 0)
      .map((m) => ({ id: m.id, status: m.status, excl: m.amount_excl == null ? null : Number(m.amount_excl) })),
  }
  return uit.lijnen.length || uit.maanden.length ? uit : null
}

/** Btw verlegd: die artikelen en maanden op 0%. Werd een maand intussen gefactureerd, dan blijft ze zoals ze is. */
export async function zetReeksOpNul(admin: Admin, wat: MetBtw): Promise<void> {
  for (const id of wat.lijnen) {
    const { error } = await admin.from('invoice_lines').update({ btw_pct: 0, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) throw new Error(error.message)
  }
  for (const m of wat.maanden) {
    const { error } = await admin.from('recurring_invoice_months').update({ vat_pct: 0, amount_incl: m.excl }).eq('id', m.id).eq('status', m.status).is('invoice_id', null)
    if (error) throw new Error(error.message)
  }
}

/** De reeks gaat van een klant in het buitenland naar een gewone klant: haar open maanden met een eigen bedrag krijgen weer btw. */
export async function zetReeksMaandenOpBtw(admin: Admin, recurringId: string, btw: number): Promise<void> {
  const { data, error } = await admin.from('recurring_invoice_months').select('*').eq('recurring_id', recurringId).is('invoice_id', null).eq('vat_pct', 0)
  stopBijLeesfout({ error })
  for (const m of (data ?? []) as { id: string; status: string; amount_excl: unknown; verwijderd_op?: string | null }[]) {
    if (m.verwijderd_op || normalizeInvoiceStatus(m.status) !== 'te_versturen') continue
    const { error: e } = await admin.from('recurring_invoice_months').update({ vat_pct: btw, amount_incl: m.amount_excl == null ? null : inclFromExcl(Number(m.amount_excl), btw) }).eq('id', m.id).eq('status', m.status).is('invoice_id', null)
    if (e) throw new Error(e.message)
  }
}
