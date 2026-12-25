import 'server-only'
import { FOUNDER_EMAILS } from '@/lib/founders'
import { leesInstellingen, leesInstellingenStrikt } from '@/lib/instellingen/laden'
import { aankoopGoedkeurders, aankoopNodigGoedkeuring, goedkeurderVan } from '@/lib/werking/medewerkers'
import { stopBijLeesfout } from '@/lib/leesfout'

/**
 * Wie keurt een aankoop goed (werking versie 3, fase 4)?
 *  - Een zaakvoerder: zoals vroeger de andere zaakvoerders, boven de drempel uit
 *    Instellingen → Werking → Medewerkers (incl. btw). Daaronder meteen bevestigd.
 *  - Een medewerker: altijd een goedkeuring, van de vennoot die zijn verlof
 *    goedkeurt (dossier in Personeel). Is die niet gekend: de zaakvoerders.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; auth: any }

export type AankoopRegels = { drempel: number; isZaakvoerder: boolean; goedkeurders: string[] }

/**
 * Lukt een lezing niet, dan gelden de zaakvoerders: goed genoeg om te tonen. Wie iets bewaart, beslist of een taak
 * maakt, vraagt `streng`: dan is dat een fout, zodat een aankoop nooit bij de verkeerde persoon terechtkomt of aan de drempel voorbijgaat.
 */
export async function aankoopRegels(admin: Admin, aanvrager: { userId: string | null; email: string | null }, opties: { streng?: boolean } = {}): Promise<AankoopRegels> {
  let email = (aanvrager.email ?? '').toLowerCase()
  /** Het adres van een account; null = er is geen (meer). */
  const adresVan = async (id: string): Promise<string | null> => {
    try {
      const { data, error } = await admin.auth.admin.getUserById(id)
      if (opties.streng && error && error.status !== 404) throw error
      return data?.user?.email?.toLowerCase() ?? null
    } catch (e) { if (opties.streng) throw e; return null }
  }
  const [inst, rol, dossier] = await Promise.all([
    opties.streng ? leesInstellingenStrikt() : leesInstellingen(),
    aanvrager.userId ? admin.from('user_roles').select('role').eq('user_id', aanvrager.userId).eq('role', 'admin').maybeSingle() : Promise.resolve({ data: null }),
    aanvrager.userId ? admin.from('personeel').select('een_op_een_door, verlof_goedkeurder').eq('auth_user_id', aanvrager.userId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  if (opties.streng) stopBijLeesfout(rol, dossier)
  if (!inst) throw new Error('De drempel voor aankopen kon niet gelezen worden. Probeer het opnieuw.')
  const isZaakvoerder = FOUNDER_EMAILS.some((e) => e.toLowerCase() === email) || !!(rol as { data: unknown }).data
  // Vroeg een zaakvoerder iets aan met een ander adres dan nu, dan telt zijn huidige: hij keurt nooit zichzelf goed.
  if (isZaakvoerder && aanvrager.userId && !FOUNDER_EMAILS.some((e) => e.toLowerCase() === email)) {
    email = (await adresVan(aanvrager.userId)) ?? email // anders het adres op de aanvraag
  }
  const g = !isZaakvoerder && (dossier as { data: unknown }).data ? goedkeurderVan((dossier as { data: { een_op_een_door?: string | null; verlof_goedkeurder?: string | null } }).data) : null
  const goedkeurderEmail = g ? await adresVan(g) : null
  return {
    drempel: inst.werking.medewerkers.aankopen.drempel_incl,
    isZaakvoerder,
    goedkeurders: aankoopGoedkeurders({ aanvragerEmail: email, aanvragerIsZaakvoerder: isZaakvoerder, zaakvoerders: FOUNDER_EMAILS, goedkeurderEmail }),
  }
}

export const nodigGoedkeuring = (incl: number, r: AankoopRegels) => aankoopNodigGoedkeuring(incl, r.drempel, r.isZaakvoerder)
