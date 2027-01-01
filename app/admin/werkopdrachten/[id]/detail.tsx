'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Archive, ArrowLeft, Ban, Check, ExternalLink, FileSignature, KanbanSquare, Loader2, MessagesSquare, RotateCcw, Send, UserPlus } from 'lucide-react'
import { deadlineTekst, standVan, type WoStatus } from '@/lib/werkopdrachten/model'
import { Balk, Gezicht, MENS_LABEL, MENS_RING, PRIORITEIT, StatusLabel, datumUur, maakApi, type Bestand, type Fase, type Gebeurtenis, type Link as WoLink, type Mens, type MensOp, type Taak, type Update, type Uur } from '@/components/werkopdrachten/gedeeld'
import { LinkInvoer, LinkLijst } from '@/components/werkopdrachten/links'
import { Updates } from '@/components/werkopdrachten/updates'
import { TakenBord } from '@/components/werkopdrachten/taken-bord'
import { Bestanden } from '@/components/werkopdrachten/bestanden'
import { Fases, Uren, Tijdlijn } from '@/components/werkopdrachten/onderdelen'
import { Briefing } from '@/components/werkopdrachten/briefing'
import { LaadFout } from '@/components/ui/laad-fout'
import { PaginaLink } from '@/components/admin/mijn-modules'

const API = maakApi('/api/admin/werkopdrachten')

type Wo = {
  id: string; titel: string; status: WoStatus; prioriteit: string; client_id: string | null; opdracht_id: string | null; contract_id: string | null
  briefing: string | null; briefing_json: unknown; doel: string | null; deliverables: string | null; werkwijze: string | null
  start_op: string | null; deadline_op: string | null; geschatte_uren: number | null; verantwoordelijke: string | null; interne_notitie: string | null
  aangemaakt_door: string | null; opgeleverd_op: string | null; opgeleverd_door: string | null; oplever_notitie: string | null; afgerond_op: string | null; verwijderd_op: string | null
  links: WoLink[]
}
type Detail = {
  wo: Wo; klant: string | null
  project: { id: string; titel: string; status: string } | null
  contract: { id: string; titel: string; status: string; getekend: boolean } | null
  mensen: (MensOp & { id: string; beslist_op: string | null })[]
  fases: Fase[]; taken: Taak[]; bestanden: Bestand[]; uren: Uur[]; events: Gebeurtenis[]; medewerkers: Mens[]; updates: Update[]
}

const dagVan = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' }) : '')
const uurVan = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Brussels' }) : '17:00')

