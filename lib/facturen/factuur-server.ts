// Een verkoopfactuur voorbereiden (server-only): het item laden zoals het
// detailvenster, het nummer en de datum bepalen en alle controles draaien.
// Eén plek voor de pdf en voor Peppol, zodat beide exact dezelfde factuur zijn.
// Leest enkel.

import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { laadFactuurItem } from '@/lib/facturatie/item-server'
import { nummerAlGebruikt, nummerVanVertrek } from '@/lib/facturatie/factuurnummer-server'
import { dagBrussel, tabVan, vandaagBrussel, type PlannerStatus } from '@/lib/facturatie/planner-model'
import type { ItemDetail } from '@/lib/facturatie/item-model'
import { alMetNummer, vertrokOpAnder } from '@/lib/facturen/nummer-vertrokken'
import { berekenTotalen } from '@/lib/facturen/regels'
import { bouwFactuur, btwStand, euroBe, isFactuurMerk, merkVanBedrijf, waaromNul, type FactuurDocument, type FactuurMerk } from '@/lib/facturen/factuur-document'
import { controleerBtwNummer } from '@/lib/facturen/btw-controle-server'

type Admin = ReturnType<typeof createAdminSupabaseClient>

export type FactuurItem = {
  id: string; status: PlannerStatus; detail: ItemDetail; invoice_id: string | null; recurring_id: string | null; maand: string | null
  verzonden_op: string | null; bedrijf: string | null
  /** Het bedrag excl. btw zoals het bij het item staat (planner, omzet, contract). */
  bedrag_excl?: number | null
}

const GEBLOKKEERD: Partial<Record<PlannerStatus, string>> = {
  geannuleerd: 'Dit item is geannuleerd. Daar maak je geen factuur van.',
  gecrediteerd: 'Dit item is gecrediteerd. Daar maak je geen factuur van.',
  contract_vervallen: 'Het contract is geannuleerd of niet geaccepteerd. Deze factuur wordt niet verstuurd.',
}

export type Voorbereid = {
  item: FactuurItem
  gefactureerd: boolean
  nummer: string
  datum: string
  /** Het merk uit het bedrijf van de factuur (null = nog te kiezen). */
  standaard: FactuurMerk | null
  /** Het gekozen merk, anders het standaardmerk. */
  merk: FactuurMerk | null
  fouten: string[]
  waarschuwingen: string[]
  doc: FactuurDocument | null
  /** Onderneming in het buitenland met nog btw op de factuur: eerst op 0%. */
  verleggen: boolean
  /** Bewijs dat het btw-nummer geldig is (enkel bij verlegde btw). */
  btw_controle: string | null
}

/**
 * `veld` = het nummer uit het veld (Te factureren); bij Gefactureerd telt het
 * bewaarde nummer. De factuurdatum is vandaag, of de dag van factureren.
 */
