import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { normalizeInvoiceStatus } from '@/lib/invoices'
import { laadFactuurItem } from './item-server'
import type { ItemDetail } from './item-model'
import type { MaandInhoud } from './reeks'

type Admin = ReturnType<typeof createAdminSupabaseClient>

/**
 * Een gefactureerde maand zonder eigen factuur leest haar titel, artikelen, referentie en termijn bij de reeks. Roep dit op
 * vlak voor een reeks verandert: elke maand die de klant al kreeg, krijgt dan één keer haar eigen kopie van hoe ze nu is.
 * Lukt dat niet, dan een fout: de reeks verandert dan niet.
 */
export async function legMaandenVast(admin: Admin, recurringId: string): Promise<void> {
  const { data, error } = await admin.from('recurring_invoice_months').select('*').eq('recurring_id', recurringId).is('invoice_id', null)
  if (error) throw new Error(error.message)
  const open = ((data ?? []) as { id: string; month: string; status: string | null; factuur_inhoud?: unknown }[]).filter((m) => normalizeInvoiceStatus(m.status) === 'verstuurd' && !m.factuur_inhoud)
  for (let i = 0; i < open.length; i += 6) {
    await Promise.all(open.slice(i, i + 6).map(async (m) => {
      const r = await laadFactuurItem(admin, `rec:${recurringId}:${m.month.slice(0, 7)}`)
      const d = (r.body as { detail?: ItemDetail }).detail
      if (r.status !== 200 || !d) throw new Error('De maanden die al gefactureerd zijn, konden niet vastgelegd worden. Er is niets veranderd, probeer opnieuw.')
      const factuur_inhoud: MaandInhoud = { titel: d.titel, regels: d.regels, klant_referentie: d.klant_referentie, betaaltermijn: d.betaaltermijn, mededeling: d.mededeling }
      const { error: fout } = await admin.from('recurring_invoice_months').update({ factuur_inhoud }).eq('id', m.id).is('invoice_id', null)
      // Een databank zonder deze kolom: dan werkt het zoals vroeger.
      if (fout && !/factuur_inhoud/.test(fout.message)) throw new Error(fout.message)
    }))
  }
}
