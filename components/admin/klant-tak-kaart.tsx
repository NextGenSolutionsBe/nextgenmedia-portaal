'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Gift, Loader2, OctagonX, Undo2 } from 'lucide-react'
import { TAKKEN, type Tak } from '@/lib/klanten/v3'
import { LaadFout } from '@/components/ui/laad-fout'

type Gunst = { id: string; wat: string; normaal_bedrag: number | null; op: string; door: string | null }
type Stop = { id: string; bedrijf: Tak; soort: 'gestopt' | 'geweigerd'; reden: string; door: string | null; op: string; teruggezet_op: string | null }
type Data = { gunsten: Gunst[]; stops: Stop[]; rechten: Record<Tak, { wie: string; mag: boolean }>; gunsten_per_kwartaal: number }

const datum = (d: string) => new Date(d).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })
const eur = (n: number) => `€ ${n.toLocaleString('nl-BE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

/**
 * Gunsten en klant stoppen (werking versie 3, fase 8), op de klantfiche.
 * Een gunst: wat we gratis doen en wat het normaal kost. Stoppen of weigeren
 * kan enkel de verantwoordelijke van die tak, met een reden.
 */
export function KlantTakKaart({ clientId }: { clientId: string }) {
  const [d, setD] = useState<Data | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [gunstOpen, setGunstOpen] = useState(false)
  const [wat, setWat] = useState(''); const [bedrag, setBedrag] = useState('')
  const [stopVoor, setStopVoor] = useState<Tak | null>(null)
  const [soort, setSoort] = useState<'gestopt' | 'geweigerd'>('gestopt'); const [reden, setReden] = useState('')
  const [bezig, setBezig] = useState(false)
  const laad = useCallback(() => { fetch(`/api/admin/clients/tak?client_id=${clientId}`).then((r) => { setMislukt(r.status >= 500); return r.json() }).then((j) => { if (!j.error) setD(j) }).catch(() => setMislukt(true)) }, [clientId])
  useEffect(() => { laad() }, [laad])

  const post = async (body: Record<string, unknown>): Promise<{ ok: boolean; waarschuwing?: string }> => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/clients/tak', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, ...body }) })
      const j = await r.json()
      if (r.status === 409 && j.waarschuwing) return { ok: false, waarschuwing: j.error }
      if (!r.ok) throw new Error(j.error)
      laad(); return { ok: true }
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return { ok: false } } finally { setBezig(false) }
  }
  const geef = async (bevestigd = false) => {
    const r = await post({ actie: 'gunst', wat, normaal_bedrag: bedrag || null, bevestigd })
    if (r.waarschuwing) { if ((await zekerWeten(r.waarschuwing))) await geef(true); return }
    if (r.ok) { toast.success('Gunst genoteerd.'); setGunstOpen(false); setWat(''); setBedrag('') }
  }
  const stop = async () => {
    if (!stopVoor) return
    const r = await post({ actie: 'stop', tak: stopVoor, soort, reden })
    if (r.ok) { toast.success(soort === 'gestopt' ? 'Klant staat op gestopt.' : 'Klant staat op geweigerd.'); setStopVoor(null); setReden('') }
  }

  if (!d) return mislukt ? <div className="card-base"><LaadFout klein opnieuw={laad} tekst="Gunsten en klant stoppen konden even niet geladen worden." /></div> : null
  const open = (t: Tak) => d.stops.find((s) => s.bedrijf === t && !s.teruggezet_op)
  return (
    <div className="card-base space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <Gift className="h-4 w-4 text-gray-500" />
          <h2 className="font-semibold text-sm flex-1">Gunsten</h2>
          <button type="button" className="btn-secondary !py-1 !text-xs" onClick={() => setGunstOpen((x) => !x)}>Gunst geven</button>
        </div>
        {gunstOpen && (
          <div className="mt-3 space-y-2 rounded-lg border border-gray-200 p-3">
            <p className="text-xs text-gray-500">Iets buiten het pakket krijgt altijd eerst een korte offerte. Een gunst is wat we bewust gratis doen.</p>
            <input className="input-base text-sm" placeholder="Wat doe je gratis?" value={wat} maxLength={300} onChange={(e) => setWat(e.target.value)} />
            <input className="input-base text-sm" inputMode="decimal" placeholder="Wat kost het normaal? (excl. btw)" value={bedrag} onChange={(e) => setBedrag(e.target.value)} />
            <div className="flex gap-2 justify-end">
              <button type="button" className="btn-secondary text-sm" onClick={() => setGunstOpen(false)}>Annuleren</button>
              <button type="button" className="btn-primary text-sm" disabled={bezig || wat.trim().length < 3} onClick={() => geef()}>{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
            </div>
          </div>
        )}
        {d.gunsten.length > 0 ? (
          <ul className="mt-2 divide-y divide-gray-100">
            {d.gunsten.slice(0, 6).map((g) => (
              <li key={g.id} className="py-1.5 text-sm flex gap-2">
                <span className="flex-1 min-w-0 truncate">{g.wat}</span>
                <span className="text-xs text-gray-500 shrink-0">{g.normaal_bedrag !== null ? `${eur(g.normaal_bedrag)} · ` : ''}{datum(g.op)}{g.door ? ` · ${g.door}` : ''}</span>
              </li>
            ))}
          </ul>
        ) : !gunstOpen && <p className="mt-1 text-xs text-gray-400">Nog geen gunsten.</p>}
      </div>

      <div className="border-t border-gray-100 pt-3">
        <div className="flex items-center gap-2 mb-2"><OctagonX className="h-4 w-4 text-gray-500" /><h2 className="font-semibold text-sm">Klant stoppen</h2></div>
        <div className="space-y-2">
          {TAKKEN.map((t) => {
            const s = open(t.key), r = d.rechten[t.key]
            return (
              <div key={t.key} className="flex items-start gap-2 text-sm flex-wrap">
                <span className="w-20 shrink-0 text-gray-600">{t.naam}</span>
                {s ? (
                  <span className="flex-1 min-w-0">
                    <span className="status-badge bg-gray-900 text-white text-xs">{s.soort === 'gestopt' ? 'Gestopt' : 'Geweigerd'}</span>
                    <span className="ml-2 text-xs text-gray-600">{s.reden} · {datum(s.op)}{s.door ? ` · ${s.door}` : ''}</span>
                  </span>
                ) : <span className="flex-1 text-xs text-gray-400">Loopt</span>}
                {r.mag && (s
                  ? <button type="button" className="btn-secondary !py-1 !text-xs" disabled={bezig} onClick={() => post({ actie: 'terugzetten', stop_id: s.id }).then((x) => x.ok && toast.success('Teruggezet.'))}><Undo2 className="h-3 w-3" />Terugzetten</button>
                  : <button type="button" className="btn-secondary !py-1 !text-xs" onClick={() => { setStopVoor(t.key); setSoort('gestopt') }}>Stoppen of weigeren</button>)}
                {!r.mag && !s && r.wie && <span className="text-[11px] text-gray-400">Enkel {r.wie}</span>}
              </div>
            )
          })}
        </div>
        {stopVoor && (
          <div className="mt-3 space-y-2 rounded-lg border border-gray-200 p-3">
            <div className="flex gap-1.5">
              {(['gestopt', 'geweigerd'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={soort === k} onClick={() => setSoort(k)} className={`rounded-full px-3 py-1 text-xs border ${soort === k ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{k === 'gestopt' ? 'Gestopt' : 'Geweigerd'}</button>
              ))}
            </div>
            <textarea className="input-base text-sm" rows={2} placeholder="Waarom?" value={reden} onChange={(e) => setReden(e.target.value)} />
            <p className="text-[11px] text-gray-500">Werk stoppen beslissen jullie zelf. De app stopt niets, ze noteert het enkel.</p>
            <div className="flex gap-2 justify-end">
              <button type="button" className="btn-secondary text-sm" onClick={() => setStopVoor(null)}>Annuleren</button>
              <button type="button" className="btn-danger text-sm" disabled={bezig || reden.trim().length < 5} onClick={stop}>{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
