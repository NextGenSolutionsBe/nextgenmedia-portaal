'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Check, Download, Eye, File as FileIcon, Loader2, MessageCircleQuestion, Paperclip, PencilLine, Send, Trash2, X } from 'lucide-react'
import { bestandSoort, OORDEEL, type Link } from '@/lib/werkopdrachten/model'
import type { Voortgang } from '@/lib/grote-upload'
import { datumUur, grootteTekst, laadBestandOp, procent, type Api, type Bestand, type Fase, type Update } from './gedeeld'
import { LinkInvoer, LinkLijst } from './links'
import { Voorbeeld } from './bestanden'

/**
 * Tussentijds werk en feedback. De medewerker deelt wat er gebeurde (een
 * notitie, eventueel bij een fase), met bestanden en links, en vraagt
 * feedback. Het team antwoordt met "Goed zo, ga verder" of "Aanpassen" en een
 * woordje uitleg. Beide kanten krijgen een melding.
 */
export function Updates({ woId, api, updates, bestanden, fases, team, ikId, magPlaatsen, onVeranderd }: {
  woId: string; api: Api; updates: Update[]; bestanden: Bestand[]; fases: Fase[]; team: boolean; ikId?: string; magPlaatsen: boolean; onVeranderd: () => void
}) {
  const [enkelVragen, setEnkelVragen] = useState(false)
  const open = updates.filter((u) => u.feedback === 'gevraagd').length
  const zichtbaar = enkelVragen ? updates.filter((u) => u.feedback === 'gevraagd') : updates
  return (
    <div className="space-y-4">
      {magPlaatsen && <Nieuw woId={woId} api={api} fases={fases} team={team} onVeranderd={onVeranderd} />}
      {open > 0 && (
        <button type="button" onClick={() => setEnkelVragen((x) => !x)} className={`text-xs rounded-full px-2.5 py-1 border ${enkelVragen ? 'bg-amber-100 border-amber-300 text-amber-900' : 'border-amber-200 text-amber-800 hover:bg-amber-50'}`}>
          {open === 1 ? '1 vraag wacht op feedback' : `${open} vragen wachten op feedback`}{enkelVragen ? ' · toon alles' : ''}
        </button>
      )}
      {zichtbaar.length === 0 ? (
        <p className="text-sm text-gray-400">{team ? 'Nog geen tussentijds werk gedeeld.' : 'Deel hier tussentijds werk of een notitie, en vraag feedback als je twijfelt.'}</p>
      ) : (
        <ul className="space-y-3">
          {zichtbaar.map((u) => <UpdateKaart key={u.id} u={u} woId={woId} api={api} bestanden={bestanden.filter((b) => b.update_id === u.id)} fase={fases.find((f) => f.id === u.fase_id) ?? null} team={team} ikId={ikId} magReageren={magPlaatsen} onVeranderd={onVeranderd} />)}
        </ul>
      )}
    </div>
  )
}

