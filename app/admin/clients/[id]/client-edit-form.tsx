'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Edit2, Save, X, BadgeCheck } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { BtwOpzoeken } from '@/components/admin/btw-opzoeken'
import type { BtwGegevens } from '@/lib/btw-register'
import { itemVerschil } from '@/lib/content/item-verschil'
import { GEEN_BEDRAG, getalAlsInvoer, isGeenBedrag, leesGetal } from '@/lib/getal'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { dagBrussel } from '@/lib/personeel/tijd'

const ALL_SERVICES = [
  { slug: 'social-media', label: 'Social Media Management' },
  { slug: 'webdesign', label: 'Website' },
  { slug: 'foto-video', label: 'Foto & Videografie' },
  { slug: 'grafisch-ontwerp', label: 'Grafisch Ontwerp' },
  { slug: 'marketing-consultancy', label: 'Marketing Consultancy' },
  { slug: 'ads', label: 'Google Advertising' },
]

const PLATFORMS = [
  { slug: 'meta', label: 'Meta' },
  { slug: 'linkedin', label: 'LinkedIn' },
  { slug: 'tiktok', label: 'TikTok' },
  { slug: 'pinterest', label: 'Pinterest' },
  { slug: 'twitter', label: 'Twitter/X' },
]

const DURATION_PRESETS = [1, 3, 6, 12, 18, 24, 36]

type ServiceCfg = { start_month: string; contract_months: number }

const thisMonth = () => dagBrussel(new Date()).slice(0, 7)

type Client = {
  id: string
  company_name: string
  contact_name: string | null
  niche: string | null
  website_url: string | null
  customer_since?: string | null
  sales_verantwoordelijke?: string | null
  appointment_setter?: string | null
  btw_nummer?: string | null
  adres_straat?: string | null
  adres_postcode?: string | null
  adres_gemeente?: string | null
  adres_land?: string | null
  facturatie_email?: string | null
}

// Officiële naam en adres uit het btw-register (zelfde werking als in Facturen).
const OFFICIEEL = [['company_name', 'naam', 'Naam'], ['adres_straat', 'straat', 'Straat en nummer'], ['adres_postcode', 'postcode', 'Postcode'], ['adres_gemeente', 'gemeente', 'Gemeente'], ['adres_land', 'land', 'Land']] as const
const zelfde = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

