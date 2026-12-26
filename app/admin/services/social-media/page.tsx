import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { SocialMediaAdmin } from './social-media-admin'
import { bedrijfBlok } from '@/lib/bedrijven/pagina-blok'
import { alleRijen } from '@/lib/alle-rijen'
import { stopBijLeesfout } from '@/lib/leesfout'
import { metInterneNotities } from '@/lib/content/interne-notities'

export const dynamic = 'force-dynamic'

/** Lukt het lezen niet, dan zegt de pagina dat (app/admin/error.tsx): een lege kalender lijkt alsof alle content weg is. */
async function getData(clientId?: string) {
  const admin = createAdminSupabaseClient()
  // Met de interne notitie erbij, zoals de API: anders lijkt een notitie leeg en typ je er een nieuwe over.
  const itemsVan = async (id: string) => metInterneNotities(admin, await alleRijen<Record<string, unknown>>((a, b) => admin.from('social_content_items')
    .select('*')
    .eq('client_id', id)
    .order('planned_date', { ascending: true }).order('id').range(a, b)))

  // Fetch all clients AND their services separately — avoids FK join failures
  const [klanten, diensten, gevraagd, contentClients] = await Promise.all([
    admin.from('clients').select('id, company_name').order('company_name'),
    admin.from('client_services')
      .select('client_id')
      .eq('service_slug', 'social-media')
      .eq('active', true),
    clientId ? itemsVan(clientId) : null,
    // Klanten die al content hebben — zodat een klant met content NOOIT uit
    // het keuzemenu valt (voorkomt "verdwenen" content).
    alleRijen<{ client_id: string | null }>((a, b) => admin.from('social_content_items').select('client_id').order('id').range(a, b)),
  ])
  stopBijLeesfout(klanten, diensten)

  // Toon klanten met een actieve social-media-dienst ÓF met bestaande content.
  const socialClientIds = new Set((diensten.data ?? []).map((s) => s.client_id))
  for (const r of contentClients) if (r.client_id) socialClientIds.add(r.client_id)
  const clients = (klanten.data ?? []).filter((c) => socialClientIds.has(c.id))

  // Zonder klant in het adres toont het scherm de eerste klant uit het menu: dan ook al zijn posts laden.
  const gekozen = clientId || clients[0]?.id
  const items = gevraagd ?? (gekozen ? await itemsVan(gekozen) : [])

  return { clients, items, gekozen }
}

export default async function SocialMediaPage({
  searchParams,
}: {
  searchParams: Promise<{ client?: string }>
}) {
  // Hoort enkel bij NextGenMedia: in de weergave van het andere bedrijf niet tonen.
  const blok = await bedrijfBlok('nextgenmedia')
  if (blok) return blok
  const { client } = await searchParams
  const { clients, items, gekozen } = await getData(/^[0-9a-f-]{36}$/i.test(client ?? '') ? client : undefined)

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold">Social Media</h1>
        <p className="text-sm text-gray-500 mt-0.5">Beheer contentkalenders en scripts per klant</p>
      </div>
      <SocialMediaAdmin
        clients={clients as Array<{ id: string; company_name: string }>}
        initialItems={(items ?? []).map((it: any) => ({
          ...it,
          platforms: Array.isArray(it.platforms) ? it.platforms : it.platform ? [it.platform] : [],
        }))}
        initialClientId={gekozen}
      />
    </div>
  )
}