function Nieuw({ woId, api, fases, team, onVeranderd }: { woId: string; api: Api; fases: Fase[]; team: boolean; onVeranderd: () => void }) {
  const [tekst, setTekst] = useState('')
  const [fase, setFase] = useState('')
  const [feedback, setFeedback] = useState(false)
  const [links, setLinks] = useState<Link[]>([])
  const [files, setFiles] = useState<File[]>([])
  const [linkOpen, setLinkOpen] = useState(false)
  const [bezig, setBezig] = useState(false)
  const [voortgang, setVoortgang] = useState<{ naam: string; g: Voortgang | null } | null>(null)
  const kies = useRef<HTMLInputElement>(null)
  const leeg = !tekst.trim() && !links.length && !files.length

  const deel = async () => {
    setBezig(true)
    try {
      const { id } = await api.post<{ id: string }>({ actie: 'update', id: woId, update_actie: 'nieuw', tekst, links, fase_id: fase || null, feedback, met_bestanden: files.length > 0 })
      const mislukt: string[] = []
      for (const f of files) {
        setVoortgang({ naam: f.name, g: null })
        try { await laadBestandOp(api, woId, f, { updateId: id, onVoortgang: (g) => setVoortgang({ naam: f.name, g }) }) } catch (e) { mislukt.push(`${f.name}: ${e instanceof Error ? e.message : 'mislukt'}`) }
      }
      if (mislukt.length) toast.error(`Niet opgeladen: ${mislukt.join('; ')}`)
      else toast.success(feedback ? 'Gedeeld. Het team kijkt het na.' : 'Gedeeld.')
      setTekst(''); setLinks([]); setFiles([]); setFeedback(false); setLinkOpen(false)
      onVeranderd()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Delen mislukt') } finally { setBezig(false); setVoortgang(null) }
  }

  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-2"
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles((x) => [...x, ...Array.from(e.dataTransfer.files)]) }}>
      <textarea className="input-base min-h-[80px] text-sm" value={tekst} maxLength={8000} onChange={(e) => setTekst(e.target.value)}
        placeholder={team ? 'Een update of een tussentijdse opmerking voor de medewerker…' : 'Wat deed je, waar sta je, waarop wil je feedback? Sleep je tussentijds werk hierheen.'} />
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-xs text-gray-700">
              <FileIcon className="h-3.5 w-3.5 text-gray-400" /><span className="truncate flex-1">{f.name}</span><span className="text-gray-400">{grootteTekst(f.size)}</span>
              {!bezig && <button type="button" className="p-0.5 text-gray-400 hover:text-red-600" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label="Weghalen"><X className="h-3.5 w-3.5" /></button>}
            </li>
          ))}
        </ul>
      )}
      {links.length > 0 && <LinkLijst links={links} compact onWeg={(url) => setLinks((x) => x.filter((l) => l.url !== url))} />}
      {linkOpen && <LinkInvoer onToevoegen={(l) => setLinks((x) => (x.some((y) => y.url === l.url) ? x : [...x, l]))} />}
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" className="btn-secondary !py-1 text-xs" disabled={bezig} onClick={() => kies.current?.click()}><Paperclip className="h-3.5 w-3.5" />Bestanden</button>
        <input ref={kies} type="file" multiple className="hidden" onChange={(e) => { setFiles((x) => [...x, ...Array.from(e.target.files ?? [])]); e.target.value = '' }} />
        <button type="button" className="btn-secondary !py-1 text-xs" disabled={bezig} onClick={() => setLinkOpen((x) => !x)}>Link (YouTube, Drive …)</button>
        {fases.length > 0 && (
          <select className="input-base !py-1 !w-auto text-xs" value={fase} onChange={(e) => setFase(e.target.value)} aria-label="Bij welke fase">
            <option value="">Geen fase</option>
            {fases.map((f) => <option key={f.id} value={f.id}>Fase: {f.naam}</option>)}
          </select>
        )}
        {!team && (
          <label className="text-xs text-gray-700 inline-flex items-center gap-1.5"><input type="checkbox" checked={feedback} onChange={(e) => setFeedback(e.target.checked)} />Feedback vragen aan het team</label>
        )}
        <span className="flex-1" />
        <button type="button" className="btn-primary !py-1.5 text-sm" disabled={bezig || leeg || (feedback && !tekst.trim())} onClick={() => void deel()}>
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : feedback ? <MessageCircleQuestion className="h-4 w-4" /> : <Send className="h-4 w-4" />}{feedback ? 'Feedback vragen' : 'Delen'}
        </button>
      </div>
      {voortgang && <p className="text-[11px] text-gray-500">Opladen: {voortgang.naam} · {procent(voortgang.g)}%</p>}
      {feedback && !tekst.trim() && <p className="text-[11px] text-amber-700">Zeg kort waarop je feedback wil.</p>}
    </div>
  )
}

