import 'server-only'
import { decryptSecret, encryptSecret, isEncrypted } from '@/lib/crypto'

/**
 * Wat van vóór 25 dec 2026 nog leesbaar in de databank staat ('plain:', of nog ouder zonder voorvoegsel), alsnog
 * versleutelen. Eén keer per uur in de planner; is alles omgezet, dan vindt hij niets meer. Toegangstokens van
 * Google staan er niet bij: die worden elk uur vernieuwd en dan vanzelf versleuteld bewaard.
 */
const PLEKKEN: { tabel: string; id: string; kolommen: string[] }[] = [
  { tabel: 'sales_calendar_connections', id: 'id', kolommen: ['refresh_token'] },
  { tabel: 'aankoop_gmail', id: 'account_email', kolommen: ['refresh_token'] },
  { tabel: 'lead_bronnen', id: 'id', kolommen: ['refresh_token'] },
  { tabel: 'clients', id: 'id', kolommen: ['framer_api_key'] },
  { tabel: 'blog_accounts', id: 'id', kolommen: ['framer_api_key'] },
  { tabel: 'personeel_gevoelig', id: 'personeel_id', kolommen: ['rijksregisternummer_enc', 'iban_enc'] },
]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function versleutelRest(admin: { from: (t: string) => any }): Promise<{ omgezet: number; mislukt: number }> {
  const uit = { omgezet: 0, mislukt: 0 }
  await Promise.all(PLEKKEN.flatMap((p) => p.kolommen.map(async (kolom) => {
    const { data, error } = await admin.from(p.tabel).select(`${p.id}, ${kolom}`).not(kolom, 'like', 'enc:%').neq(kolom, '').limit(50)
    if (error) { uit.mislukt++; return }
    for (const rij of (data ?? []) as Record<string, string>[]) {
      const gewoon = decryptSecret(rij[kolom]), nieuw = encryptSecret(gewoon)
      // Enkel als het echt versleuteld is en exact terug te lezen (zonder sleutel blijft alles zoals het is).
      if (!gewoon || !isEncrypted(nieuw) || decryptSecret(nieuw) !== gewoon) { uit.mislukt++; continue }
      // Een koppeling die net opnieuw gelegd is, staat er al versleuteld en blijft. Nooit de waarde zelf als
      // voorwaarde: die zou dan in het adres van het verzoek staan.
      const { error: fout } = await admin.from(p.tabel).update({ [kolom]: nieuw }).eq(p.id, rij[p.id]).not(kolom, 'like', 'enc:%')
      if (fout) uit.mislukt++; else uit.omgezet++
    }
  })))
  return uit
}
