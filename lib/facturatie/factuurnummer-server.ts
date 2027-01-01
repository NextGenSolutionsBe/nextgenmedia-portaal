import 'server-only'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { samenvoegen } from '@/lib/instellingen/model'
import { alleRijen } from '@/lib/alle-rijen'
import { ilikeExact } from '@/lib/ilike'
import { stopBijLeesfout } from '@/lib/leesfout'
import { anderMetNummer, breedteVan, leesFactuurnummer, maakFactuurnummer, reeksJaar, volgendFactuurnummer, zelfdeFactuurnummer, type Gebruik, type NummerItem } from './factuurnummer'
import { ontleedSleutel } from './planner-model'

/**
 * Externe factuurnummers: het volgende voorstellen en dubbels tegenhouden.
 * Bron = alle nummers op facturen, op maanden van terugkerende facturatie én op wat al
 * per mail of via Peppol vertrok (ook als het item daarna niet gemarkeerd of weggehaald werd).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export const jaarBrussel = (): number => Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 4))

/** Alle gebruikte nummers die op dit patroon lijken (en waar ze staan). Lukt een lezing niet, dan een fout: nooit een nummer voorstellen op een halve lijst. */
async function nummersMet(admin: Admin, patroon: string): Promise<Gebruik[]> {
  const lees = <T,>(tabel: string, velden: string, kolom: string) => alleRijen<T>((a, b) => admin.from(tabel).select(velden).ilike(kolom, patroon).order('id').range(a, b))
  type Verzonden = { item_id: string | null; invoice_id: string | null; nummer: string | null; status: string | null }
  const [fact, maanden, mails, peppol] = await Promise.all([
    lees<{ id: string; extern_factuurnummer: string; description: string | null; invoice_date: string | null; status: string | null }>('invoices', 'id, extern_factuurnummer, description, invoice_date, status', 'extern_factuurnummer'),
    lees<{ recurring_id: string; month: string; extern_factuurnummer: string }>('recurring_invoice_months', 'id, recurring_id, month, extern_factuurnummer', 'extern_factuurnummer'),
    lees<Verzonden>('factuur_links', 'id, item_id, invoice_id, nummer, status', 'nummer'),
    lees<Verzonden>('factuur_peppol', 'id, item_id, invoice_id, nummer, status', 'nummer'),
  ])
  const uit: Gebruik[] = []
  for (const f of fact) {
    if (f.status === 'geannuleerd') continue
    uit.push({ nummer: f.extern_factuurnummer, waar: `${f.description ?? 'factuur'}${f.invoice_date ? ` (${String(f.invoice_date).slice(0, 10).split('-').reverse().join('/')})` : ''}`, invoice_id: f.id })
  }
  for (const m of maanden) uit.push({ nummer: m.extern_factuurnummer, waar: `maandfactuur ${m.month}`, recurring_id: m.recurring_id, maand: m.month })
  for (const [rijen, waar] of [[mails, 'een factuur die al per mail vertrok'], [peppol, 'een factuur die al via Peppol vertrok']] as const) {
    for (const v of rijen) {
      // Onzeker = geen duidelijk antwoord van de maildienst: de klant kan dat nummer al hebben.
      if (!v.nummer || !['verstuurd', 'bezig', 'onzeker'].includes(v.status ?? '')) continue
      const s = ontleedSleutel(v.item_id ?? '')
      uit.push({ nummer: v.nummer, waar, ...(s?.bron === 'recurring' ? { recurring_id: s.bronId, maand: s.maand ?? undefined } : { invoice_id: s?.bronId ?? v.invoice_id ?? undefined }) })
    }
  }
  return uit
}
const nummersVan = (admin: Admin, jaar: number) => nummersMet(admin, `${jaar}-%`)

/**
 * Het volgende externe factuurnummer (dit jaar, Brusselse tijd; of de reeks
 * van het startnummer in de instellingen als dat in een later jaar staat).
 */
export async function volgendNummer(admin: Admin): Promise<{ nummer: string; laatste: string | null }> {
  // Alles tegelijk: dit jaar en volgend jaar (de reeks van de BV kan al een jaar vóór lopen).
  const nu = jaarBrussel()
  // Lukt het startnummer lezen niet, dan ook een fout: anders kwam hier een nummer uit een andere reeks.
  const [facturatie, ditJaar, volgendJaar] = await Promise.all([leesOmTeWijzigen(admin, 'facturatie'), nummersVan(admin, nu), nummersVan(admin, nu + 1)])
  const vanaf = samenvoegen({ facturatie }).facturatie.factuurnummer_vanaf || null
  const jaar = reeksJaar(nu, vanaf)
  const gebruikt = jaar === nu ? ditJaar : jaar === nu + 1 ? volgendJaar : await nummersVan(admin, jaar)
  const nummer = volgendFactuurnummer(gebruikt.map((g) => g.nummer), jaar, vanaf)
  const hoogste = gebruikt
    .map((g) => ({ n: leesFactuurnummer(g.nummer), b: breedteVan(g.nummer) }))
    .filter((x): x is { n: { jaar: number; volgnr: number }; b: number } => !!x.n && x.n.jaar === jaar)
    .sort((a, b) => b.n.volgnr - a.n.volgnr)[0]
  return { nummer, laatste: hoogste ? maakFactuurnummer(hoogste.n.jaar, hoogste.n.volgnr, hoogste.b) : null }
}