function UpdateKaart({ u, woId, api, bestanden, fase, team, ikId, magReageren, onVeranderd }: { u: Update; woId: string; api: Api; bestanden: Bestand[]; fase: Fase | null; team: boolean; ikId?: string; magReageren: boolean; onVeranderd: () => void }) {
  const [antwoord, setAntwoord] = useState('')
  const [bezig, setBezig] = useState<string | null>(null)
  const [voorbeeld, setVoorbeeld] = useState<Bestand | null>(null)
  const eigen = team ? u.van === 'team' : u.personeel_id === ikId
  const post = async (extra: Record<string, unknown>, label: string, melding?: string) => {
    setBezig(label)
    try { await api.post({ actie: 'update', id: woId, update_id: u.id, ...extra }); if (melding) toast.success(melding); setAntwoord(''); onVeranderd() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }
  const rand = u.feedback === 'gevraagd' ? 'border-amber-300 bg-amber-50/40' : u.van === 'medewerker' ? 'border-blue-100 bg-blue-50/30' : 'border-gray-200'
  return (
    <li className={`rounded-xl border p-3 space-y-2 ${rand}`}>
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-gray-500">
        <span className="font-medium text-gray-800 text-xs">{u.door_naam ?? (u.van === 'team' ? 'Team' : 'Medewerker')}</span>
        <span>{datumUur(u.created_at)}</span>
        {fase && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">Fase: {fase.naam}</span>}
        {u.feedback === 'gevraagd' && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 font-medium">Wacht op feedback</span>}
        {u.oordeel && <span className={`rounded-full px-2 py-0.5 font-medium ${u.oordeel === 'goed' ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'}`}>{OORDEEL[u.oordeel]}</span>}
        <span className="flex-1" />
        {eigen && magReageren && <button type="button" className="p-1 text-gray-300 hover:text-red-600" title="Weghalen" onClick={async () => { if ((await zekerWeten('Deze update weghalen? De bestanden blijven bij Bestanden.'))) void post({ update_actie: 'verwijder' }, 'weg') }}><Trash2 className="h-3.5 w-3.5" /></button>}
      </div>
      {u.tekst && <p className="text-sm whitespace-pre-wrap">{u.tekst}</p>}
      {bestanden.length > 0 && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {bestanden.filter((b) => bestandSoort(b.naam) === 'beeld').map((b) => <Miniatuur key={b.id} woId={woId} api={api} b={b} onKlik={() => setVoorbeeld(b)} />)}
          </div>
          <ul className="space-y-1">
            {bestanden.filter((b) => bestandSoort(b.naam) !== 'beeld').map((b) => {
              const soort = bestandSoort(b.naam)
              return (
                <li key={b.id} className="flex items-center gap-2 text-sm">
                  <FileIcon className="h-4 w-4 text-gray-400 shrink-0" />
                  <span className="truncate flex-1">{b.naam}</span>
                  <span className="text-[11px] text-gray-400">{grootteTekst(b.grootte)}</span>
                  {(soort === 'pdf' || soort === 'excel' || soort === 'video') && <button type="button" className="p-1 text-gray-500 hover:text-black" title="Bekijken" onClick={() => setVoorbeeld(b)}><Eye className="h-4 w-4" /></button>}
                  <a className="p-1 text-gray-500 hover:text-black" title="Downloaden" href={`${api.basis}?id=${woId}&bestand=${b.id}&download=1`}><Download className="h-4 w-4" /></a>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {u.links.length > 0 && <LinkLijst links={u.links} compact />}

      {u.reacties.length > 0 && (
        <ul className="space-y-1.5 border-l-2 border-gray-200 pl-3">
          {u.reacties.map((r, i) => (
            <li key={i} className="text-sm">
              <div className="text-[11px] text-gray-500"><span className="font-medium text-gray-700">{r.door_naam ?? (r.van === 'team' ? 'Team' : 'Medewerker')}</span> · {datumUur(r.op)}{r.oordeel ? <span className={`ml-1.5 font-medium ${r.oordeel === 'goed' ? 'text-green-700' : 'text-orange-700'}`}>{OORDEEL[r.oordeel]}</span> : null}</div>
              {(!r.oordeel || r.tekst !== OORDEEL[r.oordeel]) && <div className="whitespace-pre-wrap">{r.tekst}</div>}
            </li>
          ))}
        </ul>
      )}

      {magReageren && <div className="space-y-1.5">
        <textarea className="input-base min-h-[44px] text-sm" rows={1} value={antwoord} maxLength={4000} onChange={(e) => setAntwoord(e.target.value)}
          placeholder={team && u.feedback === 'gevraagd' ? 'Je feedback: wat is goed, wat moet anders?' : 'Reageren…'} />
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {team && u.van === 'medewerker' && (
            <>
              <button type="button" className="btn-secondary !py-1 text-xs" disabled={!!bezig} onClick={() => void post({ update_actie: 'reactie', tekst: antwoord, oordeel: 'goed' }, 'goed', 'Feedback gegeven.')}>
                {bezig === 'goed' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Goed zo, ga verder
              </button>
              <button type="button" className="btn-secondary !py-1 text-xs" disabled={!!bezig || antwoord.trim().length < 3} title={antwoord.trim().length < 3 ? 'Schrijf wat er aangepast moet worden' : undefined}
                onClick={() => void post({ update_actie: 'reactie', tekst: antwoord, oordeel: 'aanpassen' }, 'aanpassen', 'Feedback gegeven.')}>
                {bezig === 'aanpassen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PencilLine className="h-3.5 w-3.5" />}Aanpassen
              </button>
            </>
          )}
          {!team && eigen && u.feedback !== 'gevraagd' && (
            <button type="button" className="btn-secondary !py-1 text-xs" disabled={!!bezig} onClick={() => void post({ update_actie: 'feedback' }, 'vraag', 'Feedback gevraagd.')}><MessageCircleQuestion className="h-3.5 w-3.5" />Feedback vragen</button>
          )}
          <button type="button" className="btn-primary !py-1 text-xs" disabled={!!bezig || !antwoord.trim()} onClick={() => void post({ update_actie: 'reactie', tekst: antwoord }, 'reactie')}>
            {bezig === 'reactie' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Reageren
          </button>
        </div>
      </div>}
      {voorbeeld && <Voorbeeld woId={woId} api={api} bestand={voorbeeld} onDicht={() => setVoorbeeld(null)} />}
    </li>
  )
}

/** Een foto bij een update als miniatuur; de link komt pas als ze in beeld is. */
function Miniatuur({ woId, api, b, onKlik }: { woId: string; api: Api; b: Bestand; onKlik: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let weg = false
    const io = new IntersectionObserver((e) => {
      if (!e[0]?.isIntersecting) return
      io.disconnect()
      api.get<{ url: string }>(`?id=${woId}&bestand=${b.id}&json=1`).then((j) => { if (!weg) setUrl(j.url) }).catch(() => undefined)
    })
    io.observe(el)
    return () => { weg = true; io.disconnect() }
  }, [api, woId, b.id])
  return (
    <button ref={ref} type="button" onClick={onKlik} className="aspect-square rounded-lg overflow-hidden bg-gray-100 border border-gray-200" title={b.naam}>
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt={b.naam} className="h-full w-full object-cover" />
        : <span className="flex h-full items-center justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-300" /></span>}
    </button>
  )
}
