'use client'

import { GEEN_PCT, isGeenBedrag, leesGetal } from '@/lib/getal'
import { useState } from 'react'
import { KlantProjectKiezer } from '@/components/admin/klant-project-kiezer'
import { useRouter } from 'next/navigation'
import { Plus, X, Loader2, Repeat2, ArrowDownRight, Clapperboard } from 'lucide-react'
import type { Cost } from './cost-table'
import { VideoEditingDialog } from './video-editing-dialog'
import { dagBrussel } from '@/lib/personeel/tijd'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

type CostType = 'one_time' | 'recurring'
type Freq = 'monthly' | 'quarterly' | 'annual'

const FREQ_OPTIONS: { value: Freq; label: string }[] = [
  { value: 'monthly', label: 'Maandelijks' },
  { value: 'quarterly', label: 'Per kwartaal' },
  { value: 'annual', label: 'Jaarlijks' },
]

const CATEGORIES = [
  'Software & Tools', 'Freelancers / Onderaanneming', 'Lonen', 'Marketing & Advertenties',
  'Kantoor & Huur', 'Materiaal & Apparatuur', 'Verzekeringen', 'Boekhouding & Juridisch',
  'Verplaatsing', 'Opleiding', 'Bankkosten', 'Overig',
]

/**
 * Eén formulier voor toevoegen en wijzigen.
 *
 * Bewust niet twee schermen: een kost heeft genoeg velden dat twee versies
 * gegarandeerd uit elkaar gaan lopen, en dan valideert de ene wel wat de andere
 * doorlaat.
 */
/** Een nieuwe kost met velden al ingevuld (bv. een voorstel uit de financiële planning). */
export type KostVoorstel = {
  name: string; category?: string | null; type?: CostType; amount_excl?: number | null; vat_pct?: number
  billing_frequency?: Freq; start_date?: string; cost_date?: string; notes?: string
}

