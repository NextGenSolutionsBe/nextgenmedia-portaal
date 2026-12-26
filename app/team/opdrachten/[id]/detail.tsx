'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { ArrowLeft, Check, Loader2, PackageCheck, X } from 'lucide-react'
import { deadlineTekst, standVan, type WoStatus } from '@/lib/werkopdrachten/model'
import { Balk, Gezicht, MENS_RING, StatusLabel, datumUur, maakApi, type Bestand, type Fase, type Gebeurtenis, type Link as WoLink, type Mens, type MensOp, type Taak, type Update, type Uur } from '@/components/werkopdrachten/gedeeld'
import { LinkLijst } from '@/components/werkopdrachten/links'
import { Updates } from '@/components/werkopdrachten/updates'
import { TakenBord } from '@/components/werkopdrachten/taken-bord'
import { Bestanden } from '@/components/werkopdrachten/bestanden'
import { Fases, Uren, Tijdlijn } from '@/components/werkopdrachten/onderdelen'
import { Briefing } from '@/components/werkopdrachten/briefing'

const API = maakApi('/api/team/werkopdrachten')

type Detail = {
  wo: { id: string; titel: string; status: WoStatus; prioriteit: string; briefing: string | null; briefing_json: unknown; doel: string | null; deliverables: string | null; werkwijze: string | null; start_op: string | null; deadline_op: string | null; geschatte_uren: number | null; verantwoordelijke: string | null; opgeleverd_op: string | null; oplever_notitie: string | null; links?: WoLink[] }
  klant: string | null
  mensen: MensOp[]
  ik: { personeel_id: string; status: MensOp['status'] }
  fases: Fase[]; taken: Taak[]; bestanden: Bestand[]; uren: Uur[]; events: Gebeurtenis[]; updates?: Update[]
  totaalMinuten: number; nakijken: boolean
}

