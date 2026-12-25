import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Staat deze opdracht al in de partnerboekhouding? Een opdracht die opnieuw geopend en nog eens
 * afgerond wordt, telt maar één keer. Lukt het lezen niet, dan boeken we niet: een dubbele post
 * valt minder op dan een die ontbreekt.
 */
export async function isOpdrachtGeboekt(admin: SupabaseClient, opdrachtId: string): Promise<boolean> {
  const { data, error } = await admin.from('partner_ledger_entries').select('id').eq('assignment_id', opdrachtId).limit(1)
  if (error) console.error('[partner-boeking] nakijken mislukt:', error.message)
  return !!error || (data ?? []).length > 0
}

/** Afgerond, maar de post kon niet gelezen of bijgewerkt worden. */
export const BOEKING_NAKIJKEN = 'De opdracht is afgerond, maar de post in de partnerboekhouding kon niet bijgewerkt worden. Kijk ze na bij de partner.'

export type Boeking = { freelancer_id: string; kind: string; direction: string; amount: number; client_id: string | null; description: string }

/**
 * Een geboekte opdracht werd heropend, aangepast en opnieuw afgerond: de open post volgt het nieuwe
 * bedrag en de nieuwe partner. Is ze al afgerekend, dan verandert er niets. Geeft een melding terug
 * als het team iets moet nakijken, anders null.
 */
export async function werkBoekingBij(admin: SupabaseClient, opdrachtId: string, b: Boeking): Promise<string | null> {
  const nakijken = BOEKING_NAKIJKEN
  const { data, error } = await admin.from('partner_ledger_entries').select('id, status, amount, freelancer_id').eq('assignment_id', opdrachtId).order('id')
  const posten = (data ?? []) as { id: string; status: string; amount: number; freelancer_id: string }[]
  // Een afgerekende post gaat voor: dan komt er geen tweede bedrag bij.
  const post = posten.find((p) => p.status !== 'pending') ?? posten[0]
  if (error || !post) return nakijken
  if (post.status === 'pending') {
    const { data: rijen, error: fout } = await admin.from('partner_ledger_entries').update(b).eq('id', post.id).eq('status', 'pending').select('id')
    if (fout) { console.error('[partner-boeking] bijwerken mislukt:', fout.message); return nakijken }
    if (rijen?.length) return null
  }
  if (Number(post.amount) === b.amount && post.freelancer_id === b.freelancer_id) return null
  const bedrag = Math.abs(Number(post.amount)).toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })
  return `Deze opdracht was al afgerekend aan ${bedrag}. Die post verandert niet meer: boek het verschil zelf bij de partner.`
}
