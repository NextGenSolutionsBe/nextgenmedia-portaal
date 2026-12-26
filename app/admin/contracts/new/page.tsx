'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { ChevronLeft, Loader2, Upload, PenLine, Send } from 'lucide-react'
import { readJson, pdfTeGroot, MAX_PDF_MB } from '@/lib/upload'
import { laadContractPdfOp } from '@/lib/contracten/pdf-opladen'
import { DURATION_TYPES } from '@/lib/contract-status'
import { ContracttypeKiezer } from '../contracttype-kiezer'
import { KlantKiezer, useDocKlant, vulOndertekenaar, type KlantOptie } from '@/components/admin/klant-kiezer'
import { VerantwoordelijkeKiezer } from '@/components/admin/verantwoordelijke-kiezer'
import { PipelineKeuze, pipelineKlaar, pipelineVelden, type PipelineWaarde } from '@/components/admin/pipeline-keuze'
import { BedrijfKiezer } from '@/components/admin/bedrijf-kiezer'
import { NgsSoortKiezer } from '@/components/admin/ngs-soort-kiezer'
import type { NgsSoort } from '@/lib/uitvoering/model'
import { SERVICE_SLUG_NAAR_DIENST, STANDAARD_DIENSTEN } from '@/lib/bedrijven/model'
import type { ContractVerantwoordelijke } from '@/lib/contracten/verantwoordelijke'
import { haalKlanten } from '@/lib/klanten-lijst'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { dagBrussel } from '@/lib/personeel/tijd'

