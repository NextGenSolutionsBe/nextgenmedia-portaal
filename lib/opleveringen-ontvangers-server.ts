import 'server-only'
import { ontvangersVan, type Ontvanger } from './opleveringen-ontvangers'
import { nietTeLezen, stopBijLeesfout } from './leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; auth: { admin: { getUserById: (id: string) => Promise<{ data: { user: any } | null; error?: { message: string; status?: number } | null }> } } }

/**
 * Alle mogelijke ontvangers van een opleveringsmail voor één klant: het
 * hoofdaccount, de subaccounts en het algemene e-mailadres van de klant.
 */
export async function laadOntvangers(admin: Admin, clientId: string): Promise<{ klant: string | null; ontvangers: Ontvanger[] }> {
  const { data: klant, error: klantFout } = await admin.from('clients').select('id, company_name, contact_name, email, owner_user_id').eq('id', clientId).maybeSingle()
  nietTeLezen(klantFout)
  if (!klant) return { klant: null, ontvangers: [] }
  let eigenaar: { email: string | null; naam: string | null } | null = null
  // Niet te lezen is geen lege lijst: anders lijkt "Alle gebruikers" volledig en krijgt een deel de mail niet.
  if (klant.owner_user_id) {
    const { data, error } = await admin.auth.admin.getUserById(klant.owner_user_id)
    // Bestaat die login niet meer (404), dan is er geen hoofdaccount.
    if (error && error.status !== 404) throw new Error('Het hoofdaccount van de klant is even niet te lezen.')
    const u = data?.user
    if (u?.email) eigenaar = { email: u.email, naam: (u.user_metadata?.full_name as string | undefined) || klant.contact_name || null }
  }
  const gebruikers = await admin.from('client_users').select('email, name, active, permissions').eq('client_id', clientId).order('created_at')
  stopBijLeesfout(gebruikers)
  return { klant: klant.company_name ?? null, ontvangers: ontvangersVan({ klantEmail: klant.email, eigenaar, gebruikers: gebruikers.data ?? [] }) }
}
