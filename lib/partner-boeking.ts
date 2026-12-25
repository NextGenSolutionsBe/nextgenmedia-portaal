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
