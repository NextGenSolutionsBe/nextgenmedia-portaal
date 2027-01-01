'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Palmtree, Send } from 'lucide-react'
import { api, dagLang } from '@/components/personeel/ui'
import { verlofFout, AFWEZIG_STATUS } from '@/lib/werking/medewerkers'
import { Laden } from '@/components/ui/laad-fout'

type Rij = { id: string; soort: 'verlof' | 'ziekte'; van: string; tot: string; notitie: string | null; status: string; beslist_door: string | null; opmerking: string | null }
type Data = { lijst: Rij[]; goedkeurder: string | null; regels: { periode_dagen_vooraf: number; losse_dag_werkdagen_vooraf: number }; vandaag: string }

const KLEUR: Record<string, string> = { aangevraagd: 'bg-amber-50 text-amber-800 border-amber-200', goedgekeurd: 'bg-green-50 text-green-800 border-green-200', afgekeurd: 'bg-red-50 text-red-700 border-red-200', ingetrokken: 'bg-gray-100 text-gray-500 border-gray-200' }

/**
 * Verlof aanvragen (werking versie 3, fase 4). De termijnen komen uit
 * Instellingen → Werking; wie goedkeurt staat in je dossier. Goedgekeurd verlof
 * staat in de teamagenda als Bezet.
 */
export default function VerlofPagina() {
  const [d, setD] = useState<Data | null>(null)
  const [f, setF] = useState({ van: '', tot: '', notitie: '' })
  const [bezig, setBezig] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const laad = useCallback(() => { setMislukt(false); api<Data>('/api/team/verlof').then((j) => { setD(j); setF((x) => (x.van ? x : { ...x, van: '', tot: '' })) }).catch((e) => { setMislukt(true); toast.error(e instanceof Error ? e.message : 'Laden mislukt') }) }, [])
  useEffect(() => { laad() }, [laad])
  const tot = f.tot || f.van
  const fout = useMemo(() => (d && f.van ? verlofFout(f.van, tot, d.vandaag, { verlof: d.regels }) : null), [d, f.van, tot])
  if (!d) return <Laden mislukt={mislukt} opnieuw={laad} />

  const vraag = async () => {
    setBezig(true)
    try { await api('/api/team/verlof', { body: { van: f.van, tot, notitie: f.notitie } }); toast.success('Aangevraagd. Je krijgt een melding zodra het beslist is.'); setF({ van: '', tot: '', notitie: '' }); laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Aanvragen mislukt') } finally { setBezig(false) }
  }
  const trekIn = async (id: string) => {
    if (!(await zekerWeten('Deze aanvraag intrekken?'))) return
    try { await api('/api/team/verlof', { body: { intrekken: id } }); toast.success('Ingetrokken.'); laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Intrekken mislukt') }
  }
  const periode = (r: { van: string; tot: string }) => (r.van === r.tot ? dagLang(r.van) : `${dagLang(r.van)} tot ${dagLang(r.tot)}`)

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold flex items-center gap-2"><Palmtree className="h-5 w-5" />Verlof</h1>
        <p className="text-sm text-gray-500">Een periode minstens {d.regels.periode_dagen_vooraf} dagen vooraf, een losse dag minstens {d.regels.losse_dag_werkdagen_vooraf} werkdagen vooraf.</p>
      </div>

      <div className="card-base space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className="text-xs font-medium text-gray-600">Eerste dag</span><input type="date" className="input-base" value={f.van} min={d.vandaag} onChange={(e) => setF({ ...f, van: e.target.value, tot: f.tot && f.tot < e.target.value ? e.target.value : f.tot })} /></label>
          <label className="block"><span className="text-xs font-medium text-gray-600">Laatste dag</span><input type="date" className="input-base" value={f.tot} min={f.van || d.vandaag} onChange={(e) => setF({ ...f, tot: e.target.value })} placeholder="Zelfde dag" /></label>
        </div>
        <input className="input-base" value={f.notitie} onChange={(e) => setF({ ...f, notitie: e.target.value })} placeholder="Notitie (optioneel)" aria-label="Notitie" />
        {fout && <p className="text-sm text-red-700">{fout}</p>}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-gray-500 flex-1">{d.goedkeurder ? `${d.goedkeurder.split(' ')[0]} keurt goed.` : 'Een zaakvoerder keurt goed.'}</span>
          <button type="button" disabled={bezig || !f.van || !!fout} onClick={vraag} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Aanvragen</button>
        </div>
      </div>

      <div className="space-y-2">
        {!d.lijst.length && <p className="text-sm text-gray-500 text-center py-6">Nog geen verlof.</p>}
        {d.lijst.map((r) => (
          <div key={r.id} className="card-base !p-3 flex items-start gap-2 flex-wrap">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium capitalize">{r.soort === 'ziekte' ? 'Ziek: ' : ''}{periode(r)}</div>
              {(r.notitie || r.opmerking) && <div className="text-xs text-gray-500">{[r.notitie, r.opmerking ? `${r.beslist_door ? `${r.beslist_door.split(' ')[0]}: ` : ''}${r.opmerking}` : null].filter(Boolean).join(' · ')}</div>}
            </div>
            <span className={`text-[11px] rounded-full border px-2 py-0.5 ${KLEUR[r.status] ?? KLEUR.ingetrokken}`}>{r.soort === 'ziekte' ? 'Afwezig' : AFWEZIG_STATUS[r.status] ?? r.status}</span>
            {r.soort === 'verlof' && (r.status === 'aangevraagd' || (r.status === 'goedgekeurd' && r.van > d.vandaag)) && <button type="button" onClick={() => trekIn(r.id)} className="text-xs text-gray-500 hover:text-gray-900">Intrekken</button>}
          </div>
        ))}
      </div>
    </div>
  )
}