export async function bereidFactuur(admin: Admin, o: { id: string; veld?: string | null; merk?: string | null }): Promise<{ status: number; body: Record<string, unknown> } | Voorbereid> {
  let r = await laadFactuurItem(admin, o.id)
  if (r.status === 200 && r.body.doorverwijzen) r = await laadFactuurItem(admin, String(r.body.doorverwijzen))
  if (r.status !== 200) return r
  const item = r.body as unknown as FactuurItem

  const fouten: string[] = []
  const blok = GEBLOKKEERD[item.status]
  if (blok) fouten.push(blok)

  const gefactureerd = tabVan({ status: item.status }) === 'gefactureerd'
  const veld = String(o.veld ?? '').trim().slice(0, 60)
  const bewaard = (item.detail.extern_factuurnummer ?? '').trim()
  let nummer = gefactureerd ? (bewaard || veld) : (veld || bewaard)
  if (nummer) {
    const zelf = item.invoice_id ? { invoice_id: item.invoice_id } : { recurring_id: item.recurring_id ?? undefined, maand: item.maand ?? undefined }
    const [waar, vertrok] = await Promise.all([
      // Een factuur die al vertrok, houdt haar eigen nummer: ook een schrijfwijze van vroeger die er twee keer staat.
      nummerAlGebruikt(admin, nummer, { ...zelf, bewaard: gefactureerd ? bewaard : null }),
      vertrokOpAnder(admin, nummer, item),
    ])
    if (waar) fouten.push(`Factuurnummer ${nummer} staat al op ${waar}. Kies het volgende nummer.`)
    // Ook een factuur die al gemaild is maar nog bij Te factureren staat, heeft haar nummer.
    else if (vertrok) fouten.push(`Factuurnummer ${nummer} staat al op een factuur die per mail of via Peppol vertrok. Kies het volgende nummer.`)
  }

  // Wat de klant krijgt, is wat overal in de app als bedrag staat. Een lijn die enkel intern bedoeld was
  // (Kosten en winst) mag dus nooit ongemerkt op de factuur komen.
  const artikelen = berekenTotalen(item.detail.regels).excl
  if (typeof item.bedrag_excl === 'number' && item.detail.regels.length > 0 && Math.abs(artikelen - item.bedrag_excl) > 0.02) {
    fouten.push(`De artikelen tellen op tot ${euroBe(artikelen)}, maar de factuur staat op ${euroBe(item.bedrag_excl)} excl. btw. Zet eerst de artikelen of het bedrag juist (Factuur bewerken).`)
  }

  // Vertrok ze al met dit nummer (gemaild, nog niet gemarkeerd), dan blijft die dag haar datum.
  // Kreeg de klant ze met een ander nummer, dan krijgt hij ze geen tweede keer onder een nieuw.
  const vertrek = gefactureerd ? null : await nummerVanVertrek(admin, [item.id, ...(item.recurring_id && item.maand ? [`rec:${item.recurring_id}:${item.maand}`] : [])], nummer)
  if (vertrek?.bots) fouten.push(alMetNummer(vertrek.bots))
  else nummer = vertrek?.nummer ?? nummer
  const datum = gefactureerd ? (item.verzonden_op ?? item.detail.datum) : dagBrussel(vertrek?.op) ?? vandaagBrussel()
  const standaard = merkVanBedrijf(item.bedrijf)
  const merk = isFactuurMerk(o.merk) ? o.merk : standaard
  // Wat de klant al kreeg, blijft zoals het was.
  const uitgereikt = gefactureerd || !!vertrek?.op || !!vertrek?.bots
  const u = bouwFactuur(item.detail, { merk: merk ?? 'nextgenmedia', nummer, datum, uitgereikt })
  // Een onderneming in het buitenland: geen Belgische btw.
  const stand = btwStand(item.detail.klant)
  const isCredit = !!item.detail.credit
  const verleggen = !uitgereikt && !isCredit && stand.nul && item.detail.regels.some((r) => r.btw_pct > 0)
  if (verleggen) fouten.push(waaromNul(item.detail.klant!))
  const waarschuwingen = verleggen ? u.waarschuwingen.filter((w) => !/Kijk de btw na\.$/.test(w)) : u.waarschuwingen
  // Verleggen kan enkel met een btw-nummer dat nu geldig is: nagekeken vóór er een factuur vertrekt, met bewijs.
  let btw_controle: string | null = null
  if (!uitgereikt && !isCredit && !verleggen && u.doc?.regime === 'eu_verlegd') {
    const c = await controleerBtwNummer(admin, { naam: u.doc.klant.naam, btw: u.doc.klant.btwRuw, clientId: item.detail.klant?.id })
    if (c.fout) fouten.push(c.fout)
    if (c.waarschuwing) waarschuwingen.push(c.waarschuwing)
    btw_controle = c.bewijs
  }
  return { item, gefactureerd, nummer, datum, standaard, merk, verleggen, btw_controle, fouten: [...fouten, ...u.fouten], waarschuwingen, doc: merk && u.doc ? { ...u.doc, merk } : null }
}

export const isVoorbereid = (v: unknown): v is Voorbereid => !!v && typeof v === 'object' && 'item' in v && 'fouten' in v