/** Een opdracht voor de medewerker: briefing, taken, bestanden, uren en opleveren. Nooit bedragen. */
export function MijnOpdracht({ id }: { id: string }) {
  const [d, setD] = useState<Detail | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [weigeren, setWeigeren] = useState(false)
  const [reden, setReden] = useState('')
  const [opleveren, setOpleveren] = useState(false)
  const [notitie, setNotitie] = useState('')

  const laad = useCallback(async () => {
    try { setD(await API.get<Detail>(`?id=${id}`)); setFout(null) } catch (e) { setFout(e instanceof Error ? e.message : 'Laden mislukt') }
  }, [id])
  useEffect(() => { void laad() }, [laad])

  const doe = async (actie: string, extra: Record<string, unknown>, melding: string) => {
    setBezig(actie)
    try { await API.post({ actie, id, ...extra }); toast.success(melding); setWeigeren(false); setOpleveren(false); await laad() } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  if (fout) return <div className="space-y-3"><Link href="/team/opdrachten" className="text-sm text-gray-600 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Opdrachten</Link><p className="card-base text-sm text-gray-600">{fout}</p></div>
  if (!d) return <div className="flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-gray-400" /></div>
  const { wo, ik } = d
  const geaccepteerd = ik.status === 'geaccepteerd'
  const open = wo.status === 'bezig' || wo.status === 'aangeboden'
  const magWerken = geaccepteerd && open
  const stand = standVan(wo, d.taken, d.totaalMinuten)
  const mensen = d.mensen.map((m) => m.info).filter(Boolean) as Mens[]
  const openTaken = d.taken.filter((t) => t.status !== 'klaar' && (!t.personeel_id || t.personeel_id === ik.personeel_id)).length

  return (
    <div className="space-y-4">
      <Link href="/team/opdrachten" prefetch={false} className="text-sm text-gray-600 inline-flex items-center gap-1"><ArrowLeft className="h-4 w-4" />Opdrachten</Link>
      <div>
        <h1 className="text-xl font-semibold leading-snug">{wo.titel}</h1>
        <div className="mt-1.5 flex items-center gap-2 flex-wrap text-sm text-gray-500">
          <StatusLabel status={wo.status} />
          {d.klant && <span>{d.klant}</span>}
          {wo.deadline_op && <span className={stand.teLaat ? 'text-red-600 font-medium' : ''}>{deadlineTekst(wo.deadline_op)} · {datumUur(wo.deadline_op)}</span>}
        </div>
        {d.mensen.length > 1 && (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-gray-500">
            <span>Samen met</span>
            {d.mensen.filter((m) => m.personeel_id !== ik.personeel_id).map((m) => <Gezicht key={m.personeel_id} mens={m.info} maat={22} ring={MENS_RING[m.status]} />)}
          </div>
        )}
      </div>

      {ik.status === 'aangeboden' && open && (
        <div className="card-base border-amber-200 bg-amber-50/40 space-y-3">
          <p className="text-sm">Lees de briefing hieronder en laat weten of je deze opdracht doet.</p>
          {!weigeren ? (
            <div className="flex gap-2">
              <button type="button" className="btn-primary flex-1 justify-center" disabled={!!bezig} onClick={() => void doe('accepteren', {}, 'Geaccepteerd. Veel succes!')}>{bezig === 'accepteren' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Accepteren</button>
              <button type="button" className="btn-secondary flex-1 justify-center" onClick={() => setWeigeren(true)}><X className="h-4 w-4" />Weigeren</button>
            </div>
          ) : (
            <div className="space-y-2">
              <textarea className="input-base min-h-[80px]" placeholder="Waarom kan je ze niet doen?" value={reden} onChange={(e) => setReden(e.target.value)} autoFocus />
              <div className="flex gap-2 justify-end">
                <button type="button" className="btn-secondary" onClick={() => setWeigeren(false)}>Annuleren</button>
                <button type="button" className="btn-danger" disabled={!!bezig || reden.trim().length < 5} onClick={() => void doe('weigeren', { reden }, 'Geweigerd. Het team krijgt je reden.')}>Weigeren</button>
              </div>
            </div>
          )}
        </div>
      )}
      {ik.status === 'geweigerd' && <div className="card-base text-sm text-gray-600">Je weigerde deze opdracht.</div>}

      {wo.status === 'opgeleverd' && <div className="card-base border-violet-200 bg-violet-50/40 text-sm">Opgeleverd op {datumUur(wo.opgeleverd_op)}. Het team kijkt het na.</div>}

      <section className="card-base space-y-4">
        <h2 className="font-semibold">Briefing</h2>
        <Briefing woId={id} json={wo.briefing_json} tekst={wo.briefing} mag={false} />
        {wo.doel && <Blok label="Doel" tekst={wo.doel} />}
        {wo.deliverables && <Blok label="Wat lever je op?" tekst={wo.deliverables} />}
        {wo.werkwijze && <Blok label="Werkwijze" tekst={wo.werkwijze} />}
        {(wo.links ?? []).length > 0 && <div className="space-y-1.5"><div className="label-mono text-[11px] text-gray-500">Links</div><LinkLijst links={wo.links ?? []} /></div>}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
          {wo.start_op && <span>Start {new Date(`${wo.start_op}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long' })}</span>}
          {wo.geschatte_uren !== null && <span>Geschat {String(wo.geschatte_uren).replace('.', ',')} uur</span>}
          {wo.verantwoordelijke && <span>Vragen? {wo.verantwoordelijke}</span>}
        </div>
      </section>

      {d.fases.length > 0 && (
        <section className="card-base space-y-3">
          <div className="flex items-center gap-2"><h2 className="font-semibold flex-1">Fases</h2>{stand.taken > 0 && <span className="text-xs text-gray-500">{stand.procent}%</span>}</div>
          {stand.taken > 0 && <Balk procent={stand.procent} />}
          <Fases woId={id} api={API} fases={d.fases} taken={d.taken} team={false} onVeranderd={laad} />
        </section>
      )}

      {(geaccepteerd || (d.updates ?? []).length > 0) && (
        <section className="card-base space-y-3">
          <h2 className="font-semibold">Tussentijds werk en feedback</h2>
          <Updates woId={id} api={API} updates={d.updates ?? []} bestanden={d.bestanden} fases={d.fases} team={false} ikId={ik.personeel_id} magPlaatsen={magWerken} onVeranderd={laad} />
        </section>
      )}

      {(d.taken.length > 0 || magWerken) && (
        <section className="card-base space-y-3">
          <h2 className="font-semibold">Taken</h2>
          <TakenBord woId={id} api={API} taken={d.taken} fases={d.fases} mensen={mensen} team={false} ikId={ik.personeel_id} nakijken={d.nakijken} magWerken={magWerken} magWijzigen={geaccepteerd && wo.status !== 'afgerond'} onVeranderd={laad} />
        </section>
      )}

      <section className="card-base space-y-3">
        <h2 className="font-semibold">Bestanden</h2>
        <Bestanden woId={id} api={API} bestanden={d.bestanden} team={false} ikId={ik.personeel_id} magOpladen={geaccepteerd && wo.status !== 'afgerond'} onVeranderd={laad} />
      </section>

      {geaccepteerd && (
        <section className="card-base space-y-3">
          <h2 className="font-semibold">Mijn uren</h2>
          <Uren woId={id} api={API} uren={d.uren} taken={d.taken} mensen={mensen} team={false} ikId={ik.personeel_id} magNoteren={magWerken} magWeghalen={wo.status !== 'afgerond'} geschat={wo.geschatte_uren} onVeranderd={laad} />
        </section>
      )}

      <section className="card-base space-y-3">
        <h2 className="font-semibold">Berichten</h2>
        <Tijdlijn woId={id} api={API} events={d.events} team={false} onVeranderd={laad} />
      </section>

      {magWerken && wo.status === 'bezig' && (
        <section className="card-base space-y-3">
          {!opleveren ? (
            <button type="button" className="btn-primary w-full justify-center" onClick={() => setOpleveren(true)}><PackageCheck className="h-4 w-4" />Opleveren</button>
          ) : (
            <div className="space-y-2">
              <h2 className="font-semibold">Opleveren</h2>
              {openTaken > 0 && <p className="text-sm text-amber-800">Er {openTaken === 1 ? 'staat nog 1 taak' : `staan nog ${openTaken} taken`} open. Toch opleveren?</p>}
              <p className="text-xs text-gray-500">Laad je eindbestanden eerst op bij Bestanden. Het team krijgt een melding en kijkt het na.</p>
              <textarea className="input-base min-h-[80px]" placeholder="Wat lever je op, en is er iets dat we moeten weten?" value={notitie} onChange={(e) => setNotitie(e.target.value)} />
              <div className="flex gap-2 justify-end">
                <button type="button" className="btn-secondary" onClick={() => setOpleveren(false)}>Annuleren</button>
                <button type="button" className="btn-primary" disabled={!!bezig} onClick={() => void doe('opleveren', { notitie }, 'Opgeleverd. Dank je!')}>{bezig === 'opleveren' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}Opleveren</button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function Blok({ label, tekst }: { label: string; tekst: string }) {
  return <div><div className="label-mono text-[11px] text-gray-500 mb-1">{label}</div><p className="text-sm whitespace-pre-wrap">{tekst}</p></div>
}
