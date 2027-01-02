'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, LayoutTemplate, Loader2, Upload, Trash2, Sliders, Send, X, FileText, Pencil, Tags } from 'lucide-react'
import { toast } from 'sonner'
import { TEMPLATE_CATEGORIES } from '@/lib/contract-status'
import { pdfTeGroot, MAX_PDF_MB, readJson } from '@/lib/upload'
import { laadContractPdfOp } from '@/lib/contracten/pdf-opladen'
import { Dialoog, Bevestig, INP } from '@/app/admin/instellingen/ui'
import { ContracttypesBeheer } from '../contracttypes-beheer'
import { KlantKiezer, vulOndertekenaar, type KlantOptie } from '@/components/admin/klant-kiezer'
import { PipelineKeuze, pipelineKlaar, pipelineVelden, type PipelineWaarde } from '@/components/admin/pipeline-keuze'
import { VerantwoordelijkeKiezer } from '@/components/admin/verantwoordelijke-kiezer'
import { BedrijfKiezer, BedrijfLabel } from '@/components/admin/bedrijf-kiezer'
import { NgsSoortKiezer } from '@/components/admin/ngs-soort-kiezer'
import type { NgsSoort } from '@/lib/uitvoering/model'
import { SERVICE_SLUG_NAAR_DIENST, STANDAARD_DIENSTEN } from '@/lib/bedrijven/model'
import type { ContractVerantwoordelijke } from '@/lib/contracten/verantwoordelijke'
import { useEenTegelijk } from '@/lib/een-tegelijk'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

type Template = {
  id: string; name: string; category: string | null; active: boolean
  pdf_path: string | null; field_count: number; created_at: string
  /** Voor welk bedrijf (verbeterplan C24); leeg = beide. */
  bedrijf?: string | null
}
type Client = KlantOptie

const SERVICES = [
  { slug: '', label: '— Geen koppeling —' },
  { slug: 'social-media', label: 'Social Media Management' },
  { slug: 'webdesign', label: 'Website' },
  { slug: 'foto-video', label: 'Foto & Videografie' },
  { slug: 'grafisch-ontwerp', label: 'Grafisch Ontwerp' },
  { slug: 'marketing-consultancy', label: 'Marketing Consultancy' },
  { slug: 'ads', label: 'Google Advertising' },
]

