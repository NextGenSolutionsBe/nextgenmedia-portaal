import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient, isActiveStaff, insertResilient } from '@/lib/supabase/server'
import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { validateKlantBtw } from '@/lib/facturen/btw-klant'
import { encryptSecret } from '@/lib/crypto'
import { bewaarDienstContracten, dienstContract } from '@/lib/klanten/dienst-contracten'
import { haalLoginWeg } from '@/lib/login-weg'
import { dagBrussel } from '@/lib/personeel/tijd'
import { alleRijen } from '@/lib/alle-rijen'
import { magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { magTochNieuw, zoekDubbel, type BestaandeKlant } from '@/lib/clients/snel'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

const ServiceCfgSchema = z.object({
  start_month: z.string(),                          // YYYY-MM
  contract_months: z.number().int().min(1).max(60),
})

const CreateClientSchema = z.object({
  company_name: z.string().min(1).max(120),
  contact_name: z.string().max(120).optional().or(z.literal('')),
  email: z.string().email(),
  password: z.string().min(8).max(72),
  niche: z.string().max(120).optional().or(z.literal('')),
  website_url: z.string().max(300).optional().or(z.literal('')),
  btw_nummer: z.string().max(20).optional().or(z.literal('')),
  adres_straat: z.string().max(200).optional().or(z.literal('')),
  adres_postcode: z.string().max(12).optional().or(z.literal('')),
  adres_gemeente: z.string().max(120).optional().or(z.literal('')),
  adres_land: z.string().max(80).optional().or(z.literal('')),
  services: z.array(z.string()).min(1),
  platforms: z.array(z.string()).optional().default([]),
  posts_per_month: z.number().int().min(0).max(60).optional().default(0),
  reels_per_month: z.number().int().min(0).max(60).optional().default(0),
  stories_per_month: z.number().int().min(0).max(60).optional().default(0),
  webdesign_maintenance_included: z.boolean().optional().default(false),
  // Website-administratie (intern): hoe is de site gebouwd + CMS/beheer + onderhoud.
  website_platform: z.enum(['framer', 'custom']).nullable().optional(),
  website_admin_url: z.string().max(500).optional().or(z.literal('')),
  framer_project_url: z.string().max(500).optional().or(z.literal('')),
  framer_api_key: z.string().max(500).optional().or(z.literal('')),
  cms_enabled: z.boolean().optional().default(false),
  maintenance_start_date: z.string().max(10).optional().or(z.literal('')),
  maintenance_months: z.number().int().min(1).max(120).optional().default(12),
  ads_budget: z.number().nullable().optional(),
  // Per-service start month + duration
  service_configs: z.record(ServiceCfgSchema).optional().default({}),
})

export async function POST(req: NextRequest) {
  try {
    // Verify admin
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })

    const { data: roleData } = await supabase
      .from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) {
      return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    }

    const body = await req.json()
    const data = CreateClientSchema.parse(body)
    const admin = createAdminSupabaseClient()

    // BTW valideren (optioneel).
    const btw = validateKlantBtw(data.btw_nummer, data.adres_land)
    if (!btw.ok) return NextResponse.json({ error: btw.error }, { status: 400 })

    // Dezelfde onderneming nooit twee keer (zoals bij de snelle klant): anders raken contracten, facturen en kaarten verdeeld over twee fiches.
    if (btw.value) {
      const lijst = await alleRijen<BestaandeKlant>((a, b) => admin.from('clients').select('id, company_name, email, btw_nummer, archived_at').order('id').range(a, b))
      const dubbel = zoekDubbel({ company_name: '', email: null, btw_nummer: btw.value }, lijst)
      if (dubbel && !magTochNieuw(dubbel)) {
        // Wie aan één bedrijf vastzit, krijgt van een klant van het andere bedrijf geen naam of id.
        if (!(await magKlantKoppelen(user.id, dubbel.id))) return NextResponse.json({ error: 'Er bestaat al een klant met dit btw-nummer. Vraag een zaakvoerder om die klant aan jouw bedrijf te koppelen.' }, { status: 409 })
        return NextResponse.json({ error: `Er bestaat al een klant met hetzelfde btw-nummer: ${dubbel.company_name}.`, bestaand: { id: dubbel.id, naam: dubbel.company_name } }, { status: 409 })
      }
    }

    // Helper: get per-service config with fallback
    const defaultMonth = dagBrussel(new Date()).slice(0, 7)
    const getServiceCfg = (slug: string) =>
      data.service_configs[slug] ?? { start_month: defaultMonth, contract_months: 12 }

    // Create auth user
    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.contact_name || data.company_name },
    })
    if (authErr || !created.user) {
      throw new Error(`Account aanmaken mislukt: ${authErr?.message ?? 'onbekend'}`)
    }
    const newUserId = created.user.id

    // Zonder rol opent de klantapp niet: dan geen half account laten staan.
    const { error: rolFout } = await admin.from('user_roles').insert({ user_id: newUserId, role: 'client' })
    if (rolFout) {
      const bleef = await haalLoginWeg(admin, newUserId)
      throw new Error(bleef ? `Klant aanmaken mislukt.${bleef}` : `Account aanmaken mislukt: ${rolFout.message}`)
    }

    // Create client — veerkrachtig: als de migratie met de nieuwe website-/
    // onderhoudskolommen nog niet gedraaid is, worden die kolommen automatisch
    // weggelaten i.p.v. dat het aanmaken van de klant faalt.
    const { data: clientRow, error: clientErr } = await insertResilient(
      admin,
      'clients',
      {
        owner_user_id: newUserId,
        created_by: user.id,
        company_name: data.company_name,
        contact_name: data.contact_name || null,
        email: data.email,
        btw_nummer: btw.value || null,
        niche: data.niche || null,
        website_url: data.website_url || null,
        adres_straat: data.adres_straat?.trim() || null,
        adres_postcode: data.adres_postcode?.trim() || null,
        adres_gemeente: data.adres_gemeente?.trim() || null,
        adres_land: data.adres_land?.trim() || null,
        // Website-administratie. Framer-velden enkel bewaren bij een Framer-site;
        // de beheerlink enkel bij custom code — zo blijft de data eenduidig.
        website_platform: data.website_platform ?? null,
        website_admin_url: data.website_platform === 'custom' ? (data.website_admin_url || null) : null,
        framer_project_url: data.website_platform === 'framer' ? (data.framer_project_url || null) : null,
        // Versleuteld opslaan — zie lib/crypto.ts (vereist BLOG_ENC_KEY).
        framer_api_key: data.website_platform === 'framer' && data.framer_api_key
          ? encryptSecret(data.framer_api_key) : null,
        cms_enabled: data.website_platform === 'framer' ? !!data.cms_enabled : false,
        maintenance_included: !!data.webdesign_maintenance_included,
        maintenance_start_date: data.webdesign_maintenance_included ? (data.maintenance_start_date || null) : null,
        maintenance_months: data.maintenance_months ?? 12,
      },
      // Deze kolommen zijn essentieel: ontbreken ze, dan is er echt iets mis.
      { select: 'id', required: ['owner_user_id', 'company_name', 'email'] },
    )

    if (clientErr || !clientRow) {
      const bleef = await haalLoginWeg(admin, newUserId)
      throw new Error(bleef ? `Klant aanmaken mislukt.${bleef}` : `Klant aanmaken mislukt: ${clientErr?.message}`)
    }
    const client = { id: String(clientRow.id) }

    // Wachtwoord wordt BEWUST niet bewaard: Supabase Auth heeft het al veilig
    // gehasht. Een leesbare kopie zou bij een datalek alle klantwachtwoorden
    // prijsgeven (die mensen vaak hergebruiken). Admin kan altijd een nieuw
    // wachtwoord instellen via de credentials-kaart.

    // Klantmap voor uploads: de map zelf is virtueel (alles hangt aan client_id),
    // maar een standaard submap "Algemeen" maakt dat de klant en wij meteen
    // ergens in kunnen werken. Best-effort: een dubbel (unieke index op
    // client_id + lower(naam)) of ontbrekende tabel mag het aanmaken van de
    // klant nooit laten mislukken.
    try {
      await admin.from('client_upload_folders').insert({ client_id: client.id, naam: 'Algemeen', door_naam: 'NextGenMedia' })
    } catch { /* zie klantmap onder Klantuploads */ }

    // Create client_services — active: false by default.
    // Portal access is granted separately by admin AFTER the client signs the contract.
    const serviceRows = data.services.map((slug) => ({
      client_id: client.id,
      service_slug: slug,
      config: slug === 'webdesign'
        ? { maintenance_included: data.webdesign_maintenance_included }
        : slug === 'ads'
        ? { budget: data.ads_budget }
        : slug === 'social-media'
        ? { posts: data.posts_per_month, reels: data.reels_per_month, stories: data.stories_per_month, channels: data.platforms }
        : {},
      active: false,
    }))
    // Ook hier: een fout maakt niets ongedaan, ze komt in het antwoord.
    const { error: dienstenFout } = serviceRows.length > 0 ? await admin.from('client_services').insert(serviceRows) : { error: null }
    if (dienstenFout) console.error('[clients.POST] diensten niet bewaard', dienstenFout.message)

    // Create service_contracts — per service with its own start date and duration
    const contractRows = data.services.flatMap((slug) => {
      const cfg = getServiceCfg(slug)
      const basis = { clientId: client.id, slug, start: cfg.start_month }
      const rij = dienstContract({
        ...basis, maanden: cfg.contract_months,
        config: slug === 'social-media'
          ? { reels: data.reels_per_month, posts: data.posts_per_month, stories: data.stories_per_month, channels: data.platforms, contract_months: cfg.contract_months }
          : slug === 'ads' ? { budget: data.ads_budget } : {},
      })
      return slug === 'webdesign' && data.webdesign_maintenance_included
        ? [rij, dienstContract({ ...basis, model: 'webdesign_maintenance', maanden: 12, config: {} })]
        : [rij]
    })
    // De klant bestaat dan al: een fout hier komt in het logboek en in het antwoord, maar maakt niets ongedaan.
    const looptijdFout = contractRows.length > 0
      ? await bewaarDienstContracten((rijen) => admin.from('service_contracts').insert(rijen), contractRows)
      : null
    if (looptijdFout) console.error('[clients.POST] looptijd per dienst niet bewaard', looptijdFout)

    // Framer-site met CMS: de inhoud meteen ophalen zodat de klant direct een
    // gevulde CMS heeft. Best-effort — een mislukte import mag het aanmaken van
    // de klant nooit ongedaan maken (de admin kan altijd "CMS ophalen" klikken).
    if (data.website_platform === 'framer' && data.cms_enabled && data.framer_project_url && data.framer_api_key) {
      try {
        const { importFramerCms } = await import('@/lib/cms-import')
        await importFramerCms(client.id)
      } catch { /* zie CMS-kaart op de klantdetail */ }
    }

    // Invalidate caches so new client appears in lists immediately
    try {
      revalidatePath('/admin/clients')
      revalidatePath('/admin')
    } catch { }

    const waarschuwing = [
      dienstenFout && 'De diensten zijn niet bewaard. Duid ze aan op de klantfiche.',
      looptijdFout && 'De startdatum en looptijd per dienst zijn niet bewaard. Vul ze aan op de klantfiche.',
    ].filter(Boolean).join(' ')
    return NextResponse.json({ ok: true, clientId: client.id, ...(waarschuwing ? { waarschuwing } : {}) })
  } catch (err) {
    const message = err instanceof z.ZodError
      ? err.errors.map((e) => e.message).join(', ')
      : err instanceof Error ? err.message : 'Onbekende fout'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
