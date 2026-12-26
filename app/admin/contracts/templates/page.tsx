export const dynamic = 'force-dynamic'

import { createAdminSupabaseClient, getSessionUser } from '@/lib/supabase/server'
import { klantenVoor, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { TemplatesClient } from './templates-client'
import { stopBijLeesfout } from '@/lib/leesfout'

async function getData() {
  const admin = createAdminSupabaseClient()
  const user = await getSessionUser()
  const vast = await vastVoor(user?.id)
  const [templates, klanten, mijn] = await Promise.all([
    admin.from('contract_templates').select('*').order('created_at', { ascending: false }),
    admin.from('clients').select('id, company_name, contact_name, email, archived_at').order('company_name'),
    // Wie aan één bedrijf vastzit, kiest enkel uit de klanten van dat bedrijf.
    vast && user ? klantenVoor(user.id, vast) : null,
  ])
  stopBijLeesfout(templates, klanten)
  const list = (templates.data ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category ?? null,
    bedrijf: t.bedrijf ?? null,
    active: t.active ?? true,
    pdf_path: t.pdf_path ?? null,
    field_count: Array.isArray(t.detected_fields) ? t.detected_fields.length : 0,
    created_at: t.created_at,
  }))
  return { templates: list, clients: (klanten.data ?? []).filter((k) => !mijn || mijn.has(k.id)) }
}

export default async function ContractTemplatesPage() {
  const { templates, clients } = await getData()
  return (
    <TemplatesClient
      initialTemplates={templates as Array<{
        id: string; name: string; category: string | null; bedrijf: string | null; active: boolean
        pdf_path: string | null; field_count: number; created_at: string
      }>}
      clients={clients as Array<{ id: string; company_name: string; contact_name: string | null; email: string | null; archived_at: string | null }>}
    />
  )
}
