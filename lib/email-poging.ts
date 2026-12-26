import 'server-only'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export const MAIL_BEZIG = 'Deze mail wordt al verstuurd. Wacht even en vernieuw de pagina.'

/**
 * Bleef een regel op "bezig" staan (de databank antwoordde niet net nadat de mail vertrok), dan mag exact dezelfde mail
 * nog eens: met dezelfde sleutel stuurt de provider geen tweede. Hij onthoudt een sleutel 24 uur, daarna dus niet meer.
 */
export const magNogEens = (regel: { created_at?: string | null }): boolean => !(Date.now() - Date.parse(String(regel.created_at)) >= 24 * 3_600_000)
/** Wat iemand leest als de provider niet antwoordde, of deze mail al kreeg. De technische tekst staat in het logboek van de server. */
export const GEEN_ANTWOORD = 'De mailprovider antwoordde niet, dus we weten niet zeker of de mail vertrok.'
export const AL_GEKREGEN = 'De mailprovider kreeg deze mail al bij je vorige poging. Kijk na of ze aankwam. Toch nog eens sturen? Vernieuw dan eerst de pagina.'
/** Loopt de eerste poging echt nog, dan weigert de provider de tweede; hoe het afliep, schrijft die eerste zelf. */
export const looptNog = (r: { ok: boolean; error?: string | null }): boolean => !r.ok && (r.error === AL_GEKREGEN || /idempoten/i.test(r.error ?? ''))

export type Poging = { id: string | null; fout?: undefined } | { id: null; fout: string; status: 409 | 503 }

/**
 * De regel in het E-mail Center voor een mail uit de MailComposer, vlak voor ze vertrekt. Eén verzend_sleutel
 * is één regel: na een mislukte poging (`mislukt` = haar id) dezelfde regel, met wat er nu vertrekt (bv. een
 * verbeterd adres). Komt er een `fout` terug, dan vertrekt er niets.
 */
export async function logPoging(admin: Admin, mislukt: string | null, rij: Record<string, unknown>): Promise<Poging> {
  if (mislukt) {
    // Enkel wie de mislukte poging als eerste vastneemt, verstuurt ze opnieuw.
    const { data, error } = await admin.from('email_messages').update({ ...rij, status: 'bezig', error: null }).eq('id', mislukt).eq('status', 'error').select('id')
    if (error) {
      console.error('[mail] mislukte poging niet vast te nemen:', error.message)
      return { id: null, fout: 'De mail kon niet gelogd worden; er is niets verstuurd. Probeer opnieuw.', status: 503 }
    }
    return data?.length ? { id: mislukt } : { id: null, fout: MAIL_BEZIG, status: 409 }
  }
  try {
    const { data, error } = await admin.from('email_messages').insert({ ...rij, status: 'bezig' }).select('id').single()
    // Twee keer tegelijk met dezelfde sleutel: de andere poging is al bezig.
    if (error && /duplicate key|unique/i.test(String(error.message))) return { id: null, fout: MAIL_BEZIG, status: 409 }
    return { id: data?.id ?? null }
  } catch { return { id: null } /* het logboek mag een eerste poging niet tegenhouden */ }
}
