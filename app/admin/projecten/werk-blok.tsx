'use client'

import { useRef, useState, type DragEvent } from 'react'
import { toast } from 'sonner'
import { Check, CircleDashed, ExternalLink, FileText, Link2, Loader2, Paperclip, Plus, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { LinkInvoer, uitPlaksel } from '@/app/admin/agenda/bijlagen'
import { magBestand, linkNaam, isBeeld } from '@/lib/agenda/bijlagen'
import { useEenTegelijk } from '@/lib/een-tegelijk'

/**
 * Werk geven (2 dec 2026): bestanden en links en taken bij een projectkaart of
 * bij het voorstel op een pipelinekaart. `post` stuurt de actie naar de juiste
 * route; `open` geeft het adres om een bestand of link te openen. Alles optioneel.
 */

export type Bijlage = { id: string; naam: string; url: string | null; type: string | null; grootte: number | null; door: string | null; created_at: string; bestand: boolean }
export type Taak = { id: string; titel: string; status: string; deadline_op: string | null; afgerond_op: string | null; wie: string[] }
type Post = (body: Record<string, unknown>) => Promise<Record<string, unknown>>

const dag = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' }) : null

export function WerkBijlagen({ bijlagen, post, open, onVernieuw, mag = true }: { bijlagen: Bijlage[]; post: Post; open: (id: string) => string; onVernieuw: () => void; mag?: boolean }) {
  const invoer = useRef<HTMLInputElement>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)

  const laadOp = async (lijst: File[]) => {
    for (const f of lijst) {
      const fout = magBestand(f)
      if (fout) { toast.error(`${f.name}: ${fout}`); continue }
      setBezig(f.name)
      try {
        const j = await post({ actie: 'bijlage.upload', naam: f.name, grootte: f.size, type: f.type }) as { pad: string; token: string; bucket: string }
        const { error } = await createClient().storage.from(j.bucket).uploadToSignedUrl(j.pad, j.token, f, { contentType: f.type || 'application/octet-stream', upsert: false })
        if (error) throw new Error(error.message)
        await post({ actie: 'bijlage.bewaar', pad: j.pad, naam: f.name, grootte: f.size, type: f.type })
      } catch (e) { toast.error(`${f.name}: ${e instanceof Error ? e.message : 'opladen mislukt'}`) }
    }
    setBezig(null); onVernieuw()
  }
  const voegLinkToe = async (url: string, naam: string | null) => {
    setBezig('link')
    try { await post({ actie: 'bijlage.link', url, naam }); setLinkOpen(false); onVernieuw() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return false } finally { setBezig(null) }
  }
  const weg = async (b: Bijlage) => {
    try { await post({ actie: 'bijlage.weg', bijlage_id: b.id }); onVernieuw() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }
  const opVal = (e: DragEvent) => { e.preventDefault(); if (mag) void laadOp(Array.from(e.dataTransfer.files)) }
  const beelden = bijlagen.filter((b) => b.bestand && isBeeld({ naam: b.naam, type: b.type }))
  const rest = bijlagen.filter((b) => !(b.bestand && isBeeld({ naam: b.naam, type: b.type })))

  return (
    <div onDragOver={(e) => e.preventDefault()} onDrop={opVal}
      onPaste={(e) => { if (!mag) return; const p = uitPlaksel(e); if (p.bestanden.length) { e.preventDefault(); void laadOp(p.bestanden) } else if (p.link && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); void voegLinkToe(p.link, null) } }}>
      <div className="flex items-center justify-between mb-1.5">
        <span className="block text-xs font-medium text-gray-600">Bestanden en links</span>
        {mag && (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setLinkOpen(true)} className="btn-secondary !py-1 !px-2.5 !text-xs"><Link2 className="h-3.5 w-3.5" />Link</button>
            <button type="button" onClick={() => invoer.current?.click()} className="btn-secondary !py-1 !px-2.5 !text-xs">{bezig && bezig !== 'link' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}Bestand</button>
            <input ref={invoer} type="file" multiple className="hidden" onChange={(e) => { void laadOp(Array.from(e.target.files ?? [])); e.target.value = '' }} />
          </div>
        )}
      </div>
      {linkOpen && <div className="mb-2"><LinkInvoer bezig={bezig === 'link'} onSluit={() => setLinkOpen(false)} onToevoegen={voegLinkToe} /></div>}
      {beelden.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-2">
          {beelden.map((b) => (
            <div key={b.id} className="relative group">
              <a href={open(b.id)} target="_blank" rel="noreferrer" className="block aspect-square rounded-lg border border-gray-200 bg-gray-50 overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={open(b.id)} alt={b.naam} className="h-full w-full object-cover" loading="lazy" />
              </a>
              {mag && <button type="button" onClick={() => weg(b)} aria-label={`${b.naam} weghalen`} className="absolute top-1 right-1 h-6 w-6 rounded-md bg-white/90 text-gray-500 hover:text-gray-900 flex items-center justify-center [@media(hover:hover)]:opacity-0 group-hover:opacity-100"><X className="h-3.5 w-3.5" /></button>}
            </div>
          ))}
        </div>
      )}
      {rest.length > 0 ? (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
          {rest.map((b) => (
            <li key={b.id} className="flex items-center gap-2.5 px-3 py-1.5 text-sm">
              {b.bestand ? <FileText className="h-4 w-4 text-gray-500 shrink-0" /> : <Link2 className="h-4 w-4 text-gray-500 shrink-0" />}
              <a href={open(b.id)} target="_blank" rel="noreferrer" className="flex-1 min-w-0 truncate hover:underline" title={b.url ?? b.naam}>{b.naam || (b.url ? linkNaam(b.url) : 'Bestand')}</a>
              <ExternalLink className="h-3.5 w-3.5 text-gray-300 shrink-0" />
              {mag && <button type="button" onClick={() => weg(b)} aria-label={`${b.naam} weghalen`} className="h-6 w-6 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 flex items-center justify-center shrink-0"><X className="h-3.5 w-3.5" /></button>}
            </li>
          ))}
        </ul>
      ) : !beelden.length && (
        mag
          ? <button type="button" onClick={() => invoer.current?.click()} className="w-full rounded-xl border border-dashed border-gray-200 px-4 py-3 text-xs text-gray-400 hover:border-gray-400 text-center">Sleep hier een pdf, foto of document, of plak een link.</button>
          : <p className="text-xs text-gray-400">Nog niets.</p>
      )}
    </div>
  )
}

