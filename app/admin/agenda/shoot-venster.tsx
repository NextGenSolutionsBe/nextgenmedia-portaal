'use client'

// Een shoot uit de Shoot planner, geopend in de agenda (3 dec 2026): zoals een
// meeting afvinken en zeggen wie erbij is. Al de rest (programma, locaties,
// shotlist, versturen) blijft in de Shoot planner.

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Aperture, Check, ExternalLink, ListTree, Loader2, ScrollText, Send, Users } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { AdresLink } from '@/components/admin/adres-invoer'
import type { Item } from '@/lib/agenda/model'
import type { Shoot } from '@/lib/shoots/model'
import { duurTekst, scriptStand, scriptTitel, spreekSeconden, type Opnames } from '@/lib/shoots/scripts'
import { VinkKnop, useScriptVinken } from '@/components/shoots/scripts'
import { actie, WieKiezer, focusRing, type BoomData } from './gedeeld'
import { KLAAR_STIJL } from './kalender'
import { LijstKeuze } from './extra'
import { moetVersturen, verstuurStand, verstuurZin } from '@/lib/shoots/verstuurd'
import { Laden } from '@/components/ui/laad-fout'
import { useLaatsteVraag } from '@/lib/laatste-vraag'

const tijd = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : '')
const dagTekst = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('nl-BE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Brussels' }) : '')

