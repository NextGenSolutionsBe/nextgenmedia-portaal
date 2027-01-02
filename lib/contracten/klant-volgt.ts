/* eslint-disable @typescript-eslint/no-explicit-any */
import { normalizeInvoiceStatus } from '@/lib/invoices'

/**
 * Een contract krijgt een andere klant: de kaart in de Pipeline en haar projecten volgen, zolang ze nog bij de vorige klant
 * staan of er geen hebben. Anders komen de uren van dat project op naam van de vorige klant. Een bewust andere klant (bv. bij
 * een onderaanneming) blijft, en aan facturen verandert nooit iets.
 */
export async function klantVolgtContract(admin: { from: (t: string) => any }, contractId: string, van: string | null, naar: string | null): Promise<void> {
  if (!naar) return
  const nogVanVorige = van ? `client_id.eq.${van},client_id.is.null` : 'client_id.is.null'
  const { data, error } = await admin.from('opdrachten').select('id').eq('contract_id', contractId)
  if (error) throw new Error(error.message)
  const kaarten = ((data ?? []) as { id: string }[]).map((k) => k.id)
  const zet = (tabel: string, velden: object) => admin.from(tabel).update({ ...velden, client_id: naar, updated_at: new Date().toISOString() }).or(nogVanVorige)
  for (const vraag of [
    ...(kaarten.length ? [zet('opdrachten', { klant_vrij: null }).in('id', kaarten), zet('uitvoering_kaarten', {}).in('opdracht_id', kaarten)] : []),
    zet('uitvoering_kaarten', {}).eq('contract_id', contractId),
  ]) {
    const { error: fout } = await vraag
    if (fout) throw new Error(fout.message)
  }
}

/**
 * Aan facturen verandert de app zelf nooit iets, dus zegt ze wat nog op de vorige klant staat: de open facturen en de
 * maandreeksen van dit contract. Anders vertrekt de volgende factuur naar de verkeerde klant. null = alles klopt.
 */
export async function facturenBijVorigeKlant(admin: { from: (t: string) => any }, contractId: string, klantId: string | null): Promise<string | null> {
  const [facturen, reeksen] = await Promise.all([
    admin.from('invoices').select('id, status, client_id').eq('contract_id', contractId),
    admin.from('recurring_invoices').select('id, client_id').eq('contract_id', contractId).is('deleted_at', null),
  ])
  if (facturen.error || reeksen.error) return 'Kijk in Facturen na of de facturen van dit contract op de juiste klant staan.'
  const anders = (r: { client_id: string | null }) => r.client_id !== klantId
  const open = ((facturen.data ?? []) as { status: string | null; client_id: string | null }[]).filter((f) => normalizeInvoiceStatus(f.status) === 'te_versturen' && anders(f)).length
  const reeks = ((reeksen.data ?? []) as { client_id: string | null }[]).filter(anders).length
  const delen = [open ? `${open} ${open === 1 ? 'factuur' : 'facturen'} bij Te factureren` : null, reeks ? `${reeks} ${reeks === 1 ? 'maandreeks' : 'maandreeksen'}` : null].filter(Boolean)
  if (!delen.length) return null
  return `${delen.join(' en ')} van dit contract ${open + reeks === 1 ? 'staat' : 'staan'} nog op de vorige klant. Pas de klant daar zelf aan.`
}