export function TemplatesClient({
  initialTemplates, clients,
}: { initialTemplates: Template[]; clients: Client[] }) {
  const router = useRouter()
  const [createOpen, setCreateOpen] = useState(false)
  const [useTpl, setUseTpl] = useState<Template | null>(null)
  const [editTpl, setEditTpl] = useState<Template | null>(null)
  const [delTpl, setDelTpl] = useState<Template | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [typesOpen, setTypesOpen] = useState(false)
  // ?template=<id> opent die template meteen (bv. de verlengingstemplate vanuit het verlengingsgesprek).
  useEffect(() => {
    try {
      const id = new URLSearchParams(window.location.search).get('template')
      const t = id ? initialTemplates.find((x) => x.id === id && x.pdf_path) : null
      if (t) setUseTpl(t)
    } catch { /* geen parameter */ }
  }, [initialTemplates])

  const toggleActive = async (t: Template) => {
    try {
      const res = await fetch(`/api/admin/contract-templates/${t.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !t.active }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Bijwerken mislukt')
      router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  const del = async () => {
    if (!delTpl) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/admin/contract-templates/${delTpl.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Verwijderen mislukt')
      toast.success('Template verwijderd')
      setDelTpl(null)
      router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setDeleting(false) }
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Tabs */}
      <div className="flex items-center gap-2">
        <Link href="/admin/contracts" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border bg-white text-gray-600 border-gray-200 hover:bg-gray-50">
          <FileText className="h-4 w-4" />Contracten
        </Link>
        <Link href="/admin/contracts/templates" className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border bg-gray-900 text-white border-gray-900">
          <LayoutTemplate className="h-4 w-4" />Templates
        </Link>
      </div>

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Contracttemplates</h1>
          <p className="text-sm text-gray-500 mt-0.5">{initialTemplates.length} template(s) — herbruikbare basiscontracten</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => setTypesOpen(true)} className="btn-secondary shrink-0">
            <Tags className="h-4 w-4" />Contracttypes beheren
          </button>
          <button onClick={() => setCreateOpen(true)} className="btn-primary shrink-0">
            <Plus className="h-4 w-4" />Nieuwe template
          </button>
        </div>
      </div>

      {initialTemplates.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl text-center py-16 text-gray-400">
          <LayoutTemplate className="h-8 w-8 mx-auto mb-3 opacity-30" />
          <p className="text-sm">Nog geen templates</p>
          <button onClick={() => setCreateOpen(true)} className="btn-primary mt-4 inline-flex">
            <Plus className="h-4 w-4" />Eerste template aanmaken
          </button>
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {initialTemplates.map((t) => (
            <div key={t.id} className="card-base space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold truncate">{t.name}</h3>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    {t.bedrijf && <BedrijfLabel bedrijf={t.bedrijf} />}
                    {t.category && <p className="text-xs text-gray-500">{t.category}</p>}
                  </div>
                </div>
                <span className={`status-badge shrink-0 ${t.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                  {t.active ? 'Actief' : 'Inactief'}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-gray-400">
                <span>{t.field_count} veld(en)</span>
                <span>{t.pdf_path ? 'PDF ✓' : 'Geen PDF'}</span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button onClick={() => setUseTpl(t)} disabled={!t.pdf_path} className="btn-primary text-xs flex-1 justify-center disabled:opacity-40">
                  <Send className="h-3.5 w-3.5" />Nieuw contract
                </button>
                <Link href={`/admin/contracts/templates/${t.id}`} className="btn-secondary text-xs">
                  <Sliders className="h-3.5 w-3.5" />Velden
                </Link>
                <button onClick={() => setEditTpl(t)} className="btn-secondary text-xs">
                  <Pencil className="h-3.5 w-3.5" />Bewerken
                </button>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
                  <input type="checkbox" checked={t.active} onChange={() => toggleActive(t)} />
                  Actief
                </label>
                <button onClick={() => setDelTpl(t)} className="btn-secondary text-xs px-2.5 py-1.5 text-red-600">
                  <Trash2 className="h-3.5 w-3.5" />Verwijderen
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {createOpen && <CreateDialog onClose={() => setCreateOpen(false)} onDone={() => { setCreateOpen(false); router.refresh() }} />}
      {useTpl && <FromTemplateDialog template={useTpl} clients={clients} onClose={() => setUseTpl(null)} />}
      {editTpl && <EditDialog template={editTpl} onClose={() => setEditTpl(null)} onDone={() => { setEditTpl(null); router.refresh() }} />}
      {delTpl && (
        <Bevestig
          titel="Template verwijderen"
          tekst={<>Template <strong>{delTpl.name}</strong> verwijderen, samen met de PDF en de veldinstellingen? Bestaande contracten die uit deze template gemaakt zijn blijven ongewijzigd. Dit kan niet ongedaan gemaakt worden.</>}
          bevestigLabel="Verwijderen" gevaarlijk bezig={deleting}
          onBevestig={() => void del()} onAnnuleer={() => setDelTpl(null)}
        />
      )}
      {typesOpen && <ContracttypesBeheer onSluit={() => setTypesOpen(false)} />}
    </div>
  )
}

function CreateDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('')
  const [category, setCategory] = useState<string>(TEMPLATE_CATEGORIES[0])
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = useEenTegelijk(async () => {
    if (!name.trim()) { setError('Naam is verplicht'); return }
    if (file && pdfTeGroot(file)) { setError(`PDF te groot — max ${MAX_PDF_MB} MB.`); return }
    setLoading(true); setError(null)
    try {
      const fd = new FormData()
      fd.append('name', name)
      fd.append('category', category)
      // De pdf gaat rechtstreeks naar de opslag (tot 10 MB).
      if (file) fd.append('pdf_pad', await laadContractPdfOp(file))
      const res = await fetch('/api/admin/contract-templates', { method: 'POST', body: fd })
      const json = await readJson(res)
      toast.success('Template aangemaakt')
      // Direct door naar veldbewerking als er een PDF is.
      if (file && json.id) { window.location.href = `/admin/contracts/templates/${json.id}` }
      else onDone()
    } catch (e) { setError(e instanceof Error ? e.message : 'Fout'); setLoading(false) }
  })

  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg'
  return (
    <Modal title="Nieuwe template" onClose={onClose}>
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Naam *</label>
          <input className={inp} value={name} onChange={(e) => setName(e.target.value)} placeholder="Social Media pakket 1 — standaard" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Categorie</label>
          <select className={inp} value={category} onChange={(e) => setCategory(e.target.value)}>
            {TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">PDF</label>
          <label className="flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed border-gray-200 rounded-xl cursor-pointer hover:border-gray-900">
            <Upload className="h-5 w-5 text-gray-400" />
            <span className="text-sm text-gray-500">{file ? file.name : 'Klik om PDF te selecteren'}</span>
            <input type="file" accept=".pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <p className="text-[11px] text-gray-400 mt-1">Na uploaden ga je naar AI-analyse om velden te detecteren.</p>
        </div>
        {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}
        <div className="flex gap-2 pt-1">
          <button onClick={submit} disabled={loading} className="btn-primary flex-1 justify-center">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Aanmaken
          </button>
          <button onClick={onClose} className="btn-secondary">Annuleer</button>
        </div>
      </div>
    </Modal>
  )
}

function EditDialog({ template, onClose, onDone }: { template: Template; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(template.name)
  const [category, setCategory] = useState<string>(template.category ?? '')
  const [bedrijf, setBedrijf] = useState<string | null>(template.bedrijf ?? null)
  const [loading, setLoading] = useState(false)
  const categories: string[] = [...TEMPLATE_CATEGORIES]
  if (template.category && !categories.includes(template.category)) categories.unshift(template.category)

  const submit = useEenTegelijk(async () => {
    if (!name.trim()) { toast.error('Naam is verplicht'); return }
    setLoading(true)
    try {
      // Enkel wat je veranderde: wat een collega intussen aanpaste, blijft staan.
      const anders = enkelGewijzigd({ name: name.trim(), category: category || null, bedrijf }, { name: template.name, category: template.category || null, bedrijf: template.bedrijf ?? null })
      if (Object.keys(anders).length) {
        const res = await fetch(`/api/admin/contract-templates/${template.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(anders),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || 'Opslaan mislukt')
      }
      toast.success('Template bijgewerkt')
      onDone()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setLoading(false) }
  })

  return (
    <Dialoog titel="Template bewerken" onSluit={onClose}>
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Naam *</label>
          <input className={INP} value={name} maxLength={200} onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submit() } }} />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Categorie</label>
          <select className={INP} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">— Geen categorie —</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Bedrijf</label>
          <BedrijfKiezer waarde={bedrijf} onChange={setBedrijf} />
          {bedrijf && <button type="button" className="text-[11px] text-gray-500 hover:underline mt-1" onClick={() => setBedrijf(null)}>Voor beide bedrijven</button>}
        </div>
        <p className="text-[11px] text-gray-400">PDF, velden en handtekeningzone pas je aan via &quot;Velden&quot;. Bestaande contracten blijven ongewijzigd.</p>
        <div className="flex gap-2 justify-end pt-1">
          <button onClick={onClose} disabled={loading} className="btn-secondary">Annuleren</button>
          <button onClick={() => void submit()} disabled={loading || !name.trim()} className="btn-primary disabled:opacity-40">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}Opslaan
          </button>
        </div>
      </div>
    </Dialoog>
  )
}

function FromTemplateDialog({ template, clients, onClose }: { template: Template; clients: Client[]; onClose: () => void }) {
  const [klanten, setKlanten] = useState<Client[]>(clients)
  // Vanaf een projectkaart: ?client=<id>&opdracht=<id> (het contract hangt dan aan die kaart).
  const vooraf = (() => { try { return new URLSearchParams(window.location.search) } catch { return new URLSearchParams() } })()
  const [clientId, setClientId] = useState(/^[0-9a-f-]{36}$/i.test(vooraf.get('client') ?? '') ? (vooraf.get('client') as string) : '')
  const opdrachtId = /^[0-9a-f-]{36}$/i.test(vooraf.get('opdracht') ?? '') ? vooraf.get('opdracht') : null
  // Vanaf een deal van NextGenSolutions (voorstel): ?client=<id>&deal=<id>. Het contract hangt dan aan de deal, niet aan Projecten.
  const dealId = /^[0-9a-f-]{36}$/i.test(vooraf.get('deal') ?? '') ? vooraf.get('deal') : null
  // Verlengingsgesprek (werking versie 3): ?van=&tot=&maanden= = voorstel voor de looptijd van het nieuwe contract.
  const isDag = (v: string | null) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)
  const verlenging = isDag(vooraf.get('van')) && isDag(vooraf.get('tot')) ? { van: vooraf.get('van') as string, tot: vooraf.get('tot') as string, maanden: Number(vooraf.get('maanden')) || null } : null
  const [looptijd, setLooptijd] = useState<{ van: string; tot: string } | null>(verlenging ? { van: verlenging.van, tot: verlenging.tot } : null)
  const [service, setService] = useState('')
  const [signerName, setSignerName] = useState('')
  const [signerEmail, setSignerEmail] = useState('')
  const [title, setTitle] = useState(template.name)
  const [expiresAt, setExpiresAt] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Wie volgt het contract op en tekent namens ons tegen (verplicht). Voorstel uit de kaart of de klant.
  const [verantwoordelijke, setVerantwoordelijke] = useState<ContractVerantwoordelijke | null>(null)
  const [zelfGekozen, setZelfGekozen] = useState(false)
  // Voor welk bedrijf (verbeterplan fase 1): verplicht. Voorstel uit de projectkaart of de dienst.
  const dienstBedrijf = (slug: string) => STANDAARD_DIENSTEN.find((x) => x.slug === SERVICE_SLUG_NAAR_DIENST[slug])?.bedrijf ?? null
  const [bedrijf, setBedrijf] = useState<string | null>(() => (dealId ? 'nextgensolutions' : null) ?? (template.bedrijf && template.bedrijf !== "algemeen" ? template.bedrijf : null) ?? dienstBedrijf(service))
  const [bedrijfZelf, setBedrijfZelf] = useState(false)
  // Solutions (30 nov 2026): audit, implementatie of anders. Bepaalt de kaart op Projecten.
  const [ngsSoort, setNgsSoort] = useState<NgsSoort | null>(null)
  // Pipeline (21 dec 2026): nieuwe of bestaande kaart. Vanaf een kaart of een deal hangt het contract daar al aan.
  const vanKaart = !!opdrachtId || !!dealId
  const [pipeline, setPipeline] = useState<PipelineWaarde>({ soort: 'nieuw', opdrachtId: null })
  const [klantOk, setKlantOk] = useState(false)
  const vraagVoorstel = useLaatsteVraag()
  useEffect(() => {
    const geldt = vraagVoorstel()
    if (zelfGekozen) return
    const q = new URLSearchParams({ ...(clientId ? { client: clientId } : {}), ...(opdrachtId ? { opdracht: opdrachtId } : {}) })
    if (!q.toString()) return
    fetch(`/api/admin/contracts/verantwoordelijke?${q}`, { cache: 'no-store' })
      .then((r) => r.json()).then((j) => { if (!geldt()) return; if (j.voorstel) setVerantwoordelijke(j.voorstel); if (j.bedrijf) setBedrijf((b) => b ?? j.bedrijf) }).catch(() => null)
  }, [clientId, opdrachtId, zelfGekozen, vraagVoorstel])

  const submit = useEenTegelijk(async () => {
    if (!verantwoordelijke) { setError('Kies wie verantwoordelijk is voor dit contract.'); return }
    if (!bedrijf) { setError('Kies voor welk bedrijf dit contract is: NextGenMedia of NextGenSolutions.'); return }
    if (bedrijf === 'nextgensolutions' && !ngsSoort) { setError('Kies of dit contract voor een audit, een implementatie of iets anders is.'); return }
    if (!vanKaart && !clientId) { setError('Kies de klant: elk contract krijgt een kaart in de Pipeline.'); return }
    if (!vanKaart && !klantOk) { setError('Vul eerst de bedrijfsnaam, het btw-nummer en het adres van de klant aan (Pipeline).'); return }
    if (!vanKaart && !pipelineKlaar(pipeline, klantOk)) { setError('Kies de kaart in de Pipeline waar dit contract bij hoort.'); return }
    setLoading(true); setError(null)
    try {
      const res = await fetch('/api/admin/contracts/from-template', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template_id: template.id,
          client_id: clientId || null,
          service_slug: service || null,
          signer_name: signerName || null,
          signer_email: signerEmail || null,
          title: title || null,
          expires_at: expiresAt || null,
          ...(opdrachtId ? { opdracht_id: opdrachtId } : {}),
          ...(!vanKaart ? pipelineVelden(pipeline) : {}),
          ...(dealId ? { ngs_deal_id: dealId } : {}),
          ...(looptijd ? { start_date: looptijd.van, end_date: looptijd.tot } : {}),
          verantwoordelijke,
          bedrijf,
          ...(bedrijf === 'nextgensolutions' && ngsSoort ? { ngs_soort: ngsSoort } : {}),
        }),
      })
      const json = await readJson(res)
      window.location.href = `/admin/contracts/${json.id}`
    } catch (e) { setError(e instanceof Error ? e.message : 'Fout'); setLoading(false) }
  })

  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg'
  const lbl = 'block text-xs font-medium text-gray-600 mb-1'
  return (
    <Modal title="Nieuw contract uit template" onClose={onClose}>
      <div className="space-y-3">
        <p className="text-xs text-gray-500">Op basis van <b>{template.name}</b>. PDF, velden en handtekeningzone worden overgenomen — je kan ze daarna nog aanpassen.</p>
        <div>
          <label className={lbl}>Contracttitel</label>
          <input className={inp} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label className={lbl} htmlFor="tpl-klant">Klant {vanKaart ? '(optioneel)' : '*'}</label>
          <KlantKiezer id="tpl-klant" klanten={klanten} waarde={clientId} leegLabel="Geen klant (los/intern contract)" bron="contract-template"
            onNieuw={(k) => setKlanten((l) => [...l, k])}
            onKies={(k) => {
              const o = vulOndertekenaar({ naam: signerName, email: signerEmail }, klanten.find((c) => c.id === clientId), k)
              setClientId(k?.id ?? ''); setSignerName(o.naam); setSignerEmail(o.email)
            }} />
        </div>
        {!vanKaart && <PipelineKeuze clientId={clientId || null} voor="contract" waarde={pipeline} onWaarde={setPipeline} onKlantOk={setKlantOk} />}
        <div>
          <span className={lbl} id="tpl-bedrijf-label">Bedrijf *</span>
          <BedrijfKiezer id="tpl-bedrijf" waarde={bedrijf} onChange={(v) => { setBedrijf(v); setBedrijfZelf(true) }} />
        </div>
        {bedrijf === 'nextgensolutions' && (
          <div>
            <span className={lbl} id="tpl-soort-label">Waarvoor is dit contract? *</span>
            <NgsSoortKiezer id="tpl-soort" waarde={ngsSoort} onChange={setNgsSoort} />
          </div>
        )}
        <div>
          <span className={lbl} id="tpl-verantwoordelijke-label">Verantwoordelijke *</span>
          <VerantwoordelijkeKiezer id="tpl-verantwoordelijke" waarde={verantwoordelijke} onChange={(v) => { setVerantwoordelijke(v); setZelfGekozen(true) }} />
          <p className="text-[11px] text-gray-400 mt-1">Volgt het contract op en tekent namens ons tegen.</p>
        </div>
        <div>
          <label className={lbl}>Dienst (optioneel)</label>
          <select className={inp} value={service} onChange={(e) => { setService(e.target.value); const b = dienstBedrijf(e.target.value); if (b && !bedrijfZelf) setBedrijf(b) }}>
            {SERVICES.map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={lbl}>Ontvangernaam</label>
            <input className={inp} value={signerName} onChange={(e) => setSignerName(e.target.value)} placeholder="Jan Janssen" />
          </div>
          <div>
            <label className={lbl}>Ontvanger e-mail</label>
            <input type="email" className={inp} value={signerEmail} onChange={(e) => setSignerEmail(e.target.value)} placeholder="jan@bedrijf.be" />
          </div>
        </div>
        {verlenging && (
          <div className="rounded-lg border border-gray-200 p-3 space-y-2">
            <p className="text-xs font-medium text-gray-600">Verlenging{verlenging.maanden ? ` van ${verlenging.maanden} maanden` : ''} (voorstel)</p>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!looptijd} onChange={(e) => setLooptijd(e.target.checked ? { van: verlenging.van, tot: verlenging.tot } : null)} />Looptijd op het contract zetten</label>
            {looptijd && (
              <div className="grid grid-cols-2 gap-2">
                <div><label className={lbl}>Van</label><input type="date" className={inp} value={looptijd.van} onChange={(e) => setLooptijd({ ...looptijd, van: e.target.value })} /></div>
                <div><label className={lbl}>Tot</label><input type="date" className={inp} value={looptijd.tot} onChange={(e) => setLooptijd({ ...looptijd, tot: e.target.value })} /></div>
              </div>
            )}
          </div>
        )}
        <div>
          <label className={lbl}>Vervaldatum tekenlink (optioneel)</label>
          <input type="date" className={inp} value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
        </div>
        {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}
        <div className="flex gap-2 pt-1">
          <button onClick={submit} disabled={loading} className="btn-primary flex-1 justify-center">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Contract aanmaken
          </button>
          <button onClick={onClose} className="btn-secondary">Annuleer</button>
        </div>
      </div>
    </Modal>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-100 sticky top-0 bg-white">
          <h3 className="font-semibold">{title}</h3>
          <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}
