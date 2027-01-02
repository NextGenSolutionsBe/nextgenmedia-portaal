'use client'

import { useRef, useState } from 'react'
import { Save, Loader2, Sparkles, Plus, Trash2, Blocks } from 'lucide-react'
import { toast } from 'sonner'
import { FieldOverlayEditor, type OnsZone } from './field-overlay-editor'
import { CONTRACT_BLOCKS } from '@/lib/contract-blocks'
import { ONS_SNELLE_VELDEN } from '@/lib/contracten/ons-velden'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

interface Zone {
  sig_page: number
  sig_x_pct: number
  sig_y_pct: number
  sig_width: number
  sig_height: number
}

type Field = { label: string; type: string; page_number: number; x: number; y: number; width: number; height: number; required: boolean; placeholder?: string; confidence?: number; wie?: 'ons' }
const FIELD_TYPES = ['text', 'email', 'phone', 'date', 'number', 'checkbox', 'signature']

export function SignatureZoneEditor({
  contractId,
  pdfUrl,
  initialZone,
  initialFields = [],
  apiBase,
  initialOns,
  onsBewaard = false,
}: {
  /** Zone voor de handtekening van NextGenMedia; altijd mee te bewaren naast die van de klant. */
  initialOns?: OnsZone
  /** Is onze zone al bewaard, of is het de standaardplaats naast die van de klant? */
  onsBewaard?: boolean
  contractId: string
  pdfUrl: string | null
  initialZone: Zone
  initialFields?: Field[]
  /** Basis-API-pad; default contracten. Templates geven hier hun eigen pad mee. */
  apiBase?: string
}) {
  const base = apiBase ?? `/api/admin/contracts/${contractId}`
  const [zone, setZone] = useState<Zone>(initialZone)
  const [ons, setOns] = useState<OnsZone | undefined>(initialOns)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Field[]>(initialFields)
  /** Zoals het bewaard staat, voor zover dit scherm weet: enkel wat je veranderde gaat mee. */
  const bewaard = useRef<{ zone: Zone; ons?: OnsZone; fields: Field[] }>({ zone: initialZone, ons: onsBewaard ? initialOns : undefined, fields: initialFields })
  /** Onze plaats zoals dit scherm ze bij het openen toonde: zolang niemand ze versleept, is het dezelfde. */
  const beginOns = useRef(initialOns)
  const [analyzing, setAnalyzing] = useState(false)
  const [savingFields, setSavingFields] = useState(false)
  // Gedeeld met de PDF-editor: huidige zichtbare pagina + geselecteerd veld.
  // Nieuwe velden landen op de zichtbare pagina en worden meteen geselecteerd.
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<number | null>(null)

  const analyze = async () => {
    setAnalyzing(true)
    try {
      const res = await fetch(`${base}/analyze`, { method: 'POST' })
      const j = await res.json(); if (!res.ok) throw new Error(j.error)
      // De analyse bewaart zelf wat ze vond.
      setFields(j.fields ?? []); bewaard.current.fields = j.fields ?? []
      if (j.signature) {
        const klant = { sig_page: j.signature.page, sig_x_pct: j.signature.x, sig_y_pct: j.signature.y, sig_width: j.signature.width, sig_height: j.signature.height }
        setZone((z) => ({ ...z, ...klant })); bewaard.current.zone = { ...bewaard.current.zone, ...klant }
      }
      // Onze zone (tegentekenen) in het kader naast dat van de klant, als er nog geen gekozen was.
      if (j.ons) {
        const wij = { page: j.ons.page, x: j.ons.x, y: j.ons.y, w: j.ons.width, h: j.ons.height }
        setOns((o) => (o ? wij : o)); bewaard.current.ons = wij
      }
      toast.success(`${(j.fields ?? []).length} veld(en) gedetecteerd. Controleer en pas aan.`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Analyse mislukt') } finally { setAnalyzing(false) }
  }
  const setF = (i: number, patch: Partial<Field>) => setFields((fs) => fs.map((f, idx) => idx === i ? { ...f, ...patch } : f))
  // Volgende vrije y op de gegeven pagina, zodat nieuwe velden niet overlappen.
  const nextY = (fs: Field[], p: number) => {
    const onPage = fs.filter((f) => (f.page_number || 1) === p)
    return Math.min(90, (onPage.length ? Math.max(...onPage.map((f) => f.y)) : 14) + 6)
  }
  // Nieuw veld verschijnt meteen op de ZICHTBARE pagina + wordt geselecteerd,
  // zodat je het direct op de PDF kunt verslepen (DocuSign-stijl).
  const addField = () => {
    setSelected(fields.length)
    setFields((fs) => [...fs, { label: 'Nieuw veld', type: 'text', page_number: page, x: 10, y: nextY(fs, page), width: 180, height: 22, required: false }])
  }
  // Een veld dat wij invullen (datum, naam, btw-nummer …): bij het tegentekenen, nooit door de klant.
  const addOnsField = (label: string, type: string) => {
    setSelected(fields.length)
    setFields((fs) => {
      let l = label, n = 2
      while (fs.some((f) => f.label === l)) l = `${label} ${n++}`
      return [...fs, { label: l, type, page_number: page, x: ons && ons.page === page ? ons.x : 55, y: nextY(fs, page), width: 160, height: 16, required: false, wie: 'ons' }]
    })
  }
  const delField = (i: number) => {
    setFields((fs) => fs.filter((_, idx) => idx !== i))
    setSelected((s) => (s === i ? null : s !== null && s > i ? s - 1 : s))
  }
  const addBlock = (blockId: string) => {
    const block = CONTRACT_BLOCKS.find((b) => b.id === blockId)
    if (!block) return
    setSelected(fields.length)
    setFields((fs) => {
      const out = [...fs]
      let y = nextY(fs, page)
      for (const bf of block.fields) {
        out.push({ label: bf.label, type: bf.type, page_number: page, x: 10, y, width: 180, height: 22, required: !!bf.required, placeholder: bf.placeholder })
        y = Math.min(92, y + 6)
      }
      return out
    })
    toast.success(`Blok "${block.name}" toegevoegd (${block.fields.length} velden) op pagina ${page}.`)
  }
  const saveAll = async () => {
    // Pas groen als de velden en de plaatsen allebei bewaard zijn.
    const gelukt = (await Promise.all([saveFields(), handleSave()])).every(Boolean)
    setSaved(gelukt)
    if (gelukt) setTimeout(() => setSaved(false), 2000)
  }
  const saveFields = async () => {
    setSavingFields(true)
    try {
      if (JSON.stringify(fields) !== JSON.stringify(bewaard.current.fields)) {
        const res = await fetch(`${base}/field-values`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ detected_fields: fields, gezien: bewaard.current.fields }) })
        const j = await res.json(); if (!res.ok) throw new Error(j.error)
        bewaard.current.fields = fields
      }
      toast.success('Velden opgeslagen.')
      return true
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); return false } finally { setSavingFields(false) }
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      const anders = enkelGewijzigd({ zone, ons }, { zone: bewaard.current.zone, ons: bewaard.current.ons })
      // De standaardplaats die niemand versleepte, vult enkel een lege plaats: wat er intussen bewaard staat, blijft.
      const standaard = !bewaard.current.ons && ons === beginOns.current
      if (anders.zone || anders.ons) {
        const res = await fetch(`${base}/signature-zone`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...anders.zone, ...(anders.ons ? { ons: { ...anders.ons, ...(standaard ? { standaard } : {}) } } : {}) }),
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json.error)
        bewaard.current.zone = zone; bewaard.current.ons = ons
      }
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fout bij opslaan')
      return false
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar: AI-analyse + standaardblokken + opslaan */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-sm text-gray-500 max-w-md">Sleep velden en beide handtekeningen (klant en NextGenMedia) rechtstreeks op de PDF. AI helpt detecteren, jij beslist.</p>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={analyze} disabled={analyzing} className="btn-secondary text-sm">{analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Analyseer met AI</button>
          <button onClick={saveAll} disabled={saving || savingFields} className={`btn-primary text-sm ${saved ? '!bg-green-500' : ''}`}>
            {(saving || savingFields) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saved ? 'Opgeslagen!' : 'Alles opslaan'}
          </button>
        </div>
      </div>

      {/* Standaardblokken */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-gray-500 flex items-center gap-1"><Blocks className="h-3.5 w-3.5" />Standaardblok:</span>
        {CONTRACT_BLOCKS.map((b) => (
          <button key={b.id} onClick={() => addBlock(b.id)} className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-50">
            + {b.name}
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Drag & drop PDF-editor */}
        <FieldOverlayEditor pdfUrl={pdfUrl} fields={fields} setFields={setFields} zone={zone} setZone={setZone} page={page} setPage={setPage} selected={selected} setSelected={setSelected}
          ons={ons} setOns={(u) => setOns((z) => (z ? u(z) : z))} />

        {/* Veldenlijst (labels, types, verplicht) — posities komen van het slepen */}
        <div className="card-base h-fit">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <h2 className="font-semibold text-gray-900">Velden ({fields.length})</h2>
            <button onClick={addField} className="btn-secondary text-xs"><Plus className="h-3.5 w-3.5" />Veld toevoegen</button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap mb-3">
            <span className="text-[11px] text-gray-500">Vullen wij in:</span>
            {ONS_SNELLE_VELDEN.map((v) => (
              <button key={v.label} onClick={() => addOnsField(v.label, v.type)} className="text-[11px] px-2 py-0.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100">+ {v.label}</button>
            ))}
          </div>
          {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-2">{error}</div>}
          {fields.length === 0 ? (
            <p className="text-sm text-gray-400">Nog geen velden. Klik op <b>Analyseer met AI</b>, voeg een <b>standaardblok</b> toe of voeg handmatig een veld toe.</p>
          ) : (
            <div className="space-y-2">
              {fields.map((f, i) => {
                const lowConf = typeof f.confidence === 'number' && f.confidence < 0.6
                return (
                <div
                  key={i}
                  onClick={() => { setSelected(i); setPage(f.page_number || 1) }}
                  className={`space-y-1 rounded-lg p-1.5 -m-1.5 cursor-pointer transition-colors ${selected === i ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-gray-50'}`}
                >
                  <div className="grid grid-cols-12 gap-2 items-center">
                    <input className="col-span-12 sm:col-span-5 px-2 py-1.5 text-xs border border-gray-200 rounded-lg" value={f.label} onChange={(e) => setF(i, { label: e.target.value })} placeholder="Label" />
                    <select className="col-span-5 sm:col-span-3 px-2 py-1.5 text-xs border border-gray-200 rounded-lg" value={f.type} onChange={(e) => setF(i, { type: e.target.value })}>{FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                    <input type="number" min="1" title="Pagina" className="col-span-3 sm:col-span-1 px-2 py-1.5 text-xs border border-gray-200 rounded-lg" value={f.page_number} onChange={(e) => setF(i, { page_number: Math.max(1, Number(e.target.value)) })} />
                    <label className="col-span-3 sm:col-span-2 text-[11px] text-gray-600 flex items-center gap-1"><input type="checkbox" checked={f.required} onChange={(e) => setF(i, { required: e.target.checked })} />verpl.</label>
                    <button onClick={(e) => { e.stopPropagation(); delField(i) }} className="col-span-1 h-7 w-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-red-400 justify-self-end" title="Verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  {f.type !== 'signature' && (
                    <div className="flex items-center gap-1 pl-1 text-[11px]" onClick={(e) => e.stopPropagation()}>
                      <span className="text-gray-500 mr-0.5">Vult in:</span>
                      <button type="button" onClick={() => setF(i, { wie: undefined })} className={`px-2 py-0.5 rounded-md border ${f.wie !== 'ons' ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}>Klant</button>
                      <button type="button" onClick={() => setF(i, { wie: 'ons' })} className={`px-2 py-0.5 rounded-md border ${f.wie === 'ons' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-gray-200 text-gray-500 hover:bg-gray-50'}`}>Wij, bij het tegentekenen</button>
                    </div>
                  )}
                  {lowConf && <div className="text-[10px] text-amber-600 pl-1">⚠ Lage zekerheid — controle aanbevolen</div>}
                </div>
                )
              })}
            </div>
          )}
          <p className="text-[11px] text-gray-400 mt-3">Posities en grootte stel je in door op de PDF te slepen. De klant vult de blauwe velden in bij ondertekening; de gele vullen wij in bij het tegentekenen (de klant ziet ze niet).</p>
        </div>
      </div>
    </div>
  )
}