/** Eén werkopdracht voor het team: alles op één scherm. */
export function Detail({ id, magAanpassen }: { id: string; magAanpassen: boolean }) {
  const router = useRouter()
  const [d, setD] = useState<Detail | null>(null)
  const [mislukt, setMislukt] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const [mensenOpen, setMensenOpen] = useState(false)
  const [reden, setReden] = useState('')

  const laad = useCallback(async () => {
    try { setD(await API.get<Detail>(`?id=${id}`)); setMislukt(false) } catch (e) { toast.error(e instanceof Error ? e.message : 'Laden mislukt'); setMislukt(true) }
  }, [id])
  useEffect(() => { void laad() }, [laad])

  /** Geeft terug of het gelukt is: weigert de server, dan blijft de getypte reden staan en ga je nergens heen. */
  const doe = async (actie: string, extra: Record<string, unknown> = {}, melding?: string) => {
    setBezig(actie)
    try { await API.post({ actie, id, ...extra }); if (melding) toast.success(melding); await laad(); return true } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); return false } finally { setBezig(null) }
  }
  const wijzig = (velden: Record<string, unknown>) => doe('wijzig', velden)

  if (!d && mislukt) return <LaadFout opnieuw={laad} />
  if (!d) return <div className="card-base flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const { wo } = d
  const mensen = d.mensen.map((m) => m.info).filter(Boolean) as Mens[]
  const stand = standVan(wo, d.taken, d.uren.reduce((s, u) => s + u.minuten, 0))
  const mag = magAanpassen && !wo.verwijderd_op

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start gap-3 flex-wrap">
        <Link href="/admin/werkopdrachten" prefetch={false} className="btn-secondary !px-2" aria-label="Terug naar werkopdrachten"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="flex-1 min-w-0">
          {mag ? (
            <Vak className="w-full bg-transparent text-xl sm:text-2xl font-semibold outline-none border-b border-transparent focus:border-gray-300" waarde={wo.titel} maxLength={200}
              onBewaar={(v) => !!v.trim() && wijzig({ titel: v })} />
          ) : <h1 className="text-xl sm:text-2xl font-semibold">{wo.titel}</h1>}
          <div className="mt-1 flex items-center gap-2 flex-wrap text-sm text-gray-500">
            <StatusLabel status={wo.status} />
            {wo.prioriteit !== 'normaal' && <span className={`status-badge ${PRIORITEIT[wo.prioriteit]?.kleur}`}>{PRIORITEIT[wo.prioriteit]?.label}</span>}
            {d.klant && <span>{d.klant}</span>}
            {wo.deadline_op && <span className={stand.teLaat ? 'text-red-600 font-medium' : ''}>{deadlineTekst(wo.deadline_op)} · {datumUur(wo.deadline_op)}</span>}
            {wo.verwijderd_op && <span className="status-badge bg-gray-100 text-gray-600">In het archief</span>}
          </div>
        </div>
        {mag && (
          <div className="flex flex-wrap gap-2">
            {wo.status === 'concept' && <button type="button" className="btn-primary text-sm" disabled={!!bezig || !d.mensen.length} title={!d.mensen.length ? 'Kies eerst wie de opdracht krijgt' : undefined} onClick={() => void doe('aanbieden', {}, 'Aangeboden aan de medewerker.')}>{bezig === 'aanbieden' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Aanbieden</button>}
            {wo.status === 'opgeleverd' && <button type="button" className="btn-primary text-sm" disabled={!!bezig} onClick={() => void doe('goedkeuren', {}, 'Goedgekeurd en afgerond.')}><Check className="h-4 w-4" />Goedkeuren</button>}
            {wo.status !== 'afgerond' && wo.status !== 'geannuleerd' && <button type="button" className="btn-secondary text-sm" disabled={!!bezig} onClick={async () => { if ((await zekerWeten('Deze werkopdracht annuleren? De medewerker krijgt een melding.'))) void doe('annuleren', {}, 'Geannuleerd.') }}><Ban className="h-4 w-4" />Annuleren</button>}
            <button type="button" className="btn-secondary text-sm" disabled={!!bezig} onClick={() => void doe('archiveer', { terug: !!wo.verwijderd_op }, wo.verwijderd_op ? 'Teruggezet.' : 'Naar het archief.').then((ok) => { if (ok && !wo.verwijderd_op) router.push('/admin/werkopdrachten') })}>{wo.verwijderd_op ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}{wo.verwijderd_op ? 'Terugzetten' : 'Archiveren'}</button>
          </div>
        )}
      </div>

      {wo.status === 'opgeleverd' && mag && (
        <div className="card-base border-violet-200 bg-violet-50/40 space-y-3">
          <div className="font-semibold text-sm">Opgeleverd door {wo.opgeleverd_door ?? 'de medewerker'} · {datumUur(wo.opgeleverd_op)}</div>
          {wo.oplever_notitie && <p className="text-sm whitespace-pre-wrap">{wo.oplever_notitie}</p>}
          <div className="flex flex-col sm:flex-row gap-2">
            <input className="input-base text-sm flex-1" placeholder="Nog niet goed? Zeg wat er nog moet gebeuren…" value={reden} onChange={(e) => setReden(e.target.value)} />
            <button type="button" className="btn-secondary text-sm" disabled={!!bezig || reden.trim().length < 5} onClick={() => void doe('terugsturen', { reden }, 'Teruggestuurd naar de medewerker.').then((ok) => { if (ok) setReden('') })}><RotateCcw className="h-4 w-4" />Terugsturen</button>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5 min-w-0">
          <section className="card-base space-y-4">
            <h2 className="font-semibold">Briefing</h2>
            <Briefing woId={id} json={wo.briefing_json} tekst={wo.briefing} mag={mag} onBewaar={(json, _tekst, gezien) => API.post({ actie: 'wijzig', id, briefing_json: json, briefing_gezien: gezien })} />
            <div className="grid gap-4 md:grid-cols-2">
              <TekstVeld label="Doel" hint="Waarom doen we dit, voor wie?" waarde={wo.doel} mag={mag} onBewaar={(v) => wijzig({ doel: v })} />
              <TekstVeld label="Wat leveren ze op?" hint="Bestanden, formaten, aantallen" waarde={wo.deliverables} mag={mag} onBewaar={(v) => wijzig({ deliverables: v })} />
            </div>
            <TekstVeld label="Werkwijze" hint="Hoe pakken ze het aan, waarop letten, wie contacteren" waarde={wo.werkwijze} mag={mag} onBewaar={(v) => wijzig({ werkwijze: v })} />
            {(mag || (wo.links ?? []).length > 0) && (
              <div className="space-y-2">
                <div className="label-mono text-[11px] text-gray-500">Links</div>
                <LinkLijst links={wo.links ?? []} onWeg={mag ? (url) => void doe('links', { links: (wo.links ?? []).filter((l) => l.url !== url), gezien: wo.links ?? [] }) : undefined} />
                {mag && <LinkInvoer bezig={bezig === 'links'} onToevoegen={(l) => doe('links', { links: [...(wo.links ?? []), l], gezien: wo.links ?? [] }, 'Link toegevoegd.')} />}
              </div>
            )}
          </section>

          <section className="card-base space-y-3">
            <div className="flex items-center gap-2"><h2 className="font-semibold flex-1">Fases</h2>{stand.taken > 0 && <span className="text-xs text-gray-500">{stand.procent}% van de taken klaar</span>}</div>
            {stand.taken > 0 && <Balk procent={stand.procent} />}
            <Fases woId={id} api={API} fases={d.fases} taken={d.taken} team={mag} onVeranderd={laad} />
          </section>

          <section className="card-base space-y-3" id="tussentijds">
            <h2 className="font-semibold inline-flex items-center gap-2"><MessagesSquare className="h-4 w-4" />Tussentijds werk en feedback</h2>
            <Updates woId={id} api={API} updates={d.updates ?? []} bestanden={d.bestanden} fases={d.fases} team magPlaatsen={mag && wo.status !== 'afgerond' && wo.status !== 'geannuleerd'} onVeranderd={laad} />
          </section>

          <section className="card-base space-y-3">
            <h2 className="font-semibold inline-flex items-center gap-2"><KanbanSquare className="h-4 w-4" />Taken</h2>
            <TakenBord woId={id} api={API} taken={d.taken} fases={d.fases} mensen={mensen} team={mag} nakijken={false} magWerken={mag} onVeranderd={laad} />
          </section>

          <section className="card-base space-y-3">
            <h2 className="font-semibold">Bestanden</h2>
            <Bestanden woId={id} api={API} bestanden={d.bestanden} team magOpladen={mag} onVeranderd={laad} />
          </section>
        </div>

        <aside className="space-y-5 min-w-0">
          <section className="card-base space-y-3">
            <h2 className="font-semibold">Gegevens</h2>
            <dl className="space-y-2 text-sm">
              {d.project && (
                <Rij label="Projectkaart"><PaginaLink href={`/admin/opdrachten?opdracht=${d.project.id}`} prefetch={false} className="group inline-flex items-center gap-1" klik="is-link hover:underline">{d.project.titel}<ExternalLink className="h-3 w-3 hidden group-[.is-link]:inline" /></PaginaLink></Rij>
              )}
              {d.contract && (
                <Rij label="Contract"><PaginaLink href={`/admin/contracts/${d.contract.id}`} prefetch={false} className="inline-flex items-center gap-1" klik="hover:underline"><FileSignature className="h-3.5 w-3.5" />{d.contract.titel}</PaginaLink><span className="ml-1 text-xs text-gray-500">{d.contract.getekend ? 'getekend' : d.contract.status}</span></Rij>
              )}
              {!d.project && !d.contract && <p className="text-xs text-gray-500">Niet gekoppeld aan een projectkaart of contract.</p>}
              <p className="text-[11px] text-gray-500">De medewerker ziet het contract en de bedragen niet.</p>
            </dl>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-gray-600">Start<Vak type="date" className="input-base mt-1 !py-1.5 text-sm" waarde={wo.start_op ?? ''} disabled={!mag} onBewaar={(v) => wijzig({ start_op: v || null })} /></label>
              <label className="text-xs text-gray-600">Geschatte uren<Vak inputMode="decimal" className="input-base mt-1 !py-1.5 text-sm" waarde={String(wo.geschatte_uren ?? '')} disabled={!mag} onBewaar={(v) => wijzig({ geschatte_uren: v.trim() || null })} /></label>
              {/* Dag en uur apart: het vak dat je niet aanraakte, toont daarna wat een collega er intussen koos. */}
              <label className="text-xs text-gray-600">Deadline<Vak key={dagVan(wo.deadline_op)} type="date" className="input-base mt-1 !py-1.5 text-sm" waarde={dagVan(wo.deadline_op)} disabled={!mag} onBewaar={(dag) => wijzig({ deadline_dag: dag || null })} /></label>
              <label className="text-xs text-gray-600">Om<Vak key={uurVan(wo.deadline_op)} type="time" className="input-base mt-1 !py-1.5 text-sm" waarde={uurVan(wo.deadline_op)} disabled={!mag || !wo.deadline_op} onBewaar={(uur) => !!wo.deadline_op && wijzig({ deadline_uur: uur || '17:00' })} /></label>
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {(['laag', 'normaal', 'hoog', 'dringend'] as const).map((p) => <button key={p} type="button" disabled={!mag} onClick={() => void wijzig({ prioriteit: p })} className={`rounded-full px-2.5 py-0.5 text-xs border capitalize ${wo.prioriteit === p ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{p}</button>)}
            </div>
            {wo.aangemaakt_door && <p className="text-[11px] text-gray-400">Gemaakt door {wo.aangemaakt_door}</p>}
          </section>

          <section className="card-base space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold flex-1">Wie</h2>
              {mag && <button type="button" className="text-xs text-gray-600 hover:text-black inline-flex items-center gap-1" onClick={() => setMensenOpen((x) => !x)}><UserPlus className="h-3.5 w-3.5" />Aanpassen</button>}
            </div>
            {d.mensen.length === 0 && <p className="text-sm text-gray-500">Nog niemand.</p>}
            <ul className="space-y-2">
              {d.mensen.map((m) => (
                <li key={m.personeel_id} className="flex items-start gap-2.5">
                  <Gezicht mens={m.info} maat={30} ring={MENS_RING[m.status]} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{m.info?.voornaam} {m.info?.achternaam ?? ''}</div>
                    <div className={`text-xs ${m.status === 'geweigerd' ? 'text-red-600' : m.status === 'aangeboden' ? 'text-amber-700' : 'text-green-700'}`}>{wo.status === 'concept' ? 'Nog niet aangeboden' : MENS_LABEL[m.status]}{m.beslist_op ? ` · ${datumUur(m.beslist_op)}` : ''}</div>
                    {m.reden && <div className="text-xs text-gray-600 mt-0.5">"{m.reden}"</div>}
                  </div>
                </li>
              ))}
            </ul>
            {mensenOpen && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
                {d.medewerkers.map((m) => {
                  const aan = d.mensen.some((x) => x.personeel_id === m.id)
                  return (
                    <button key={m.id} type="button" disabled={!!bezig} onClick={() => void doe('mensen', { personeel_ids: aan ? d.mensen.map((x) => x.personeel_id).filter((x) => x !== m.id) : [...d.mensen.map((x) => x.personeel_id), m.id], gezien: d.mensen.map((x) => x.personeel_id) })}
                      className={`inline-flex items-center gap-1.5 rounded-full border pl-1 pr-2.5 py-0.5 text-xs ${aan ? 'border-black bg-black text-white' : 'border-gray-200 text-gray-700'}`}>
                      <Gezicht mens={m} maat={20} />{m.voornaam}
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="card-base space-y-3">
            <h2 className="font-semibold">Uren</h2>
            <Uren woId={id} api={API} uren={d.uren} taken={d.taken} mensen={mensen} team magNoteren={false} geschat={wo.geschatte_uren} onVeranderd={laad} />
          </section>

          <section className="card-base space-y-3">
            <h2 className="font-semibold">Berichten en tijdlijn</h2>
            <Tijdlijn woId={id} api={API} events={d.events} team={mag} onVeranderd={laad} />
          </section>

          {mag && (
            <section className="card-base space-y-2">
              <TekstVeld label="Interne notitie" hint="Enkel voor het team, nooit voor de medewerker" waarde={wo.interne_notitie} mag onBewaar={(v) => wijzig({ interne_notitie: v ?? '' })} />
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}

function Rij({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex gap-2"><dt className="w-24 shrink-0 text-gray-500">{label}</dt><dd className="min-w-0 flex-1">{children}</dd></div>
}

/**
 * Een veld dat bewaart als je het verlaat: enkel als jij er iets in veranderde, niet omdat een collega het intussen
 * aanpaste. Mislukt het, dan probeert de volgende keer opnieuw.
 */
function useBekend<V extends HTMLInputElement | HTMLTextAreaElement>(waarde: string) {
  const veld = useRef<V>(null), bekend = useRef(waarde)
  // Na het herladen blijft staan wat er in stond; enkel een veld dat leeg was, toont vanzelf wat een collega invulde.
  useEffect(() => { if (veld.current?.value === waarde) bekend.current = waarde }, [waarde])
  return { veld, bekend }
}

function Vak({ waarde, onBewaar, ...rest }: { waarde: string; onBewaar: (v: string) => false | Promise<boolean> } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'defaultValue' | 'onBlur'>) {
  const { veld, bekend } = useBekend<HTMLInputElement>(waarde)
  return <input {...rest} ref={veld} defaultValue={waarde} onBlur={async (e) => { const v = e.target.value; if (v !== bekend.current && await onBewaar(v)) bekend.current = v }} />
}

function TekstVeld({ label, hint, waarde, mag, onBewaar }: { label: string; hint?: string; waarde: string | null; mag: boolean; onBewaar: (v: string | null) => Promise<boolean> }) {
  const { veld, bekend } = useBekend<HTMLTextAreaElement>(waarde ?? '')
  if (!mag) return waarde ? <div><div className="label-mono text-[11px] text-gray-500 mb-1">{label}</div><p className="text-sm whitespace-pre-wrap">{waarde}</p></div> : null
  return (
    <label className="block">
      <span className="label-mono text-[11px] text-gray-500">{label}</span>
      <textarea ref={veld} className="input-base mt-1 min-h-[70px] text-sm" placeholder={hint} defaultValue={waarde ?? ''} maxLength={8000}
        onBlur={async (e) => { const v = e.target.value.trim(); if (v !== bekend.current && await onBewaar(v || null)) bekend.current = v }} />
    </label>
  )
}