export default function NewContractPage() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clients, setClients] = useState<KlantOptie[] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  // De pdf staat al in de opslag (meteen opgeladen om de klant eruit te lezen): bij Aanmaken niet opnieuw.
  const [opgeladen, setOpgeladen] = useState<{ file: File; pad: string } | null>(null)
  const doc = useDocKlant()
  // Wie volgt het contract op en tekent namens ons tegen (verplicht). Voorstel uit de kaart of de klant.
  const [verantwoordelijke, setVerantwoordelijke] = useState<ContractVerantwoordelijke | null>(null)
  const [zelfGekozen, setZelfGekozen] = useState(false)
  // Voor welk bedrijf (verbeterplan fase 1): verplicht. Voorstel uit de projectkaart of de dienst.
  const [bedrijf, setBedrijf] = useState<string | null>(null)
  const [bedrijfZelf, setBedrijfZelf] = useState(false)
  // Solutions (30 nov 2026): audit, implementatie of anders. Bepaalt de kaart op Projecten.
  const [ngsSoort, setNgsSoort] = useState<NgsSoort | null>(null)
  // Contract van de klant of een andere partij (3 dec 2026): enkel wij tekenen in de app, geen tekenlink.
  const [enkelOns, setEnkelOns] = useState(false)
  // Pipeline (21 dec 2026): nieuwe of bestaande kaart. Vanaf een kaart (?opdracht=) hangt het contract al aan die kaart.
  const [vanKaart, setVanKaart] = useState(false)
  const [pipeline, setPipeline] = useState<PipelineWaarde>({ soort: 'nieuw', opdrachtId: null })
  const [klantOk, setKlantOk] = useState(false)
  const vandaag = dagBrussel(new Date())
  const [form, setForm] = useState({
    client_id: '',
    title: '',
    contract_type: '',
    duration_type: '12m',
    service_slug: '',
    signer_name: '',
    signer_email: '',
    already_signed: false,
    signed_at: vandaag,
    start_month: vandaag.slice(0, 7),
    duration_months: '12',
  })

  useEffect(() => {
    // cache: 'no-store' guarantees the freshest clients list (newly created/deleted clients show immediately)
    void haalKlanten().then((l) => {
      setClients(l)
      // Kwam de klant uit het adres (?client=), dan de ondertekenaar invullen zoals wanneer je hem zelf kiest. Wat je al typte, blijft staan.
      setForm((p) => {
        const o = vulOndertekenaar({ naam: p.signer_name, email: p.signer_email }, null, l.find((k) => k.id === p.client_id) ?? null)
        return { ...p, signer_name: o.naam, signer_email: o.email }
      })
    })
  }, [])

  // Deep-link vanuit een klantmap: /admin/contracts/new?client=<id> (of ?client_id=).
  // Bewust via window.location i.p.v. useSearchParams — dat laatste vraagt een
  // Suspense-grens in een clientpagina.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const vooraf = sp.get('client') || sp.get('client_id') || ''
      if (/^[0-9a-f-]{36}$/i.test(vooraf)) setForm((p) => (p.client_id ? p : { ...p, client_id: vooraf }))
      if (sp.get('enkel_ons') === '1') setEnkelOns(true)
      if (/^[0-9a-f-]{36}$/i.test(sp.get('opdracht') ?? '')) setVanKaart(true)
    } catch { /* geen querystring */ }
  }, [])

  const vraagVoorstel = useLaatsteVraag()
  useEffect(() => {
    const geldt = vraagVoorstel()
    if (zelfGekozen) return
    let opdracht = ''
    try { opdracht = new URLSearchParams(window.location.search).get('opdracht') ?? '' } catch { /* geen querystring */ }
    const q = new URLSearchParams({ ...(form.client_id ? { client: form.client_id } : {}), ...(/^[0-9a-f-]{36}$/i.test(opdracht) ? { opdracht } : {}) })
    if (!q.toString()) return
    fetch(`/api/admin/contracts/verantwoordelijke?${q}`, { cache: 'no-store' })
      .then((r) => r.json()).then((j) => { if (!geldt()) return; if (j.voorstel) setVerantwoordelijke(j.voorstel); if (j.bedrijf) setBedrijf((b) => b ?? j.bedrijf) }).catch(() => null)
  }, [form.client_id, zelfGekozen, vraagVoorstel])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) { setError('Selecteer een PDF-bestand'); return }
    if (!verantwoordelijke) { setError('Kies wie verantwoordelijk is voor dit contract.'); return }
    if (!bedrijf) { setError('Kies voor welk bedrijf dit contract is: NextGenMedia of NextGenSolutions.'); return }
    if (bedrijf === 'nextgensolutions' && !ngsSoort) { setError('Kies of dit contract voor een audit, een implementatie of iets anders is.'); return }
    if (!form.contract_type) { setError('Contracttype is verplicht'); return }
    if (!vanKaart && !form.client_id) { setError('Kies de klant: elk contract krijgt een kaart in de Pipeline.'); return }
    if (!vanKaart && !klantOk) { setError('Vul eerst de bedrijfsnaam, het btw-nummer en het adres van de klant aan (Pipeline).'); return }
    if (!vanKaart && !pipelineKlaar(pipeline, klantOk)) { setError('Kies de kaart in de Pipeline waar dit contract bij hoort.'); return }
    if (pdfTeGroot(file)) { setError(`PDF te groot — max ${MAX_PDF_MB} MB. Comprimeer het bestand en probeer opnieuw.`); return }
    setLoading(true)
    setError(null)

    try {
      // De pdf gaat rechtstreeks naar de opslag (tot 10 MB); het aanmaken haalt hem daar op.
      const pad = opgeladen?.file === file ? opgeladen.pad : await laadContractPdfOp(file)
      const fd = new FormData()
      fd.append('pdf_pad', pad)
      fd.append('client_id', form.client_id)
      fd.append('title', form.title)
      fd.append('contract_type', form.contract_type)
      fd.append('duration_type', form.duration_type)
      fd.append('service_slug', form.service_slug)
      fd.append('signer_name', form.signer_name)
      fd.append('signer_email', form.signer_email)
      fd.append('already_signed', String(form.already_signed))
      fd.append('start_month', form.start_month)
      fd.append('verantwoordelijke', verantwoordelijke)
      fd.append('bedrijf', bedrijf)
      if (bedrijf === 'nextgensolutions' && ngsSoort) fd.append('ngs_soort', ngsSoort)
      // Vanaf een projectkaart (?opdracht=<id>): het contract hangt aan die kaart.
      try { const op = new URLSearchParams(window.location.search).get('opdracht'); if (op && /^[0-9a-f-]{36}$/i.test(op)) fd.append('opdracht_id', op) } catch { /* geen querystring */ }
      if (!vanKaart) for (const [k, v] of Object.entries(pipelineVelden(pipeline))) if (v) fd.set(k, v)
      fd.append('duration_months', form.duration_months)
      if (form.already_signed) fd.append('signed_at', form.signed_at)
      if (enkelOns) fd.append('enkel_ons', 'true')

      const res = await fetch('/api/admin/contracts', { method: 'POST', body: fd })
      const json = await readJson(res)
      // Hard redirect — guarantees the contracts list shows the new contract.
      // Enkel wij tekenen: meteen naar onze handtekening.
      window.location.href = enkelOns ? `/admin/contracts/${json.id as string}/tegentekenen` : `/admin/contracts/${json.id as string}`
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fout')
    } finally {
      setLoading(false)
    }
  }

  /**
   * Een pdf kiezen. Zonder klant gaat ze meteen naar de opslag en leest de app
   * wie de klant is (naam, btw, adres, contact): enkel een voorstel in de klantkiezer.
   */
  const kiesPdf = async (f: File | null) => {
    setFile(f); doc.wis()
    if (!f || form.client_id || pdfTeGroot(f)) return
    try {
      const pad = await laadContractPdfOp(f)
      setOpgeladen({ file: f, pad })
      await doc.lees({ soort: 'contract_upload', pad })
    } catch { /* lezen is een hulp: bij Aanmaken laadt de pdf gewoon op */ }
  }

  const inp = 'input-base'
  const lbl = 'block text-sm font-medium text-gray-700 mb-1'

  return (
    <div className="max-w-xl space-y-6 animate-fade-in">
      <div className="flex items-center gap-3">
        <Link href="/admin/contracts" className="btn-secondary px-2">
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Nieuw contract</h1>
          <p className="text-sm text-gray-500">Upload een PDF-contract en koppel aan klant</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="card-base space-y-4">
        <div>
          <span className={lbl} id="wie-tekent-label">Wie tekent?</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup" aria-labelledby="wie-tekent-label">
            {[
              { aan: false, icoon: Send, titel: 'De klant tekent via de app', uitleg: 'Ons contract, de klant krijgt een tekenlink.' },
              { aan: true, icoon: PenLine, titel: 'Enkel wij tekenen', uitleg: 'Contract van de klant of een andere partij. Geen tekenlink.' },
            ].map((o) => {
              const Icoon = o.icoon
              const actief = enkelOns === o.aan
              return (
                <button key={String(o.aan)} type="button" role="radio" aria-checked={actief} onClick={() => setEnkelOns(o.aan)}
                  className={`text-left rounded-xl border px-3 py-2.5 transition-colors ${actief ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 hover:border-gray-400'}`}>
                  <span className="flex items-center gap-2 text-sm font-medium"><Icoon className="h-4 w-4 shrink-0" />{o.titel}</span>
                  <span className={`block text-xs mt-0.5 ${actief ? 'text-gray-300' : 'text-gray-500'}`}>{o.uitleg}</span>
                </button>
              )
            })}
          </div>
        </div>
        <div>
          <label className={lbl}>PDF-contract *</label>
          <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-gray-200 rounded-xl cursor-pointer hover:border-gray-900 transition-colors">
            <Upload className="h-6 w-6 text-gray-400" />
            <span className="text-sm text-gray-500">
              {file ? file.name : 'Klik om PDF te selecteren'}
            </span>
            <input
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={(e) => void kiesPdf(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>

        <div>
          <label className={lbl} htmlFor="contract-klant">Klant {vanKaart ? '(optioneel)' : '*'}</label>
          <KlantKiezer id="contract-klant" klanten={clients} waarde={form.client_id} leegLabel="Geen klant (los/intern contract)" bron="contract"
            voorstel={doc.voorstel} voorstelBron="het contract" voorstelBezig={doc.bezig}
            onVoorstelLezen={file && !pdfTeGroot(file) ? () => void (opgeladen?.file === file ? doc.lees({ soort: 'contract_upload', pad: opgeladen.pad }) : kiesPdf(file)) : undefined}
            onNieuw={(k) => setClients((l) => [...(l ?? []), k])}
            onKies={(k) => setForm((p) => {
              const o = vulOndertekenaar({ naam: p.signer_name, email: p.signer_email }, clients?.find((c) => c.id === p.client_id), k)
              return { ...p, client_id: k?.id ?? '', signer_name: o.naam, signer_email: o.email }
            })} />
          {vanKaart && <p className="text-xs text-gray-400 mt-1">Zonder klant verschijnt het contract niet in een klantportaal — enkel intern + via de publieke tekenlink.</p>}
        </div>
        {!vanKaart && <PipelineKeuze clientId={form.client_id || null} voor="contract" waarde={pipeline} onWaarde={setPipeline} onKlantOk={setKlantOk} />}
        <div>
          <span className={lbl} id="nieuw-bedrijf-label">Bedrijf *</span>
          <BedrijfKiezer id="nieuw-bedrijf" waarde={bedrijf} onChange={(v) => { setBedrijf(v); setBedrijfZelf(true) }} />
        </div>
        {bedrijf === 'nextgensolutions' && (
          <div>
            <span className={lbl} id="nieuw-soort-label">Waarvoor is dit contract? *</span>
            <NgsSoortKiezer id="nieuw-soort" waarde={ngsSoort} onChange={setNgsSoort} />
          </div>
        )}
        <div>
          <span className={lbl} id="nieuw-verantwoordelijke-label">Verantwoordelijke *</span>
          <VerantwoordelijkeKiezer id="nieuw-verantwoordelijke" waarde={verantwoordelijke} onChange={(v) => { setVerantwoordelijke(v); setZelfGekozen(true) }} />
          <p className="text-xs text-gray-400 mt-1">{enkelOns ? 'Volgt het contract op en tekent het namens ons.' : 'Volgt het contract op en tekent namens ons tegen zodra de klant getekend heeft.'}</p>
        </div>
        <div>
          <label className={lbl}>Contracttitel *</label>
          <input required className={inp} value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="Social Media Contract 2025" />
        </div>
        <div>
          <label className={lbl} htmlFor="contract-type">Contracttype *</label>
          <ContracttypeKiezer
            id="contract-type"
            verplicht
            waarde={form.contract_type}
            onWijzig={(v) => setForm((p) => ({ ...p, contract_type: v }))}
          />
          <p className="text-xs text-gray-400 mt-1">Kies een bestaand type of tik een nieuw type in.</p>
        </div>
        <div>
          <label className={lbl}>Dienst (voor portaaltoegang)</label>
          <select className={inp} value={form.service_slug} onChange={(e) => {
            const v = e.target.value
            setForm((p) => ({ ...p, service_slug: v }))
            // De dienst zegt het bedrijf, tenzij je het zelf al koos.
            const dienst = STANDAARD_DIENSTEN.find((x) => x.slug === SERVICE_SLUG_NAAR_DIENST[v])
            if (dienst && !bedrijfZelf) setBedrijf(dienst.bedrijf)
          }}>
            <option value="">— Geen koppeling —</option>
            <option value="social-media">Social Media Management</option>
            <option value="webdesign">Website</option>
            <option value="foto-video">Foto &amp; Videografie</option>
            <option value="grafisch-ontwerp">Grafisch Ontwerp</option>
            <option value="marketing-consultancy">Marketing Consultancy</option>
            <option value="ads">Google Advertising</option>
          </select>
          <p className="text-xs text-gray-400 mt-1">Als dit contract getekend wordt, kan de admin portaaltoegang verlenen voor deze dienst.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={lbl}>{enkelOns ? 'Naam andere partij' : 'Naam ondertekenaar'}</label>
            <input className={inp} value={form.signer_name} onChange={(e) => setForm((p) => ({ ...p, signer_name: e.target.value }))} placeholder="Jan Janssen" />
          </div>
          <div>
            <label className={lbl}>{enkelOns ? 'E-mail andere partij' : 'E-mail ondertekenaar'}</label>
            <input type="email" className={inp} value={form.signer_email} onChange={(e) => setForm((p) => ({ ...p, signer_email: e.target.value }))} placeholder="jan@bedrijf.be" />
          </div>
        </div>

        {/* Contractduur */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={lbl}>Contractduur</label>
            <select className={inp} value={form.duration_type} onChange={(e) => setForm((p) => ({ ...p, duration_type: e.target.value }))}>
              {DURATION_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </div>
          {/* Startmaand enkel relevant als er een looptijd is (niet bij eenmalig) */}
          {form.duration_type !== 'eenmalig' && (
            <div>
              <label className={lbl}>Startmaand</label>
              <input type="month" className={inp} value={form.start_month} onChange={(e) => setForm((p) => ({ ...p, start_month: e.target.value }))} />
            </div>
          )}
          {/* Aangepast: optioneel aantal maanden */}
          {form.duration_type === 'aangepast' && (
            <div>
              <label className={lbl}>Aantal maanden (optioneel)</label>
              <input type="number" min="0" className={inp} value={form.duration_months} onChange={(e) => setForm((p) => ({ ...p, duration_months: e.target.value }))} placeholder="bv. 18" />
            </div>
          )}
        </div>

        {/* Reeds getekend toggle */}
        <div className="rounded-xl border border-gray-200 p-4 space-y-3">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.already_signed}
              onChange={(e) => setForm((p) => ({ ...p, already_signed: e.target.checked }))}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-gray-900"
            />
            <div>
              <div className="text-sm font-medium text-gray-900">{enkelOns ? 'De andere partij tekende al' : 'Dit contract is al getekend'}</div>
              <div className="text-xs text-gray-500 mt-0.5">
                {enkelOns
                  ? 'Hun handtekening staat al op de pdf. Tekenen ze nog buiten de app? Laat dit uit en zet het contract later op getekend.'
                  : 'Voor bestaande klanten die offline/eerder al tekenden. De PDF verschijnt meteen als getekend in hun portaal.'}
              </div>
            </div>
          </label>
          {form.already_signed && (
            <div>
              <label className={lbl}>Getekend op</label>
              <input type="date" className={inp} value={form.signed_at} onChange={(e) => setForm((p) => ({ ...p, signed_at: e.target.value }))} />
            </div>
          )}
        </div>
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">
            {error}
          </div>
        )}

        <div className="flex gap-2">
          <button type="submit" disabled={loading} className="btn-primary">
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {enkelOns ? 'Opladen en ondertekenen' : 'Contract aanmaken'}
          </button>
          <Link href="/admin/contracts" className="btn-secondary">Annuleren</Link>
        </div>
      </form>
    </div>
  )
}
