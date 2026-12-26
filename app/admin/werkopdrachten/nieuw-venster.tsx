'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ChevronDown, File as FileIcon, Loader2, Mic, Paperclip, Plus, Send, Sparkles, Undo2, X } from 'lucide-react'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { Gezicht, grootteTekst, laadBestandOp, maakApi, procent, type Link, type Mens } from '@/components/werkopdrachten/gedeeld'
import { LinkInvoer, LinkLijst } from '@/components/werkopdrachten/links'
import type { InspraakVoorstel } from '@/lib/werkopdrachten/inspreken'
import type { Voortgang } from '@/lib/grote-upload'
import { haalKlanten } from '@/lib/klanten-lijst'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { brusselNaarIso } from '@/lib/personeel/tijd'
import { LaadFout } from '@/components/ui/laad-fout'

const API = maakApi('/api/admin/werkopdrachten')

type Koppel = { id: string; titel: string; status: string }
type Formulier = {
  titel: string; klant: string; opdracht: string; contract: string; mensen: string[]
  briefing: string; deliverables: string; doel: string; werkwijze: string; intern: string
  start: string; deadlineDag: string; deadlineUur: string; uren: string; prioriteit: string
  fases: { naam: string; deadline: string }[]
  taken: { titel: string; fase: number | null; deadline: string }[]
  links: Link[]
}

/**
 * Nieuwe werkopdracht: wat, voor wie, tegen wanneer en de briefing, met
 * bestanden (zonder limiet) en links. Alles inspreken kan ook: de AI vult de
 * velden in, jij kijkt na en bewaart. Koppelen aan een klant, een projectkaart
 * en een contract kan (de medewerker ziet het contract en de bedragen nooit).
 */