export function WerkTaken({ taken, team, standaardWie, post, onVernieuw }: { taken: Taak[]; team: string[]; standaardWie: string[]; post: Post; onVernieuw: () => void }) {
  const [nieuw, setNieuw] = useState(false)
  const [titel, setTitel] = useState('')
  const [wie, setWie] = useState<string[]>(standaardWie)
  const [deadline, setDeadline] = useState('')
  const [bezig, setBezig] = useState(false)
  const open = taken.filter((t) => t.status !== 'klaar')
  const af = taken.filter((t) => t.status === 'klaar')

  const maak = useEenTegelijk(async () => {
    if (!titel.trim()) return
    setBezig(true)
    try {
      await post({ actie: 'taak.nieuw', titel, wie, deadline: deadline || null })
      setTitel(''); setDeadline(''); setNieuw(false); onVernieuw()
      toast.success(wie.length ? `Taak staat in de agenda van ${wie.map((n) => n.split(' ')[0]).join(' en ')}.` : 'Taak toegevoegd.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(false) }
  })
  const vink = async (t: Taak) => {
    try { await post({ actie: 'taak.klaar', taak_id: t.id, klaar: t.status !== 'klaar' }); onVernieuw() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="block text-xs font-medium text-gray-600">Taken{taken.length ? ` · ${af.length} van ${taken.length} af` : ''}</span>
        {!nieuw && <button type="button" onClick={() => { setWie(standaardWie); setNieuw(true) }} className="btn-secondary !py-1 !px-2.5 !text-xs"><Plus className="h-3.5 w-3.5" />Taak</button>}
      </div>
      {nieuw && (
        <div className="rounded-xl border border-gray-200 p-2.5 space-y-2 mb-2">
          <input autoFocus value={titel} onChange={(e) => setTitel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void maak() } if (e.key === 'Escape') setNieuw(false) }}
            placeholder="Wat moet er gebeuren?" className="input-base !py-1.5 text-sm" aria-label="Taak" />
          <div className="flex flex-wrap gap-1.5">
            {team.map((n) => {
              const aan = wie.includes(n)
              return (
                <button key={n} type="button" onClick={() => setWie(aan ? wie.filter((x) => x !== n) : [...wie, n])} aria-pressed={aan}
                  className={`inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full text-xs border ${aan ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                  <PersoonFoto naam={n} maat={18} />{n.split(' ')[0]}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-xs text-gray-600 flex items-center gap-1.5">Tegen<input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="input-base !py-1 text-sm w-auto" /></label>
            <div className="ml-auto flex gap-1.5">
              <button type="button" onClick={() => setNieuw(false)} className="btn-secondary !py-1 !px-2.5 !text-xs">Annuleren</button>
              <button type="button" disabled={bezig || !titel.trim()} onClick={maak} className="btn-primary !py-1 !px-2.5 !text-xs">{bezig && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Toevoegen</button>
            </div>
          </div>
          <p className="text-[11px] text-gray-500">De taak komt in de agenda van wie je aanduidt.</p>
        </div>
      )}
      {taken.length ? (
        <ul className="space-y-1">
          {[...open, ...af].map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-sm">
              <button type="button" onClick={() => vink(t)} aria-label={t.status === 'klaar' ? 'Terug open' : 'Afvinken'}
                className={`h-5 w-5 shrink-0 rounded-md border flex items-center justify-center ${t.status === 'klaar' ? 'bg-green-600 border-green-600 text-white' : 'border-gray-300 hover:border-gray-900 text-transparent'}`}>
                {t.status === 'klaar' ? <Check className="h-3.5 w-3.5" /> : <CircleDashed className="h-3 w-3" />}
              </button>
              <span className={`flex-1 min-w-0 truncate ${t.status === 'klaar' ? 'line-through text-gray-400' : 'text-gray-900'}`}>{t.titel}</span>
              {t.deadline_op && t.status !== 'klaar' && <span className="text-[11px] text-gray-500 shrink-0">{dag(t.deadline_op)}</span>}
              <span className="flex -space-x-1 shrink-0">{t.wie.map((n) => <PersoonFoto key={n} naam={n} maat={18} />)}</span>
            </li>
          ))}
        </ul>
      ) : !nieuw && <p className="text-xs text-gray-400">Nog geen taken.</p>}
    </div>
  )
}