export function ShootVenster({ item, boom, onSluit, onKlaar, onVeranderd }: {
  item: Item; boom: BoomData; onSluit: () => void
  /** Afvinken of terug open, met Ongedaan maken (zelfde als in de kalender). */
  onKlaar: (i: Item) => Promise<void> | void
  onVeranderd: () => void
}) {
  const [shoot, setShoot] = useState<Shoot | null>(null)
  // Naar wie het shootplan al ging (8 dec 2026): nog niet = een duidelijke regel met Versturen.
  const [verzondenNaar, setVerzondenNaar] = useState<string[] | null>(null)
  const [wie, setWie] = useState<string[]>(item.toegewezen)
  const [bezig, setBezig] = useState(false)
  // De lijst in de agenda (3 dec 2026): de shoot krijgt de kleur van die lijst.
  const [lijst, setLijst] = useState<string | null>(item.lijst_id)
  const [lijstBezig, setLijstBezig] = useState(false)
  const [opnames, setOpnames] = useState<Opnames>({})
  const scriptVink = useScriptVinken(item.id, opnames, setOpnames, (m) => toast.error(m))
  const mag = !!boom.shootAanpassen
  const klaar = item.status === 'klaar'

  const [mislukt, setMislukt] = useState(false)
  const vraag = useLaatsteVraag()
  const laad = useCallback(async () => {
    const geldt = vraag()
    setMislukt(false)
    try {
      const r = await fetch(`/api/admin/shoots/${item.id}`, { cache: 'no-store' })
      if (!r.ok) throw new Error()
      const j = await r.json()
      if (!geldt()) return
      setShoot(j.shoot as Shoot); setOpnames((j.shoot as Shoot).opnames ?? {}); setVerzondenNaar(((j.verzonden ?? []) as { email: string | null }[]).map((v) => v.email ?? '').filter(Boolean))
    } catch { if (geldt()) setMislukt(true) }
  }, [item.id, vraag])
  useEffect(() => { void laad() }, [laad])
  useEffect(() => { setWie(item.toegewezen) }, [item.toegewezen])
  useEffect(() => { setLijst(item.lijst_id) }, [item.lijst_id])

  // Teamleden staan in de kiezer; wie geen teamlid is (klant, contact ter plaatse) blijft gewoon staan.
  const teamAdressen = new Set(boom.personen.map((p) => (p.email ?? '').toLowerCase()).filter(Boolean))
  const anderen = (shoot?.betrokkenen ?? []).filter((b) => !b.email || !teamAdressen.has(b.email.toLowerCase()))

  const wissel = async (p: string) => {
    if (!mag || bezig) return
    const vorig = wie
    const nieuw = wie.includes(p) ? wie.filter((x) => x !== p) : [...wie, p]
    setWie(nieuw); setBezig(true)
    try {
      const r = await actie<{ ok: true; zonderAdres?: string[] }>({ actie: 'shoot.wie', id: item.id, toegewezen: nieuw, gezien: vorig })
      if (r.zonderAdres?.length) {
        toast.error(`${r.zonderAdres.join(', ')} heeft geen e-mailadres in de agenda en kan niet op de shoot.`)
        setWie(nieuw.filter((x) => !r.zonderAdres?.includes(boom.personen.find((q) => q.id === x)?.naam ?? '')))
      }
      onVeranderd()
    } catch (e) { setWie(vorig); toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
    setBezig(false)
  }

  const kiesLijst = async (l: string | null) => {
    if (!mag || lijstBezig || l === lijst) return
    const vorig = lijst
    setLijst(l); setLijstBezig(true)
    try { await actie({ actie: 'shoot.lijst', id: item.id, lijst_id: l }); onVeranderd() } catch (e) { setLijst(vorig); toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
    setLijstBezig(false)
  }

  const wanneer = item.heel_dag ? dagTekst(item.eind_op) : `${dagTekst(item.start_op)} · ${tijd(item.start_op)}–${tijd(item.eind_op)}`
  const klant = item.client_id ? boom.klanten.find((k) => k.id === item.client_id)?.naam ?? shoot?.klant ?? null : shoot?.klant ?? null
  const locaties = shoot?.locaties?.length ? shoot.locaties : item.locatie ? [{ id: 'l', naam: '', adres: item.locatie, contact: '', telefoon: '', notitie: '' }] : []

  return (
    <Modal onSluit={onSluit}
      titel={<span className="inline-flex items-center gap-2"><Aperture className="h-4 w-4 shrink-0" />{item.titel}</span>}
      sub={<span className="first-letter:uppercase">{[wanneer, klant].filter(Boolean).join(' · ')}</span>}
      voet={<a href={`/admin/shoots/${item.id}?terug=agenda`} className="btn-secondary inline-flex items-center gap-1.5"><ExternalLink className="h-4 w-4" />Openen in Shoot planner</a>}>
      <div className="flex flex-wrap items-center gap-2">
        {klaar ? (
          <>
            <span className="inline-flex items-center gap-1.5 h-10 rounded-xl px-3.5 text-sm font-semibold text-[color:var(--klaar-tekst)] border-l-[3px] border-l-[#4caf73]" style={{ backgroundImage: KLAAR_STIJL.backgroundImage }}><Check className="h-4 w-4" />Completed</span>
            {mag && <button type="button" onClick={() => onKlaar(item)} className={`h-10 rounded-xl px-3 text-sm text-gray-600 hover:bg-gray-100 ${focusRing}`}>Terug open</button>}
          </>
        ) : (
          <button type="button" disabled={!mag} onClick={() => onKlaar(item)}
            className={`inline-flex items-center gap-1.5 h-10 rounded-xl px-4 text-sm font-semibold text-white bg-[#2f8a55] hover:bg-[#287a4a] disabled:opacity-40 ${focusRing}`}>
            <Check className="h-4 w-4" />Complete
          </button>
        )}
        {!mag && <span className="text-xs text-gray-500">Enkel wie shoots mag aanpassen, kan afvinken.</span>}
      </div>
      {shoot && verzondenNaar && (() => {
        const st = verstuurStand(shoot, verzondenNaar, new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }))
        return moetVersturen(st) ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 flex items-center gap-2.5 flex-wrap" role="status">
            <Send className="h-4 w-4 text-amber-800 shrink-0" aria-hidden />
            <span className="text-sm font-medium text-amber-950 flex-1 min-w-[12rem]">{verstuurZin(st)}</span>
            <a href={`/admin/shoots/${item.id}?terug=agenda&versturen=1`} className="btn-primary text-sm">Shootplan versturen</a>
          </div>
        ) : null
      })()}
      {klaar && item.afgerond_op && (
        <p className="text-xs text-gray-500">Completed{item.afgerond_door ? ` door ${item.afgerond_door}` : ''} op {new Date(item.afgerond_op).toLocaleString('nl-BE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Brussels' })}</p>
      )}

      <div>
        <div className="label-mono mb-2 flex items-center gap-1.5"><Users className="h-3.5 w-3.5" />Wie is erbij{bezig && <Loader2 className="h-3 w-3 animate-spin" />}</div>
        <WieKiezer boom={boom} gekozen={wie} onWissel={wissel} disabled={!mag} />
        {anderen.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-sm text-gray-700">
            {anderen.map((b) => <li key={b.id}>{b.naam || b.email}{b.rol ? <span className="text-gray-500"> · {b.rol}</span> : null}</li>)}
          </ul>
        )}
        <p className="mt-1.5 text-[11px] text-gray-400">Er vertrekt geen mail. Het plan versturen doe je in de Shoot planner.</p>
      </div>

      <div>
        <div className="label-mono mb-2 flex items-center gap-1.5"><ListTree className="h-3.5 w-3.5" />Lijst in de agenda{lijstBezig && <Loader2 className="h-3 w-3 animate-spin" />}</div>
        {mag ? <LijstKeuze boom={boom} lijst={lijst} onKies={(l) => void kiesLijst(l)} leeg="Nog geen lijst. Kies er een, dan krijgt de shoot haar kleur." />
          : <p className="text-sm text-gray-700">{lijst ? boom.lijsten.find((l) => l.id === lijst)?.naam ?? 'Lijst' : 'Geen lijst'}</p>}
      </div>

      {!!shoot?.scripts?.length && (
        <div>
          <div className="label-mono mb-2 flex items-center gap-1.5"><ScrollText className="h-3.5 w-3.5" />Scripts · {scriptStand(shoot.scripts, opnames).opgenomen} van {shoot.scripts.length} opgenomen</div>
          <ul className="space-y-1">
            {shoot.scripts.map((sc, i) => (
              <li key={sc.id} className="flex items-center gap-2.5">
                <VinkKnop compact aan={!!opnames[sc.id]} bezig={scriptVink.bezig === sc.id} disabled={!mag} onKlik={() => void scriptVink.vink(sc.id)} />
                <span className={`text-sm flex-1 min-w-0 truncate ${opnames[sc.id] ? 'text-gray-500' : 'text-gray-900'}`}>{scriptTitel(sc, i)}</span>
                <span className="text-[11px] text-gray-500 shrink-0">{duurTekst(spreekSeconden(sc.tekst))}</span>
              </li>
            ))}
          </ul>
          <a href={`/admin/shoots/${item.id}?terug=agenda#scripts`} className="mt-1.5 inline-block text-xs text-gray-600 hover:underline">Scripts lezen</a>
        </div>
      )}

      {locaties.length > 0 && (
        <div>
          <div className="label-mono mb-1.5">Waar</div>
          <ul className="space-y-1 text-sm text-gray-700">
            {locaties.map((l) => (
              <li key={l.id}>{l.naam && <span className="font-medium">{l.naam} </span>}{l.adres ? <AdresLink adres={l.adres} className="text-gray-600" /> : null}</li>
            ))}
          </ul>
        </div>
      )}
      {!shoot && <Laden klein mislukt={mislukt} opnieuw={laad} />}
    </Modal>
  )
}
