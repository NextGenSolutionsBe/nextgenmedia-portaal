// Een factuurnummer dat al naar een klant vertrok (per mail of via Peppol), is
// gebruikt, ook als het item nog niet als gefactureerd gemarkeerd is.

import { leesFactuurnummer, zelfdeFactuurnummer } from '@/lib/facturatie/factuurnummer'
import { maandNaam } from '@/lib/facturatie/planner-model'
import { rijenBijIds } from '@/lib/alle-rijen'
import { ilikeExact } from '@/lib/ilike'
import { normalizeInvoiceStatus } from '@/lib/invoices'
import { stopBijLeesfout } from '@/lib/leesfout'

export type VertrokkenRij = { nummer: string; item_id: string | null; invoice_id: string | null }
export type ZelfdeItem = { id: string; invoice_id: string | null; recurring_id: string | null; maand: string | null }

/** Hoort deze mail of verzending bij dit item? Een maand van een reeks kan intussen een eigen factuur geworden zijn. */
export function isZelfdeItem(r: Pick<VertrokkenRij, 'item_id' | 'invoice_id'>, item: ZelfdeItem): boolean {
  if (item.invoice_id && r.invoice_id === item.invoice_id) return true
  const eigen = [item.id, item.invoice_id ? `inv:${item.invoice_id}` : null, item.recurring_id && item.maand ? `rec:${item.recurring_id}:${item.maand}` : null]
  return !!r.item_id && eigen.includes(r.item_id)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Welke van deze facturen heeft de klant al (per mail of via Peppol), en met welk nummer? Ook zolang niemand ze als
 * gefactureerd markeerde, ook als niet zeker is of ze aankwam, en ook als ze vertrok toen ze nog een maand van een
 * reeks was. Lukt het lezen niet, dan een fout. `zeker` = enkel wat de klant echt heeft of kan hebben: een mail die al
 * minuten op bezig staat, brak af vóór ze vertrok en legt niets vast.
 */
export async function alVertrokken(admin: Admin, ids: string[], zeker = false): Promise<Map<string, string>> {
  const lees = async (kolom: 'invoice_id' | 'item_id', waarden: string[]) => (await Promise.all(([['factuur_links', ['verstuurd', 'bezig', 'onzeker']], ['factuur_peppol', ['verstuurd', 'bezig']]] as const).map(([tabel, statussen]) =>
    rijenBijIds<{ invoice_id: string; item_id: string; nummer: string; status: string; created_at: string | null }>(waarden, (blok, a, b) => admin.from(tabel).select('id, invoice_id, item_id, nummer, status, created_at').in(kolom, blok).in('status', statussen).order('id').range(a, b), 100)
      .then((l) => l.filter((r) => !zeker || tabel !== 'factuur_links' || r.status !== 'bezig' || Date.now() - Date.parse(r.created_at ?? '') < 10 * 60_000))))).flat()
  // Ook een factuur waar een creditnota bij hoort, ligt vast: die verwijst naar haar nummer en bedrag.
  const gecrediteerd = (waarden: string[]) => rijenBijIds<{ credit_van: string; credit_van_nummer: string }>(waarden, (blok, a, b) => admin.from('invoices').select('id, credit_van, credit_van_nummer').in('credit_van', blok).not('status', 'in', '(geannuleerd,gecrediteerd)').order('id').range(a, b), 100).then((l) => l.filter((r) => r.credit_van))
  const [zelf, credits, maanden] = await Promise.all([
    lees('invoice_id', ids), gecrediteerd(ids.map((i) => `inv:${i}`)),
    rijenBijIds<{ recurring_id: string; month: string; invoice_id: string }>(ids, (blok, a, b) => admin.from('recurring_invoice_months').select('id, recurring_id, month, invoice_id').in('invoice_id', blok).order('id').range(a, b)),
  ])
  const vanMaand = new Map(maanden.map((m) => [`rec:${m.recurring_id}:${m.month}`, m.invoice_id]))
  const [alsMaand, maandCredits] = await Promise.all([lees('item_id', [...vanMaand.keys()]), gecrediteerd([...vanMaand.keys()])])
  return new Map([...maandCredits.map((r) => [vanMaand.get(r.credit_van)!, r.credit_van_nummer] as const), ...credits.map((r) => [r.credit_van.slice(4), r.credit_van_nummer] as const), ...alsMaand.map((r) => [vanMaand.get(r.item_id)!, r.nummer] as const), ...zelf.map((r) => [r.invoice_id, r.nummer] as const)])
}

/**
 * Een maand van deze reeks die de klant al heeft maar die nog niemand markeerde: haar bedrag en datum volgen
 * nog de reeks, dus die mag dan niet veranderen of wegvallen. `raakt` = enkel deze maanden. Geeft de uitleg terug, of null.
 */
export async function reeksMaandVertrokken(admin: Admin, recurringId: string, raakt: (maand: string) => boolean = () => true): Promise<string | null> {
  const [mails, peppol, maanden] = await Promise.all([
    admin.from('factuur_links').select('item_id, nummer').like('item_id', `rec:${recurringId}:%`).in('status', ['verstuurd', 'bezig', 'onzeker']).limit(1000),
    admin.from('factuur_peppol').select('item_id, nummer').like('item_id', `rec:${recurringId}:%`).in('status', ['verstuurd', 'bezig']).limit(1000),
    admin.from('recurring_invoice_months').select('month, status, invoice_id, verwijderd_op').eq('recurring_id', recurringId).limit(1000),
  ])
  stopBijLeesfout(mails, peppol, maanden)
  // Gefactureerd, geannuleerd of een eigen factuur: die volgt de reeks niet meer.
  const klaar = new Set(((maanden.data ?? []) as { month: string; status: string | null; invoice_id: string | null; verwijderd_op: string | null }[])
    .filter((m) => m.invoice_id || m.verwijderd_op || normalizeInvoiceStatus(m.status) !== 'te_versturen').map((m) => m.month))
  const r = ([...(mails.data ?? []), ...(peppol.data ?? [])] as { item_id: string; nummer: string }[])
    .map((x) => ({ maand: x.item_id.split(':')[2], nummer: x.nummer })).find((x) => raakt(x.maand) && !klaar.has(x.maand))
  return r ? `De factuur van ${maandNaam(r.maand)} vertrok al als ${r.nummer}. Markeer ze eerst als gefactureerd.` : null
}

/** De klant kreeg dit item al met een ander nummer: nog eens versturen of markeren gaat enkel met dat nummer. */
export const alMetNummer = (nummer: string) => `Deze factuur vertrok al als ${nummer}. Gebruik dat nummer.`

/** Terug op Te factureren kan niet voor wat de klant al heeft: dan verdwijnt ze uit de omzet en de btw van haar kwartaal. */
export const NIET_TERUG = (nummer: string) => `De klant heeft deze factuur al (${nummer}). Ze kan niet terug naar Te factureren. Rechtzetten kan enkel met een creditnota.`

/** Vindt ook "2027-31" als we "2027-0031" zoeken; daarna telt enkel zelfdeFactuurnummer. */
function patroon(nummer: string): string {
  const n = leesFactuurnummer(nummer)
  return n ? `${n.jaar}-%${n.volgnr}` : ilikeExact(nummer.trim())
}

/** Vertrok dit nummer al op een ander item? Een mislukte verzending telt niet. Niet te lezen is een fout: er mag nooit twee keer hetzelfde nummer vertrekken. */
export async function vertrokOpAnder(admin: Admin, nummer: string, item: ZelfdeItem): Promise<boolean> {
  const [mails, peppol] = await Promise.all([
    admin.from('factuur_links').select('nummer, item_id, invoice_id').ilike('nummer', patroon(nummer)).neq('status', 'mislukt').limit(1000),
    admin.from('factuur_peppol').select('nummer, item_id, invoice_id').ilike('nummer', patroon(nummer)).in('status', ['bezig', 'verstuurd']).limit(1000),
  ])
  stopBijLeesfout(mails, peppol)
  return ([...(mails.data ?? []), ...(peppol.data ?? [])] as VertrokkenRij[]).some((r) => zelfdeFactuurnummer(r.nummer, nummer) && !isZelfdeItem(r, item))
}
