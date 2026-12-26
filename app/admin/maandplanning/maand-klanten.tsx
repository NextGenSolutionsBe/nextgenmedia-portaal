import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { MonthClients } from './month-clients'
import { lijstOfFout } from '@/lib/leesfout'

export async function MaandKlanten() {
  const admin = createAdminSupabaseClient()
  const rijen = await lijstOfFout<{ id: string; company_name: string }>(admin.from('clients').select('id, company_name').is('archived_at', null).order('company_name'))
  const clients = rijen.map((c) => ({ id: c.id, name: c.company_name }))
  return <MonthClients clients={clients} />
}
