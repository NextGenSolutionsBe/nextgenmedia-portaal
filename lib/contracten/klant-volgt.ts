/* eslint-disable @typescript-eslint/no-explicit-any */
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