/**
 * Staat dit nummer al op een ander item? Geeft een korte omschrijving terug
 * (voor de foutmelding), of null. Het item zelf telt niet. `bewaard` = het nummer dat al
 * op het item staat: een eigen schrijfwijze van vroeger houden we dan niet opnieuw tegen.
 */
export async function nummerAlGebruikt(admin: Admin, nummer: string | null | undefined, zelf: NummerItem & { bewaard?: string | null }): Promise<string | null> {
  if (!nummer) return null
  const n = leesFactuurnummer(nummer)
  if (!n && zelfdeFactuurnummer(nummer, zelf.bewaard)) return null
  const [gebruikt, maand] = await Promise.all([
    n ? nummersVan(admin, n.jaar) : nummersMet(admin, ilikeExact(nummer)),
    // Hoort deze factuur bij een maand van een reeks, dan is wat voor die maand vertrok ook van haar.
    zelf.invoice_id ? admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', zelf.invoice_id).limit(1) : Promise.resolve({ data: [] }),
  ])
  stopBijLeesfout(maand) // anders lijkt haar eigen nummer dat van een andere factuur
  const m = ((maand.data ?? []) as { recurring_id: string; month: string }[])[0]
  return anderMetNummer(gebruikt, nummer, [zelf, ...(m ? [{ recurring_id: m.recurring_id, maand: m.month }] : [])])?.waar ?? null
}

/** Onder welke sleutels kan deze factuur vertrokken zijn? Een maand van een reeks werd soms pas daarna een eigen factuur. */
export async function vertrekSleutels(admin: Admin, invoiceId: string): Promise<string[]> {
  const { data, error } = await admin.from('recurring_invoice_months').select('recurring_id, month').eq('invoice_id', invoiceId).limit(1)
  stopBijLeesfout({ error })
  const m = ((data ?? []) as { recurring_id: string; month: string }[])[0]
  return [`inv:${invoiceId}`, ...(m ? [`rec:${m.recurring_id}:${m.month}`] : [])]
}

/**
 * Wanneer vertrok dit item voor het eerst met dit nummer (per mail of via Peppol)? Die dag blijft de datum van de
 * factuur, ook als iemand ze pas later markeert of nog eens mailt. null = nog niet vertrokken.
 */
export async function eersteVertrek(admin: Admin, itemIds: string[], nummer: string | null | undefined): Promise<string | null> {
  if (!nummer) return null
  const lees = (tabel: string, statussen: string[]) => admin.from(tabel).select('created_at').in('item_id', itemIds).eq('nummer', nummer).in('status', statussen).order('created_at').limit(1)
  const uit = await Promise.all([lees('factuur_peppol', ['verstuurd', 'bezig']), lees('factuur_links', ['verstuurd', 'bezig', 'onzeker'])])
  stopBijLeesfout(...uit)
  return uit.flatMap((r) => ((r.data ?? []) as { created_at: string }[]).map((x) => x.created_at)).sort()[0] ?? null
}

/**
 * Wat al vertrok, houdt zijn nummer en zijn dag. `gevraagd` = het nummer uit het veld (of dat van het item). Geeft het nummer dat
 * geldt en de dag van vertrek (null = nog niet vertrokken); `bots` = de klant kreeg ze met een ander nummer dan gevraagd.
 */
export async function nummerVanVertrek(admin: Admin, sleutels: string[], gevraagd: string | null | undefined): Promise<{ nummer: string | null; op: string | null; bots: string | null }> {
  const nummer = gevraagd?.trim() || null, op = await eersteVertrek(admin, sleutels, nummer)
  if (op) return { nummer, op, bots: null }
  const al = await uitgegevenNummer(admin, sleutels)
  if (!al) return { nummer, op: null, bots: null }
  if (nummer && !zelfdeFactuurnummer(nummer, al)) return { nummer, op: null, bots: al }
  return { nummer: al, op: await eersteVertrek(admin, sleutels, al), bots: null }
}

/**
 * Het nummer waarmee dit item al via Peppol of per mail vertrok, als het nog niet op het
 * item zelf staat (gemaild maar nog niet gemarkeerd). Zo krijgt het nooit een tweede nummer, ook niet als
 * Recommand of de maildienst geen duidelijk antwoord gaf (bezig, onzeker): opnieuw versturen gaat met hetzelfde.
 * Lukt het lezen niet, dan een fout: dan weten we niet of er al een nummer is.
 */
export async function uitgegevenNummer(admin: Admin, itemIds: string[]): Promise<string | null> {
  const lees = (tabel: string, statussen: string[]) => admin.from(tabel).select('nummer').in('item_id', itemIds).in('status', statussen).order('created_at', { ascending: false }).limit(1)
  const [peppol, mail, credit] = await Promise.all([
    lees('factuur_peppol', ['verstuurd', 'bezig']), lees('factuur_links', ['verstuurd', 'bezig', 'onzeker']),
    // Een creditnota verwijst naar dit nummer: dan ligt het ook vast.
    admin.from('invoices').select('credit_van_nummer').in('credit_van', itemIds).not('status', 'in', '(geannuleerd,gecrediteerd)').limit(1),
  ])
  stopBijLeesfout(peppol, mail, credit)
  return (peppol.data?.[0]?.nummer as string | undefined) ?? (mail.data?.[0]?.nummer as string | undefined) ?? (credit.data?.[0]?.credit_van_nummer as string | undefined) ?? null
}
