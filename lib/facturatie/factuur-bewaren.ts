import { randomUUID } from 'node:crypto'
import { rijOfFout } from '@/lib/leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Een factuur die de app zelf klaarzet (uit een contract, een brandingofferte, een audit of een workflow) met haar regels
 * bewaren, of helemaal niet: zonder regels klopt het bedrag wel, maar mist de omschrijving en dat valt niemand op.
 * Lukt het niet, dan volgt één nieuwe poging. `invoeg` bewaart de factuur en geeft haar id, of 'dubbel' als de sleutel
 * al bestaat. Geeft het id, 'dubbel' als iemand anders ze al maakte, of gooit de fout: dan staat er niets, behalve als de
 * databank net daarna helemaal wegviel (een factuur zonder regels; na het tekenen vult de planner die aan).
 */
export async function bewaarMetRegels<A extends Admin>(
  admin: A, rij: Record<string, unknown>, regels: Record<string, unknown>[], invoeg: (admin: A, rij: Record<string, unknown>) => Promise<string | 'dubbel'>,
): Promise<string | 'dubbel'> {
  // Eigen id: kwam het antwoord van een poging niet terug, dan weten we bij de volgende of de factuur van ons is.
  const id = randomUUID()
  for (let poging = 1; ; poging++) {
    try {
      let echt = await invoeg(admin, { id, ...rij })
      if (echt === 'dubbel') {
        if (poging === 1 || !rijOfFout(await admin.from('invoices').select('id').eq('id', id).maybeSingle())) return 'dubbel'
        if ((rijOfFout(await admin.from('invoice_lines').select('id').eq('invoice_id', id).limit(1)) as unknown[] | null)?.length) return id
        echt = id
      }
      const { error } = await admin.from('invoice_lines').insert(regels.map((r) => ({ invoice_id: echt, ...r })))
      if (!error) return echt
      await admin.from('invoices').delete().eq('id', echt).eq('status', 'te_versturen')
      throw new Error(error.message)
    } catch (e) {
      if (poging > 1) throw e
    }
  }
}
