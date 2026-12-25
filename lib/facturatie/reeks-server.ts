import 'server-only'
import { berekenRegel, normaliseerRegels } from '@/lib/facturen/regels'
import { btwOfStandaard } from '@/lib/invoices'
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
