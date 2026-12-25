import 'server-only'
import { haalBestand } from '@/lib/opslag-lezen'
import { rijOfFout } from '@/lib/leesfout'

/**
 * Een contract-pdf ophalen, met terugval op het contractarchief.
 *
 * Normaal staat de pdf in de bucket `contracts`. Is hij daar weg (bv. een klant
 * die per ongeluk verwijderd en daarna teruggezet werd), dan bestaat er vaak
 * nog een kopie in het archief (`contract-archief/<id>/vN/contract-getekend.pdf`).
 * Dan halen we die op en zetten we hem terug op het verwachte pad, zodat elke
 * andere plek (klantapp, tegentekenen, downloads) hem daarna ook vindt.
 * Hapert de opslag of de databank, dan een fout ("probeer het zo opnieuw"): null = het bestand is er echt niet.
 */

const CONTRACT_BUCKET = 'contracts'
const ARCHIEF = 'contract-archief'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: any }

export async function contractPdf(admin: Admin, contractId: string, pad: string | null | undefined): Promise<Blob | null> {
  if (pad) {
    const data = await haalBestand(admin.storage.from(CONTRACT_BUCKET).download(pad))
    if (data) return data
  }
  const rij = rijOfFout<{ pad_contract: string | null } | null>(await admin.from('contract_archief').select('pad_contract, versie').eq('contract_id', contractId).order('versie', { ascending: false }).limit(1).maybeSingle())
  if (!rij?.pad_contract) return null
  const kopie = await haalBestand(admin.storage.from(ARCHIEF).download(rij.pad_contract))
  if (!kopie) return null
  if (pad) {
    // Terugzetten mag mislukken (bv. bestaat intussen): het bestand zelf hebben we.
    try { await admin.storage.from(CONTRACT_BUCKET).upload(pad, kopie, { contentType: 'application/pdf', upsert: false }) } catch { /* */ }
  }
  return kopie
}
