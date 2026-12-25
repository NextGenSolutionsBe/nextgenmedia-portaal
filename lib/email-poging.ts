import 'server-only'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export const MAIL_BEZIG = 'Deze mail wordt al verstuurd. Wacht even en vernieuw de pagina.'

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
