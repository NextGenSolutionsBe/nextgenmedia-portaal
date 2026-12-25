import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { laadOverzicht } from '@/lib/algemene-contracten/server'
import { safeMessage } from '@/lib/api-error'
import type { AcKlant, AlgemeenContract, Map } from '@/lib/algemene-contracten/model'
import { AcOverzicht } from './overzicht'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i

/** Algemene contracten van NextGenMedia zelf (huur, verzekeringen, NDA's …): enkel de zaakvoerders. */
export default async function AlgemeneContractenPagina({ searchParams }: { searchParams: Promise<{ map?: string; klant?: string; opladen?: string }> }) {
  if (!(await requireAdmin())) redirect('/admin')
  let mappen: Map[] = [], contracten: AlgemeenContract[] = [], klanten: AcKlant[] = [], fout: string | null = null
  try { ({ mappen, contracten, klanten } = await laadOverzicht(createAdminSupabaseClient())) } catch (e) { fout = safeMessage(e, 'algemene-contracten') }
  const sp = await searchParams
  const klant = sp.klant && UUID.test(sp.klant) ? sp.klant : null
  // Vanaf de klantfiche: de naam van die klant ook als er nog geen contract aan hangt.
  if (klant && !klanten.some((k) => k.id === klant)) {
    const { data } = await createAdminSupabaseClient().from('clients').select('id, company_name').eq('id', klant).maybeSingle()
    if (data) klanten = [...klanten, { id: data.id, naam: data.company_name }]
  }
  return (
    <AcOverzicht mappen={mappen} contracten={contracten} klanten={klanten} fout={fout}
      beginMap={sp.map && UUID.test(sp.map) ? sp.map : null} beginKlant={klant} beginOpladen={sp.opladen === '1'} />
  )
}