export function CostDialog({ cost, onClose, voorstel, zonderVideo }: { cost?: Cost | null; onClose: () => void; voorstel?: KostVoorstel | null; zonderVideo?: boolean }) {
  const router = useRouter()
  const isEdit = !!cost
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [type, setType] = useState<CostType>(cost?.type ?? voorstel?.type ?? 'one_time')
  // Video editing door een student: eigen venster met berekening uit Personeel.
  const [video, setVideo] = useState(cost?.bron === 'video_editing')

  const today = dagBrussel(new Date())
  const dag = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
  const [form, setForm] = useState({
    name: cost?.name ?? voorstel?.name ?? '',
    category: cost?.category ?? voorstel?.category ?? '',
    amount_excl: cost ? String(cost.amount_excl) : voorstel?.amount_excl ? String(voorstel.amount_excl).replace('.', ',') : '',
    vat_pct: cost ? String(cost.vat_pct) : voorstel?.vat_pct !== undefined ? String(voorstel.vat_pct) : '21',
    cost_date: dag(cost?.cost_date) || voorstel?.cost_date || today,
    start_date: dag(cost?.start_date) || voorstel?.start_date || today,
    end_date: dag(cost?.end_date),
    billing_frequency: (cost?.billing_frequency as Freq) || voorstel?.billing_frequency || 'monthly',
    notes: cost?.notes ?? voorstel?.notes ?? '',
  })
  // Klant en project (fase 7): optioneel, zodat de kost meetelt in de marge.
  const [koppeling, setKoppeling] = useState<{ client_id: string | null; opdracht_id: string | null }>({ client_id: (cost as { client_id?: string | null } | null | undefined)?.client_id ?? null, opdracht_id: (cost as { opdracht_id?: string | null } | null | undefined)?.opdracht_id ?? null })

  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15 focus:border-gray-900'
  const lbl = 'block text-xs font-medium text-gray-600 mb-1'

  const excl = leesGetal(form.amount_excl) ?? 0
  const vat = leesGetal(form.vat_pct) ?? 0
  const incl = excl * (1 + vat / 100)
  const fmt = (n: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' }).format(n)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) { setError('Geef een naam op'); return }
    if (!form.amount_excl || excl <= 0) { setError('Geef een bedrag op'); return }
    if (isGeenBedrag(form.vat_pct)) { setError(GEEN_PCT); return }
    setLoading(true); setError(null)
    try {
      const velden = {
        name: form.name, category: form.category || null, type,
        amount_excl: excl, vat_pct: vat,
        ...(type === 'one_time' ? { cost_date: form.cost_date } : { start_date: form.start_date, end_date: form.end_date || null, billing_frequency: form.billing_frequency }),
        notes: form.notes,
        koppeling,
      }
      // Bij wijzigen enkel wat anders is dan wat er stond: zette een collega het abonnement intussen stop, dan blijft het gestopt. Klant en project horen samen.
      const { koppeling: samen, ...rest } = cost ? enkelGewijzigd(velden, {
        ...cost, name: cost.name ?? '', category: cost.category || null, amount_excl: leesGetal(String(cost.amount_excl)) ?? 0, vat_pct: leesGetal(String(cost.vat_pct)) ?? 0,
        cost_date: dag(cost.cost_date) || null, start_date: dag(cost.start_date) || null, end_date: dag(cost.end_date) || null, notes: cost.notes ?? '',
        koppeling: { client_id: cost.client_id ?? null, opdracht_id: cost.opdracht_id ?? null },
      }) : velden
      if (!cost || samen || Object.keys(rest).length > 0) {
        const res = await fetch('/api/admin/costs', {
          method: isEdit ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...(isEdit ? { id: cost!.id } : {}), ...rest, ...samen }),
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json.error)
      }
      onClose(); router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fout')
    } finally { setLoading(false) }
  }

  if (video) return <VideoEditingDialog bestaand={cost ? { id: cost.id, cost_date: cost.cost_date, client_id: cost.client_id ?? null, personeel_id: cost.personeel_id ?? null, berekening: (cost.berekening ?? null) as never } : null} onClose={onClose} />

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-100 sticky top-0 bg-white rounded-t-2xl">
          <h3 className="font-semibold text-gray-900">{isEdit ? (type === 'recurring' ? 'Abonnement wijzigen' : 'Kost wijzigen') : (type === 'recurring' ? 'Abonnement toevoegen' : 'Kost toevoegen')}</h3>
          <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-xl">
            {(['one_time', 'recurring'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setType(t)}
                className={`flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium transition-colors ${type === t ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
                {t === 'recurring' ? <Repeat2 className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
                {t === 'recurring' ? 'Abonnement' : 'Eenmalig'}
              </button>
            ))}
          </div>
          {!isEdit && !zonderVideo && (
            <button type="button" onClick={() => setVideo(true)} className="w-full flex items-center justify-center gap-2 py-2 rounded-lg border border-dashed border-gray-300 text-sm font-medium text-gray-700 hover:border-gray-500 -mt-2">
              <Clapperboard className="h-4 w-4" />Video editing student — uren × tarief uit Personeel
            </button>
          )}

          {/* Zeggen wat er gebeurt na het opslaan. "Recurring" alleen laat je
              raden of het één keer of elke maand telt. */}
          <p className="text-xs text-gray-500 -mt-1">
            {type === 'recurring'
              ? 'Telt automatisch elke maand mee als kost, zolang het loopt. Je zet het later stop in de lijst hieronder; de maanden die al geteld hebben blijven staan.'
              : 'Telt één keer mee, in de maand van de datum die je kiest.'}
          </p>

          <div>
            <label className={lbl}>Naam *</label>
            <input required className={inp} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} placeholder={type === 'recurring' ? 'bv. Adobe Creative Cloud, Google Workspace…' : 'bv. nieuwe laptop, freelance editor…'} />
          </div>

          <div>
            <label className={lbl}>Categorie</label>
            <input className={inp} list="cost-categories" value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value }))} placeholder="Kies of typ een categorie" />
            <datalist id="cost-categories">{CATEGORIES.map(c => <option key={c} value={c} />)}</datalist>
          </div>

          {type === 'one_time' ? (
            <div>
              <label className={lbl}>Datum *</label>
              <input required type="date" className={`${inp} min-w-0 appearance-none`} value={form.cost_date} onChange={e => setForm(p => ({ ...p, cost_date: e.target.value }))} />
            </div>
          ) : (
            <>
              <div>
                <label className={lbl}>Frequentie</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {FREQ_OPTIONS.map(f => (
                    <button key={f.value} type="button" onClick={() => setForm(p => ({ ...p, billing_frequency: f.value }))}
                      className={`py-2 rounded-lg border text-xs font-medium transition-colors ${form.billing_frequency === f.value ? 'border-gray-900 bg-gray-100 text-black' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}>
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Startdatum *</label>
                  <input required type="date" className={`${inp} min-w-0 appearance-none`} value={form.start_date} onChange={e => setForm(p => ({ ...p, start_date: e.target.value }))} />
                </div>
                <div>
                  <label className={lbl}>Einddatum (optioneel)</label>
                  <input type="date" className={`${inp} min-w-0 appearance-none`} value={form.end_date} onChange={e => setForm(p => ({ ...p, end_date: e.target.value }))} />
                  <p className="text-[11px] text-gray-400 mt-1">Leeg = loopt door tot je het stopzet.</p>
                </div>
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Bedrag excl. btw (€) *</label>
              <input required type="text" inputMode="decimal" className={inp} value={form.amount_excl} onChange={e => setForm(p => ({ ...p, amount_excl: e.target.value }))} placeholder="100" />
            </div>
            <div>
              <label className={lbl}>BTW %</label>
              <input type="text" inputMode="decimal" className={inp} value={form.vat_pct} onChange={e => setForm(p => ({ ...p, vat_pct: e.target.value }))} />
            </div>
          </div>

          {excl > 0 && (
            <div className="text-xs text-gray-500 bg-gray-50 border border-gray-100 rounded-lg px-3 py-2">
              Incl. btw: <span className="font-semibold text-gray-700">{fmt(incl)}</span>
              {type === 'recurring' && <span className="text-gray-400"> · per {FREQ_OPTIONS.find(f => f.value === form.billing_frequency)?.label.toLowerCase()}</span>}
            </div>
          )}

          <div>
            <label className={lbl}>Notitie</label>
            <input className={inp} value={form.notes} onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} placeholder="Optioneel" />
          </div>

          <KlantProjectKiezer clientId={koppeling.client_id} opdrachtId={koppeling.opdracht_id} onChange={setKoppeling} id="kost-klant" />

          {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}

          <div className="flex gap-2 pt-1">
            <button type="submit" disabled={loading} className="btn-primary flex-1">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? 'Opslaan' : 'Toevoegen'}
            </button>
            <button type="button" onClick={onClose} className="btn-secondary">Annuleer</button>
          </div>
        </form>
      </div>
    </div>
  )
}

/** De knop op het kostenscherm; opent hetzelfde venster in 'nieuw'-stand. */
export function CostForm({ zonderVideo }: { zonderVideo?: boolean } = {}) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="btn-secondary">
        <Plus className="h-4 w-4" />
        Kost toevoegen
      </button>
    )
  }
  return <CostDialog onClose={() => setOpen(false)} zonderVideo={zonderVideo} />
}
