import type { SupabaseClient } from '@supabase/supabase-js'

/** De Claude-connectors van een gebruiker loskoppelen (hij koppelt ze zelf opnieuw). false = niet gelukt. */
export async function trekConnectorsIn(admin: SupabaseClient, userId: string): Promise<boolean> {
  const { error } = await admin.from('mcp_oauth_tokens').update({ revoked_at: new Date().toISOString() }).eq('user_id', userId).is('revoked_at', null)
  if (error) console.error('[connectors] intrekken mislukt:', error.message)
  return !error
}