export function NieuwVenster({ onDicht, begin }: { onDicht: () => void; begin?: { clientId?: string | null; opdrachtId?: string | null; contractId?: string | null; titel?: string } }) {
  const router = useRouter()
  const [klanten, setKlanten] = useState<KlantOptie[] | null>(null)
  const [kaarten, setKaarten] = useState<Koppel[]>([])
  const [contracten, setContracten] = useState<Koppel[]>([])
  const [medewerkers, setMedewerkers] = useState<Mens[]>([])
  const [wieMislukt, setWieMislukt] = useState(false)
  const [f, setF] = useState<Formulier>({
    titel: begin?.titel ?? '', klant: begin?.clientId ?? '', opdracht: begin?.opdrachtId ?? '', contract: begin?.contractId ?? '', mensen: [],
    briefing: '', deliverables: '', doel: '', werkwijze: '', intern: '',
    start: '', deadlineDag: '', deadlineUur: '17:00', uren: '', prioriteit: 'normaal', fases: [], taken: [], links: [],
  })
  const zet = <K extends keyof Formulier>(k: K, v: Formulier[K]) => setF((x) => ({ ...x, [k]: v }))
  const [meer, setMeer] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const kies = useRef<HTMLInputElement>(null)
  const [bezig, setBezig] = useState(false)
  const [voortgang, setVoortgang] = useState<{ naam: string; g: Voortgang | null; i: number } | null>(null)

  // Inspreken
  const [inspraakOpen, setInspraakOpen] = useState(false)
  const [inspraak, setInspraak] = useState('')
  const [luistert, setLuistert] = useState(false)
  const [leest, setLeest] = useState(false)
  const [uitkomst, setUitkomst] = useState<{ vorig: Formulier; v: InspraakVoorstel } | null>(null)

  const laadMedewerkers = useCallback(() => {
    API.get<{ medewerkers: Mens[] }>('?medewerkers=1').then((j) => { setMedewerkers(j.medewerkers); setWieMislukt(false) })
      .catch((e: { status?: number }) => setWieMislukt(e.status !== 403))
  }, [])
  useEffect(() => {
    void haalKlanten().then(setKlanten)
    laadMedewerkers()
  }, [laadMedewerkers])
  const vraag = useLaatsteVraag()
  const [koppelMislukt, setKoppelMislukt] = useState(false)
  const laadKoppelen = useCallback(() => {
    const geldt = vraag()
    // Een andere klant: de kaarten en contracten van de vorige mogen hier nooit te kiezen blijven.
    setKaarten([]); setContracten([]); setKoppelMislukt(false)
    if (f.klant) API.get<{ kaarten: Koppel[]; contracten: Koppel[] }>(`?koppelen=${f.klant}`).then((j) => { if (geldt()) { setKaarten(j.kaarten); setContracten(j.contracten) } }).catch(() => { if (geldt()) setKoppelMislukt(true) })
  }, [f.klant, vraag])
  useEffect(() => { laadKoppelen() }, [laadKoppelen])

  const leesInspraak = async () => {
    setLeest(true)
    try {
      const { voorstel: v } = await API.post<{ voorstel: InspraakVoorstel }>({ actie: 'inspreek', tekst: inspraak })
      const vorig = f
      setF((x) => ({
        ...x,
        titel: v.titel || x.titel,
        mensen: v.personeel_ids.length ? v.personeel_ids : x.mensen,
        klant: v.client_id ?? x.klant,
        opdracht: v.client_id && v.client_id !== x.klant ? '' : x.opdracht,
        contract: v.client_id && v.client_id !== x.klant ? '' : x.contract,
        start: v.start_op ?? x.start,
        deadlineDag: v.deadline_dag ?? x.deadlineDag,
        deadlineUur: v.deadline_uur ?? x.deadlineUur,
        uren: v.geschatte_uren !== null ? String(v.geschatte_uren).replace('.', ',') : x.uren,
        prioriteit: v.prioriteit,
        briefing: v.briefing ?? x.briefing,
        deliverables: v.deliverables ?? x.deliverables,
        doel: v.doel ?? x.doel,
        werkwijze: v.werkwijze ?? x.werkwijze,
        intern: v.interne_notitie ?? x.intern,
        fases: v.fases.length ? v.fases.map((p) => ({ naam: p.naam, deadline: p.deadline ?? '' })) : x.fases,
        taken: v.taken.length ? v.taken.map((t) => ({ titel: t.titel, fase: t.fase, deadline: t.deadline ?? '' })) : x.taken,
        links: [...x.links, ...v.links.filter((l) => !x.links.some((y) => y.url === l.url))],
      }))
      if (v.doel || v.werkwijze || v.interne_notitie) setMeer(true)
      setUitkomst({ vorig, v })
      setInspraakOpen(false)
      toast.success('Ingevuld. Kijk alles na voor je bewaart.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Lezen mislukt') } finally { setLeest(false) }
  }

  const bewaar = async (aanbieden: boolean) => {
    setBezig(true)
    try {
      const deadline = f.deadlineDag ? brusselNaarIso(f.deadlineDag, f.deadlineUur || '17:00') : null
      const fases = f.fases.filter((p) => p.naam.trim())
      // Taken verwijzen naar de fase op haar plaats in de lijst zonder lege fases.
      const faseIndex = (i: number | null) => (i === null || !f.fases[i]?.naam.trim() ? null : fases.indexOf(f.fases[i]))
      const j = await API.post<{ id: string }>({
        actie: 'maak', aanbieden, titel: f.titel, client_id: f.klant || null, opdracht_id: f.opdracht || null, contract_id: f.contract || null,
        briefing: f.briefing, deliverables: f.deliverables, doel: f.doel, werkwijze: f.werkwijze, interne_notitie: f.intern,
        start_op: f.start || null, deadline_op: deadline, geschatte_uren: f.uren || null, prioriteit: f.prioriteit,
        personeel_ids: f.mensen, links: f.links,
        fases: fases.map((p) => ({ naam: p.naam, deadline: p.deadline || null })),
        taken: f.taken.filter((t) => t.titel.trim()).map((t) => ({ titel: t.titel, fase: faseIndex(t.fase), deadline: t.deadline || null })),
      })
      // Bestanden na het aanmaken, rechtstreeks naar de opslag (grote hervatbaar).
      const mislukt: string[] = []
      for (const [i, file] of files.entries()) {
        setVoortgang({ naam: file.name, g: null, i })
        try { await laadBestandOp(API, j.id, file, { onVoortgang: (g) => setVoortgang({ naam: file.name, g, i }) }) } catch (e) { mislukt.push(`${file.name}: ${e instanceof Error ? e.message : 'mislukt'}`) }
      }
      if (mislukt.length) toast.error(`Bewaard, maar niet opgeladen: ${mislukt.join('; ')}. Laad ze opnieuw op bij Bestanden.`)
      else toast.success(aanbieden ? 'Werkopdracht aangeboden.' : 'Werkopdracht bewaard als concept.')
      router.push(`/admin/werkopdrachten/${j.id}`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt'); setBezig(false); setVoortgang(null) }
  }

  const naamVan = (id: string) => medewerkers.find((m) => m.id === id)?.voornaam
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/30 p-0 sm:p-4" onClick={bezig ? undefined : onDicht}>
      <div className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-white p-5 space-y-4 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold flex-1">Nieuwe werkopdracht</h2>
          <button type="button" onClick={() => setInspraakOpen((x) => !x)} className={`btn-secondary !py-1.5 text-sm ${inspraakOpen ? '!bg-black !text-white !border-black' : ''}`}><Mic className="h-4 w-4" />Inspreken</button>
          <button type="button" onClick={onDicht} disabled={bezig} className="p-1 text-gray-400 hover:text-black" aria-label="Sluiten"><X className="h-5 w-5" /></button>
        </div>

        {inspraakOpen && (
          <div className="rounded-xl border border-gray-900 p-3 space-y-2">
            <p className="text-sm text-gray-700">Zeg alles wat je kwijt wil: voor wie, welke klant, wat er moet gebeuren, tegen wanneer, de fases. Klik op de microfoon, spreek, en klik opnieuw om te stoppen. Typen of plakken kan ook.</p>
            <textarea className="input-base min-h-[110px] text-sm" value={inspraak} onChange={(e) => setInspraak(e.target.value)} maxLength={20_000}
              placeholder="Bv. Dilara, voor PeppedUp maak je tegen vrijdag vier december drie ideeën voor AI-video's. Eerst de ideeën, dan na mijn akkoord de uitwerking…" />
            <div className="flex items-center gap-2 flex-wrap">
              <DicteerKnop zet={setInspraak} context="Werkopdracht voor een medewerker" onBezig={setLuistert} />
              <span className="flex-1" />
              <button type="button" className="btn-primary !py-1.5 text-sm" disabled={leest || luistert || inspraak.trim().length < 10} onClick={() => void leesInspraak()}>
                {leest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{leest ? 'Bezig met invullen…' : 'Invullen'}
              </button>
            </div>
          </div>
        )}

        {uitkomst && (
          <div className="rounded-xl bg-gray-50 border border-gray-200 px-3 py-2 text-xs text-gray-700 space-y-1">
            <div className="flex items-center gap-2"><Sparkles className="h-3.5 w-3.5" /><span className="flex-1">Ingevuld uit je inspraak. Kijk alles na voor je bewaart.</span>
              <button type="button" className="inline-flex items-center gap-1 text-gray-600 hover:text-black" onClick={() => { setF(uitkomst.vorig); setUitkomst(null) }}><Undo2 className="h-3.5 w-3.5" />Ongedaan maken</button></div>
            {uitkomst.v.nietGevonden.length > 0 && <p className="text-amber-800">Niet gevonden als medewerker met een login: {uitkomst.v.nietGevonden.join(', ')}. Kies hieronder wie de opdracht krijgt.</p>}
            {uitkomst.v.klantGehoord && <p className="text-amber-800">Klant "{uitkomst.v.klantGehoord}" niet gevonden. Kies ze hieronder.</p>}
            {uitkomst.v.opmerking && <p>{uitkomst.v.opmerking}</p>}
          </div>
        )}

        <input className="input-base text-base" placeholder="Wat is de opdracht? Bv. Huisstijl Bakkerij Peeters uitwerken" value={f.titel} maxLength={200} onChange={(e) => zet('titel', e.target.value)} autoFocus />

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Voor wie</div>
          {wieMislukt ? <LaadFout klein opnieuw={laadMedewerkers} /> : medewerkers.length === 0 ? <p className="text-sm text-gray-500">Nog geen medewerkers met een login. Nodig ze uit via Personeel.</p> : (
            <div className="flex flex-wrap gap-2">
              {medewerkers.map((m) => {
                const aan = f.mensen.includes(m.id)
                return (
                  <button key={m.id} type="button" onClick={() => zet('mensen', aan ? f.mensen.filter((y) => y !== m.id) : [...f.mensen, m.id])}
                    className={`inline-flex items-center gap-2 rounded-full border pl-1 pr-3 py-1 text-sm ${aan ? 'border-black bg-black text-white' : 'border-gray-200 text-gray-700 hover:border-gray-400'}`}>
                    <Gezicht mens={m} maat={24} />{m.voornaam}{m.functie ? <span className={`text-[11px] ${aan ? 'text-gray-300' : 'text-gray-400'}`}>{m.functie}</span> : null}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <div className="label-mono text-[11px] text-gray-500 mb-1.5">Klant</div>
            <KlantKiezer klanten={klanten} waarde={f.klant} onKies={(k) => setF((x) => ({ ...x, klant: k?.id ?? '', opdracht: '', contract: '' }))} onNieuw={(k) => setKlanten((x) => [...(x ?? []), k])} leegLabel="Geen klant (intern werk)" id="wo-klant" />
          </div>
          <div className="grid grid-cols-1 gap-3">
            <label className="text-xs text-gray-600">Projectkaart
              <select className="input-base mt-1" value={f.opdracht} disabled={!f.klant} onChange={(e) => zet('opdracht', e.target.value)}>
                <option value="">{f.klant ? 'Geen projectkaart' : 'Kies eerst een klant'}</option>
                {kaarten.map((k) => <option key={k.id} value={k.id}>{k.titel}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-600">Contract
              <select className="input-base mt-1" value={f.contract} disabled={!f.klant} onChange={(e) => zet('contract', e.target.value)}>
                <option value="">Geen contract</option>
                {contracten.map((c) => <option key={c.id} value={c.id}>{c.titel}</option>)}
              </select>
            </label>
            {koppelMislukt && <LaadFout klein opnieuw={laadKoppelen} tekst="De projecten en contracten van deze klant konden even niet geladen worden." />}
          </div>
        </div>
        <p className="text-[11px] text-gray-500 -mt-2">De medewerker ziet het contract en de bedragen nooit. Is alles opgeleverd, dan komt de projectkaart op Afgerond.</p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="text-xs text-gray-600">Start<input type="date" className="input-base mt-1" value={f.start} onChange={(e) => zet('start', e.target.value)} /></label>
          <label className="text-xs text-gray-600">Deadline<input type="date" className="input-base mt-1" value={f.deadlineDag} onChange={(e) => zet('deadlineDag', e.target.value)} /></label>
          <label className="text-xs text-gray-600">Om<input type="time" className="input-base mt-1" value={f.deadlineUur} onChange={(e) => zet('deadlineUur', e.target.value)} /></label>
          <label className="text-xs text-gray-600">Geschatte uren<input inputMode="decimal" className="input-base mt-1" placeholder="8" value={f.uren} onChange={(e) => zet('uren', e.target.value)} /></label>
        </div>
        <div className="flex gap-1.5">
          {(['laag', 'normaal', 'hoog', 'dringend'] as const).map((p) => <button key={p} type="button" onClick={() => zet('prioriteit', p)} className={`rounded-full px-3 py-1 text-xs border capitalize ${f.prioriteit === p ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{p}</button>)}
        </div>

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Briefing</div>
          <textarea className="input-base min-h-[140px]" placeholder="Wat moet er gebeuren, hoe, voor wie, waarop letten. Na het bewaren kan je de briefing nog opmaken." value={f.briefing} maxLength={40_000} onChange={(e) => zet('briefing', e.target.value)} />
        </div>
        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Wat leveren ze op?</div>
          <textarea className="input-base min-h-[60px]" placeholder="Bv. logo in kleur en zwart-wit (ai, pdf, png), kleurenpalet, lettertypes" value={f.deliverables} maxLength={4000} onChange={(e) => zet('deliverables', e.target.value)} />
        </div>

        <div>
          <button type="button" onClick={() => setMeer((x) => !x)} className="text-sm text-gray-600 hover:text-black inline-flex items-center gap-1"><ChevronDown className={`h-4 w-4 transition ${meer ? 'rotate-180' : ''}`} />Doel, werkwijze en interne notitie</button>
          {meer && (
            <div className="mt-2 space-y-3">
              <label className="block text-xs text-gray-600">Doel<textarea className="input-base mt-1 min-h-[50px] text-sm" placeholder="Waarom doen we dit, voor wie?" value={f.doel} maxLength={4000} onChange={(e) => zet('doel', e.target.value)} /></label>
              <label className="block text-xs text-gray-600">Werkwijze<textarea className="input-base mt-1 min-h-[50px] text-sm" placeholder="Hoe pakken ze het aan, waarop letten, wie contacteren" value={f.werkwijze} maxLength={8000} onChange={(e) => zet('werkwijze', e.target.value)} /></label>
              <label className="block text-xs text-gray-600">Interne notitie (de medewerker ziet dit nooit)<textarea className="input-base mt-1 min-h-[50px] text-sm" placeholder="Bedragen, afspraken met de klant …" value={f.intern} maxLength={4000} onChange={(e) => zet('intern', e.target.value)} /></label>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="label-mono text-[11px] text-gray-500">Bestanden en links</div>
          <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); setFiles((x) => [...x, ...Array.from(e.dataTransfer.files)]) }}
            className="rounded-xl border border-dashed border-gray-300 p-3 space-y-2">
            <div className="flex items-center gap-2 flex-wrap text-sm text-gray-600">
              <Paperclip className="h-4 w-4" /><span className="flex-1">Sleep bestanden hierheen (geen limiet op de grootte)</span>
              <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => kies.current?.click()}>Kies bestanden</button>
              <button type="button" className="btn-secondary !py-1 text-xs" onClick={() => setLinkOpen((x) => !x)}>Link toevoegen</button>
              <input ref={kies} type="file" multiple className="hidden" onChange={(e) => { setFiles((x) => [...x, ...Array.from(e.target.files ?? [])]); e.target.value = '' }} />
            </div>
            {files.length > 0 && (
              <ul className="space-y-1">
                {files.map((file, i) => (
                  <li key={`${file.name}-${i}`} className="flex items-center gap-2 text-xs text-gray-700">
                    <FileIcon className="h-3.5 w-3.5 text-gray-400" /><span className="truncate flex-1">{file.name}</span>
                    <span className="text-gray-400">{voortgang?.i === i ? `${procent(voortgang.g)}%` : grootteTekst(file.size)}</span>
                    {!bezig && <button type="button" className="p-0.5 text-gray-400 hover:text-red-600" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label="Weghalen"><X className="h-3.5 w-3.5" /></button>}
                  </li>
                ))}
              </ul>
            )}
            {linkOpen && <LinkInvoer onToevoegen={(l) => zet('links', f.links.some((y) => y.url === l.url) ? f.links : [...f.links, l])} />}
            <LinkLijst links={f.links} compact onWeg={(url) => zet('links', f.links.filter((l) => l.url !== url))} />
          </div>
        </div>

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Fases (mag leeg)</div>
          <div className="space-y-1.5">
            {f.fases.map((p, i) => (
              <div key={i} className="flex gap-2">
                <input className="input-base !py-1.5 text-sm flex-1" placeholder={`Fase ${i + 1}`} value={p.naam} onChange={(e) => zet('fases', f.fases.map((y, j) => (j === i ? { ...y, naam: e.target.value } : y)))} />
                <input type="date" className="input-base !py-1.5 text-sm w-40" value={p.deadline} onChange={(e) => zet('fases', f.fases.map((y, j) => (j === i ? { ...y, deadline: e.target.value } : y)))} />
                <button type="button" className="p-1.5 text-gray-400 hover:text-red-600" onClick={() => setF((x) => ({ ...x, fases: x.fases.filter((_, j) => j !== i), taken: x.taken.map((t) => ({ ...t, fase: t.fase === null ? null : t.fase === i ? null : t.fase > i ? t.fase - 1 : t.fase })) }))} aria-label="Fase weg"><X className="h-4 w-4" /></button>
              </div>
            ))}
            <button type="button" className="text-sm text-gray-600 hover:text-black inline-flex items-center gap-1" onClick={() => zet('fases', [...f.fases, { naam: '', deadline: '' }])}><Plus className="h-4 w-4" />Fase</button>
          </div>
        </div>

        <div>
          <div className="label-mono text-[11px] text-gray-500 mb-1.5">Taken (mag leeg)</div>
          <div className="space-y-1.5">
            {f.taken.map((t, i) => (
              <div key={i} className="flex gap-2 flex-wrap sm:flex-nowrap">
                <input className="input-base !py-1.5 text-sm flex-1 min-w-[180px]" placeholder={`Taak ${i + 1}`} value={t.titel} onChange={(e) => zet('taken', f.taken.map((y, j) => (j === i ? { ...y, titel: e.target.value } : y)))} />
                {f.fases.some((p) => p.naam.trim()) && (
                  <select className="input-base !py-1.5 text-sm sm:w-36" value={t.fase ?? ''} onChange={(e) => zet('taken', f.taken.map((y, j) => (j === i ? { ...y, fase: e.target.value === '' ? null : Number(e.target.value) } : y)))} aria-label="Fase van de taak">
                    <option value="">Geen fase</option>
                    {f.fases.map((p, k) => (p.naam.trim() ? <option key={k} value={k}>{p.naam}</option> : null))}
                  </select>
                )}
                <input type="date" className="input-base !py-1.5 text-sm w-40" value={t.deadline} onChange={(e) => zet('taken', f.taken.map((y, j) => (j === i ? { ...y, deadline: e.target.value } : y)))} />
                <button type="button" className="p-1.5 text-gray-400 hover:text-red-600" onClick={() => zet('taken', f.taken.filter((_, j) => j !== i))} aria-label="Taak weg"><X className="h-4 w-4" /></button>
              </div>
            ))}
            <button type="button" className="text-sm text-gray-600 hover:text-black inline-flex items-center gap-1" onClick={() => zet('taken', [...f.taken, { titel: '', fase: null, deadline: '' }])}><Plus className="h-4 w-4" />Taak</button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
          <span className="flex-1 text-xs text-gray-500">
            {voortgang ? `Opladen: ${voortgang.naam} · ${procent(voortgang.g)}%` : !f.mensen.length ? 'Kies wie de opdracht krijgt om ze aan te bieden.' : `Voor ${f.mensen.map(naamVan).filter(Boolean).join(', ')}`}
          </span>
          <button type="button" className="btn-secondary text-sm" disabled={bezig || f.titel.trim().length < 3} onClick={() => void bewaar(false)}>Bewaren als concept</button>
          <button type="button" className="btn-primary text-sm" disabled={bezig || f.titel.trim().length < 3 || !f.mensen.length} onClick={() => void bewaar(true)} title={!f.mensen.length ? 'Kies eerst wie de opdracht krijgt' : undefined}>
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Aanbieden
          </button>
        </div>
      </div>
    </div>
  )
}
