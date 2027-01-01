import { createAdminSupabaseClient, getSessionUser } from '@/lib/supabase/server'
import { mijnKlanten } from '@/lib/bedrijven/afscherming-server'
import { MonthClients } from './month-clients'
import { lijstOfFout } from '@/lib/leesfout'

export async function MaandKlanten() {
  const admin = createAdminSupabaseClient()
  const rijen = await lijstOfFout<{ id: string; company_name: string }>(admin.from('clients').select('id, company_name').is('archived_at', null).order('company_name'))
  // Wie aan één bedrijf vastzit, kiest enkel uit de klanten van dat bedrijf.
  const mijn = await mijnKlanten((await getSessionUser())?.id)
  const clients = rijen.filter((c) => !mijn || mijn.has(c.id)).map((c) => ({ id: c.id, name: c.company_name }))
  return <MonthClients clients={clients} />
}