export function ClientEditForm({
  client,
  verantwoordelijken = [],
  services: initialServices,
  serviceContracts = {},
  socialConfig,
  adsConfig,
  webdesignConfig,
}: {
  client: Client
  verantwoordelijken?: string[]
  services: string[]
  serviceContracts?: Record<string, ServiceCfg>
  socialConfig: { posts?: number; reels?: number; stories?: number; channels?: string[] }
  adsConfig: { budget?: number }
  webdesignConfig: { maintenance_included?: boolean }
}) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [gevonden, setGevonden] = useState<BtwGegevens | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Wat er nu bewaard is, zoals dit formulier het toont. */
  const stand = () => ({
    form: {
      company_name: client.company_name,
      contact_name: client.contact_name ?? '',
      niche: client.niche ?? '',
      website_url: client.website_url ?? '',
      customer_since: client.customer_since ? client.customer_since.slice(0, 10) : '',
      btw_nummer: client.btw_nummer ?? '',
      adres_straat: client.adres_straat ?? '',
      adres_postcode: client.adres_postcode ?? '',
      adres_gemeente: client.adres_gemeente ?? '',
      adres_land: client.adres_land ?? '',
      facturatie_email: client.facturatie_email ?? '',
      sales_verantwoordelijke: client.sales_verantwoordelijke ?? '',
      appointment_setter: client.appointment_setter ?? '',
    },
    services: initialServices,
    posts: String(socialConfig.posts ?? 0), reels: String(socialConfig.reels ?? 0), stories: String(socialConfig.stories ?? 0),
    platforms: socialConfig.channels ?? [], adsBudget: getalAlsInvoer(adsConfig.budget), contracten: serviceContracts,
  })
  // Wat er stond toen je begon. Enkel wat je zelf veranderde gaat mee bij het opslaan: wat intussen elders ingevuld
  // werd (btw-nummer in Facturen, een dienst na een aanvaarde offerte) blijft staan.
  const [begin, setBegin] = useState(stand)

  const [form, setForm] = useState(begin.form)
  const [services, setServices] = useState<string[]>(begin.services)
  const [posts, setPosts] = useState(begin.posts)
  const [reels, setReels] = useState(begin.reels)
  const [stories, setStories] = useState(begin.stories)
  const [platforms, setPlatforms] = useState<string[]>(begin.platforms)
  // Onderhoud beheer je in de Website-kaart; hier bepaalt het enkel of een website een contractduur heeft.
  const maintenanceIncluded = webdesignConfig.maintenance_included ?? false
  const [adsBudget, setAdsBudget] = useState(begin.adsBudget)

  const [serviceConfig, setServiceConfig] = useState<Record<string, ServiceCfg>>(begin.contracten)

  const hasSocial = services.includes('social-media')
  const hasAds = services.includes('ads')

  const getServiceCfg = (slug: string): ServiceCfg =>
    serviceConfig[slug] ?? { start_month: thisMonth(), contract_months: 12 }

  const updateServiceCfg = (slug: string, patch: Partial<ServiceCfg>) =>
    setServiceConfig(prev => ({ ...prev, [slug]: { ...(prev[slug] ?? { start_month: thisMonth(), contract_months: 12 }), ...patch } }))

  const toggleService = (slug: string) => {
    const isSelected = services.includes(slug)
    setServices(prev => isSelected ? prev.filter(s => s !== slug) : [...prev, slug])
    if (!isSelected) {
      setServiceConfig(prev => ({ ...prev, [slug]: prev[slug] ?? { start_month: thisMonth(), contract_months: 12 } }))
    }
  }

  // Contractduur zoals bij "Klant toevoegen": niet bij een website zonder onderhoud (eenmalig project).
  const toontDuur = (slug: string) => slug !== 'webdesign' || maintenanceIncluded

  const togglePlatform = (slug: string) =>
    setPlatforms(prev => prev.includes(slug) ? prev.filter(s => s !== slug) : [...prev, slug])

  /** Enkel wat je zelf veranderde sinds je begon. */
  const wijzigingen = () => {
    const service_configs: Record<string, Partial<ServiceCfg>> = {}
    for (const slug of services) {
      const cfg = getServiceCfg(slug)
      const orig = begin.contracten[slug]
      // Een exacte startdatum uit een getekend contract blijft ongemoeid als je er niet aan komt.
      if (orig && orig.start_month === cfg.start_month && (!toontDuur(slug) || orig.contract_months === cfg.contract_months)) continue
      if (!orig && begin.services.includes(slug) && !serviceConfig[slug]) continue
      service_configs[slug] = toontDuur(slug) ? cfg : { start_month: cfg.start_month }
    }
    const anders = (a: string[], b: string[]) => [...a].sort().join() !== [...b].sort().join()
    return {
      ...itemVerschil(begin.form, form).patch,
      ...(posts !== begin.posts ? { posts_per_month: parseInt(posts) || 0 } : {}),
      ...(reels !== begin.reels ? { reels_per_month: parseInt(reels) || 0 } : {}),
      ...(stories !== begin.stories ? { stories_per_month: parseInt(stories) || 0 } : {}),
      ...(anders(platforms, begin.platforms) ? { platforms, platforms_bij_openen: begin.platforms } : {}),
      ...(adsBudget !== begin.adsBudget ? { ads_budget: leesGetal(adsBudget) } : {}),
      ...(anders(services, begin.services) ? { services } : {}),
      ...(Object.keys(service_configs).length ? { service_configs } : {}),
    }
  }

  /** De klant zoals de pagina ze had toen je bewaarde: zolang de pagina niet vernieuwd is, staat in het formulier al wat nieuwer is. */
  const bijBewaren = useRef<typeof client | null>(null)
  /** Openen met wat er nu bewaard is; wat je al veranderde en nog niet bewaarde, blijft staan. */
  const openen = () => {
    if (Object.keys(wijzigingen()).length === 0 && client !== bijBewaren.current) {
      const nu = stand()
      setBegin(nu); setForm(nu.form); setServices(nu.services); setPosts(nu.posts); setReels(nu.reels); setStories(nu.stories)
      setPlatforms(nu.platforms); setAdsBudget(nu.adsBudget); setServiceConfig(nu.contracten)
    }
    setEditing(true)
  }

  const handleSave = async () => {
    if (hasAds && isGeenBedrag(adsBudget)) { setError(GEEN_BEDRAG); return }
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/clients/${client.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...wijzigingen(), services, services_bij_openen: begin.services }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? 'Mislukt')
      setBegin({ form, services, posts, reels, stories, platforms, adsBudget, contracten: serviceConfig })
      bijBewaren.current = client
      setEditing(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fout')
    } finally {
      setLoading(false)
    }
  }

  // Wat het btw-register anders zegt dan wat er nu staat (lege velden zijn al ingevuld).
  const verschil = gevonden ? OFFICIEEL.filter(([k, g]) => !!gevonden[g] && !!form[k].trim() && !zelfde(form[k], String(gevonden[g]))) : []

  const inp = 'input-base'
  const lbl = 'block text-xs font-medium text-gray-500 mb-1'

  if (!editing) {
    return (
      <button onClick={openen} className="btn-secondary w-full">
        <Edit2 className="h-4 w-4" />
        Klant & diensten bewerken
      </button>
    )
  }

  return (
    <div className="card-base space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-gray-900">Bewerken</h2>
        <button onClick={() => setEditing(false)} className="text-gray-400 hover:text-gray-600">
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Basic info */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold text-gray-400">Bedrijfsgegevens</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Bedrijfsnaam</label>
            <input className={inp} value={form.company_name} onChange={e => setForm(p => ({ ...p, company_name: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Contactpersoon</label>
            <input className={inp} value={form.contact_name} onChange={e => setForm(p => ({ ...p, contact_name: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Niche</label>
            <input className={inp} value={form.niche} onChange={e => setForm(p => ({ ...p, niche: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Website</label>
            <input type="url" className={inp} value={form.website_url} onChange={e => setForm(p => ({ ...p, website_url: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>BTW-nummer</label>
            <input className={inp} value={form.btw_nummer} onChange={e => setForm(p => ({ ...p, btw_nummer: e.target.value }))} placeholder="BE0123456789" />
            <p className="text-[11px] text-gray-400 mt-1">Het btw-register vult naam en adres in. Komt op contracten en facturen.</p>
            {/* Lege adresvelden vult het meteen; wat al anders staat, neem je over met één klik. */}
            <BtwOpzoeken btw={form.btw_nummer} opstart onNetjes={(x) => setForm((p) => ({ ...p, btw_nummer: x }))} onGevonden={(g) => {
              setGevonden(g)
              setForm((p) => ({
                ...p,
                adres_straat: p.adres_straat.trim() ? p.adres_straat : g.straat ?? '',
                adres_postcode: p.adres_postcode.trim() ? p.adres_postcode : g.postcode ?? '',
                adres_gemeente: p.adres_gemeente.trim() ? p.adres_gemeente : g.gemeente ?? '',
                adres_land: p.adres_land.trim() ? p.adres_land : g.land ?? '',
              }))
            }} />
          </div>
          {verschil.length > 0 && gevonden && (
            <div className="sm:col-span-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1.5">
              <div className="font-medium inline-flex items-center gap-1.5"><BadgeCheck className="h-3.5 w-3.5" />Het btw-register zegt iets anders</div>
              <ul className="space-y-0.5">{verschil.map(([k, g, label]) => <li key={k}>{label}: <s className="text-amber-800">{form[k]}</s> → <b>{gevonden[g]}</b></li>)}</ul>
              <button type="button" onClick={() => setForm((p) => {
                const n = { ...p }
                for (const [k, g] of OFFICIEEL) if (gevonden[g]) n[k] = String(gevonden[g])
                return n
              })} className="btn-primary text-xs">Officiële gegevens overnemen</button>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className={lbl}>Straat en nummer</label>
            <input className={inp} value={form.adres_straat} autoComplete="street-address" onChange={e => setForm(p => ({ ...p, adres_straat: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Postcode</label>
            <input className={inp} value={form.adres_postcode} autoComplete="postal-code" onChange={e => setForm(p => ({ ...p, adres_postcode: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Gemeente</label>
            <input className={inp} value={form.adres_gemeente} autoComplete="address-level2" onChange={e => setForm(p => ({ ...p, adres_gemeente: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Land</label>
            <input className={inp} value={form.adres_land} placeholder="België" onChange={e => setForm(p => ({ ...p, adres_land: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>E-mailadres voor facturen</label>
            <input type="email" className={inp} value={form.facturatie_email} placeholder="als het anders is" onChange={e => setForm(p => ({ ...p, facturatie_email: e.target.value }))} />
          </div>
          <div>
            <label className={lbl}>Klant sinds</label>
            <input type="date" className={inp} value={form.customer_since} onChange={e => setForm(p => ({ ...p, customer_since: e.target.value }))} />
            <p className="text-[11px] text-gray-400 mt-1">Bepaalt het commissiejaar (10/8/5%) voor partners.</p>
          </div>
        </div>
      </div>

      {/* Verkoop: wiens klant is dit, en wie zette de appointment (vesting 50/50) */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold text-gray-400">Verkoop</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Klant van (closer)</label>
            <select className={inp} value={form.sales_verantwoordelijke} onChange={e => setForm(p => ({ ...p, sales_verantwoordelijke: e.target.value }))}>
              <option value="">— nog niet gekozen —</option>
              {[...verantwoordelijken, ...(form.sales_verantwoordelijke && !verantwoordelijken.includes(form.sales_verantwoordelijke) ? [form.sales_verantwoordelijke] : [])].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            <p className="text-[11px] text-gray-400 mt-1">Het vaste aanspreekpunt bij ons voor deze klant.</p>
          </div>
          <div>
            <label className={lbl}>Appointment gezet door</label>
            <select className={inp} value={form.appointment_setter} onChange={e => setForm(p => ({ ...p, appointment_setter: e.target.value }))}>
              <option value="">— nog niet gekozen —</option>
              {[...verantwoordelijken, ...(form.appointment_setter && !verantwoordelijken.includes(form.appointment_setter) ? [form.appointment_setter] : [])].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
            <p className="text-[11px] text-gray-400 mt-1">Voor de vesting: appointment en close tellen elk voor 50%.</p>
          </div>
        </div>
      </div>

      {/* Services */}
      <div className="space-y-3">
        <h3 className="text-xs font-semibold text-gray-400">Diensten</h3>
        <div className="grid grid-cols-2 gap-2">
          {ALL_SERVICES.map(s => (
            <button
              key={s.slug}
              type="button"
              onClick={() => toggleService(s.slug)}
              className={`px-3 py-2 rounded-lg border text-sm font-medium text-left transition-colors ${
                services.includes(s.slug)
                  ? 'border-gray-900 bg-gray-100 text-black'
                  : 'border-gray-200 text-gray-500 hover:border-gray-300'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-gray-400">Uitvinken zet de dienst stop (portaaltoegang vervalt); de historiek blijft bewaard. Portaaltoegang zelf beheer je in de kaart Portaaltoegang.</p>

        {/* Start maand + contractduur per dienst */}
        {services.length > 0 && (
          <div className="space-y-2 pt-1">
            {services.map(slug => {
              const label = ALL_SERVICES.find(s => s.slug === slug)?.label ?? slug
              const cfg = getServiceCfg(slug)
              return (
                <div key={slug} className="border border-gray-200 rounded-xl p-3 space-y-3 bg-gray-50/60">
                  <div className="text-sm font-semibold text-gray-800">{label}</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={lbl}>Startmaand</label>
                      <DatumInvoer type="month" className={inp} waarde={cfg.start_month}
                        onKies={m => updateServiceCfg(slug, { start_month: m })} />
                    </div>
                    {toontDuur(slug) && (
                      <div>
                        <label className={lbl}>Contractduur (maanden)</label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {DURATION_PRESETS.map(m => (
                            <button key={m} type="button" onClick={() => updateServiceCfg(slug, { contract_months: m })}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                                cfg.contract_months === m ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600 bg-white hover:border-gray-400'
                              }`}>
                              {m}m
                            </button>
                          ))}
                          <GetalInvoer className={`${inp} !w-20`} waarde={cfg.contract_months} leeg={12} min={1} max={120}
                            onWaarde={n => updateServiceCfg(slug, { contract_months: Math.max(1, Math.round(n)) })}
                            aria-label="Contractduur in maanden" />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Social media settings */}
      {hasSocial && (
        <div className="space-y-3 border-t border-gray-100 pt-3">
          <h3 className="text-xs font-semibold text-gray-400">Social Media instellingen</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Posts/maand</label>
              <input type="number" min="0" max="60" className={inp} value={posts} onChange={e => setPosts(e.target.value)} />
            </div>
            <div>
              <label className={lbl}>Reels/maand</label>
              <input type="number" min="0" max="60" className={inp} value={reels} onChange={e => setReels(e.target.value)} />
            </div>
            <div>
              <label className={lbl}>Stories/maand</label>
              <input type="number" min="0" max="60" className={inp} value={stories} onChange={e => setStories(e.target.value)} />
            </div>
          </div>
          <div>
            <label className={lbl}>Kanalen</label>
            <div className="flex flex-wrap gap-2 mt-1">
              {PLATFORMS.map(p => (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => togglePlatform(p.slug)}
                  className={`px-3 py-1 rounded-full border text-xs font-medium transition-colors ${
                    platforms.includes(p.slug)
                      ? 'border-gray-900 bg-gray-100 text-black'
                      : 'border-gray-200 text-gray-500 hover:border-gray-300'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Website-instellingen (type site, CMS, beheerlink én onderhoud) staan
          bewust in de Website-kaart op deze pagina — één plek, geen dubbele bron. */}

      {/* Ads settings */}
      {hasAds && (
        <div className="border-t border-gray-100 pt-3">
          <h3 className="text-xs font-semibold text-gray-400 mb-3">Advertising</h3>
          <div>
            <label className={lbl}>Maandelijks budget (€)</label>
            <input type="text" inputMode="decimal" autoComplete="off" className={inp} value={adsBudget} onChange={e => setAdsBudget(e.target.value)} placeholder="500" />
          </div>
        </div>
      )}

      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>
      )}

      <div className="flex gap-2">
        <button onClick={handleSave} disabled={loading} className="btn-primary">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Opslaan
        </button>
        <button onClick={() => setEditing(false)} className="btn-secondary">Annuleren</button>
      </div>
    </div>
  )
}
