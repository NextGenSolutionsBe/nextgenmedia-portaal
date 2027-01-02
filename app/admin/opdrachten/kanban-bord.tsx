'use client'

import { useEffect, useRef, useState } from 'react'
import { NaarBody } from '@/components/admin/naar-body'
import { MessageSquare, Plus, MoreHorizontal, Check, FileSignature, AlertCircle, Send, Mail, ListPlus, X, Trash2, BellRing, User } from 'lucide-react'
import { ontbreektTekst } from '@/lib/opdrachten-keuze'
import { NieuweTaak } from '@/components/admin/clickup-taken'
import { offerteBevestigdLabel } from '@/lib/opdrachten-offerte-model'
import {
  KOLOMMEN, kolomVan, kaartKleur, projectNaam, projectOnderwerp, offerteViaLabel, dagenSinds, projectVerantwoordelijke, bedrijfVan,
  type KolomKey,
} from '@/lib/opdrachten-kanban'
import { formatEuro } from '@/lib/utils'
import { geopendTekst } from '@/lib/klant-geopend'
import { datumKort, type KaartOpdracht } from './types'
import { PersoonFoto } from '@/components/admin/persoon-foto'
import { opvolgRegel } from '@/lib/opdrachten-opvolgtaak'
import { onthoudKaart, vloei } from '@/lib/beweging'
import { RolCijfer } from '@/components/ui/rol-cijfer'

const PER_KOLOM = 30

/** Een rustige stip per fase in plaats van volle kleurvlakken. */
const FASE_STIP: Record<KolomKey, string> = {
  potentieel: 'bg-slate-400', offerte: 'bg-violet-500', geaccepteerd: 'bg-lime-500', contract: 'bg-blue-500', getekend: 'bg-teal-500',
  uitvoering: 'bg-amber-500', afgerond: 'bg-emerald-500', stopgezet: 'bg-rose-400',
}

/**
 * Het bord: acht smalle kolommen met compacte witte kaarten. Slepen met de
 * muis; op een touchscherm (en voor wie liever klikt) via het menu "…" op de
 * kaart. De kleur van de dienst is een stip, het bedrag staat rechts.
 */
export function KanbanBord({ kaarten, laden, onOpen, onVerplaats, onNieuw, onVerwijder, voor, opvolging, onVernieuw, zonderBedragen = false }: {
  /** Geen totalen per kolom (wie geen dealwaarden mag zien). */
  zonderBedragen?: boolean
  /** "Kaart verwijderen" in het menu van de kaart. */
  onVerwijder?: (o: KaartOpdracht) => void
  /** Na een taak via de kaart: het bord stil herladen (de notitie verschijnt). */
  onVernieuw?: () => void
  /** Een eigen kolom vooraan (Account-based marketing). */
  voor?: React.ReactNode
  /** Mail-opvolging per kaart (lib/mail-opvolging): wat er opgevolgd moet worden. */
  opvolging?: Record<string, { dringend: boolean; tekst: string; telt: boolean }>
  kaarten: KaartOpdracht[]
  laden: boolean
  onOpen: (o: KaartOpdracht) => void
  onVerplaats: (o: KaartOpdracht, doel: KolomKey) => void
  onNieuw: (kolom: KolomKey) => void
}) {
  const [sleepId, setSleepId] = useState<string | null>(null)
  const [doel, setDoel] = useState<KolomKey | null>(null)
  const [zichtbaar, setZichtbaar] = useState<Partial<Record<KolomKey, number>>>({})
  const [menuId, setMenuId] = useState<string | null>(null)
  const [taakVoor, setTaakVoor] = useState<KaartOpdracht | null>(null)

  useEffect(() => {
    if (!menuId) return
    const sluit = () => setMenuId(null)
    window.addEventListener('click', sluit)
    // Het menu zweeft boven de pagina: bij scrollen (bord of kolom) sluit het.
    window.addEventListener('scroll', sluit, true)
    window.addEventListener('resize', sluit)
    return () => {
      window.removeEventListener('click', sluit)
      window.removeEventListener('scroll', sluit, true)
      window.removeEventListener('resize', sluit)
    }
  }, [menuId])

  const drop = (e: React.DragEvent, k: KolomKey) => {
    e.preventDefault()
    const id = e.dataTransfer.getData('text/plain') || sleepId
    setDoel(null); setSleepId(null)
    const o = kaarten.find((x) => x.id === id)
    if (o && kolomVan(o.status) !== k) onVerplaats(o, k)
  }

  return (
    <>
    {taakVoor && <TaakVenster o={taakVoor} onSluit={() => setTaakVoor(null)} onKlaar={() => { setTaakVoor(null); onVernieuw?.() }} />}
    <div className="-mx-4 sm:mx-0 px-4 sm:px-0 flex gap-2.5 overflow-x-auto pb-3 snap-x snap-mandatory sm:snap-none overscroll-x-contain">
      {voor}
      {KOLOMMEN.map((kol) => {
        const lijst = kaarten.filter((o) => kolomVan(o.status) === kol.key)
        const waarde = lijst.reduce((t, o) => t + (o.waarde ?? 0), 0)
        const max = zichtbaar[kol.key] ?? PER_KOLOM
        const isDoel = doel === kol.key && sleepId !== null
        return (
          <section key={kol.key}
            className={`shrink-0 w-[85vw] max-w-[19rem] sm:w-[17.5rem] snap-start rounded-2xl flex flex-col max-h-[calc(100dvh-14rem)] min-h-[14rem] transition-colors ${isDoel ? 'bg-gray-200/70 ring-1 ring-gray-300' : 'bg-gray-100/70'}`}
            onDragOver={(e) => { if (!sleepId) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (doel !== kol.key) setDoel(kol.key) }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDoel((d) => (d === kol.key ? null : d)) }}
            onDrop={(e) => drop(e, kol.key)}>
            <header className="px-3 pt-2.5 pb-2 flex items-center justify-between gap-2" title={kol.uitleg}>
              <div className="flex items-center gap-2 min-w-0">
                <span className={`h-2 w-2 rounded-full shrink-0 ${FASE_STIP[kol.key]}`} />
                <span className="text-[13px] font-semibold text-gray-900 truncate">{kol.label}</span>
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-white text-[11px] font-semibold text-gray-700 inline-flex items-center justify-center tabular-nums"><RolCijfer tekst={String(lijst.length)} /></span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {!zonderBedragen && <span className={`text-xs tabular-nums ${waarde ? 'text-gray-600' : 'text-gray-500'}`} title="Waarde excl. btw"><RolCijfer tekst={formatEuro(waarde)} /></span>}
                {(kol.key === 'potentieel' || kol.key === 'offerte') && (
                  <button type="button" onClick={() => onNieuw(kol.key)} title={`Nieuwe kaart in ${kol.label}`} aria-label={`Nieuwe kaart in ${kol.label}`}
                    className="h-6 w-6 rounded-md flex items-center justify-center text-gray-500 hover:bg-white hover:text-black">
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </header>
            <div ref={vloei} className="flex-1 overflow-y-auto px-2 pb-2 space-y-2">
              {lijst.slice(0, max).map((o) => (
                <Kaart key={o.id} o={o} sleept={sleepId === o.id} menuOpen={menuId === o.id} opvolging={opvolging?.[o.id]}
                  onOpen={() => onOpen(o)}
                  onTaak={() => { setMenuId(null); setTaakVoor(o) }}
                  onMenu={() => setMenuId(menuId === o.id ? null : o.id)}
                  onKolom={(k) => { setMenuId(null); if (k !== kolomVan(o.status)) onVerplaats(o, k) }}
                  onVerwijder={onVerwijder ? () => { setMenuId(null); onVerwijder(o) } : undefined}
                  onDragStart={(e) => { e.dataTransfer.setData('text/plain', o.id); e.dataTransfer.effectAllowed = 'move'; setSleepId(o.id); setMenuId(null) }}
                  onDragEnd={() => { setSleepId(null); setDoel(null) }} />
              ))}
              {lijst.length > max && (
                <button type="button" onClick={() => setZichtbaar((z) => ({ ...z, [kol.key]: max + PER_KOLOM }))}
                  className="w-full text-xs text-gray-500 hover:text-black py-1.5">Meer tonen ({lijst.length - max})</button>
              )}
              {lijst.length === 0 && !laden && (
                <p className={`text-xs text-center py-6 rounded-lg border border-dashed ${isDoel ? 'border-gray-400 text-gray-700' : 'border-gray-300/70 text-gray-400'}`}>
                  {isDoel ? 'Loslaten om hierheen te verplaatsen' : 'Leeg'}
                </p>
              )}
            </div>
          </section>
        )
      })}
    </div>
    </>
  )
}

/**
 * Taak toevoegen vanaf de kaart: wat (standaard "Opvolgen"), op welke dag en
 * een notitie (typen of inspreken). Wordt een gewone ClickUp-taak bij deze
 * kaart, toegewezen aan de verantwoordelijke; de kaart krijgt een regel.
 */
function TaakVenster({ o, onSluit, onKlaar }: { o: KaartOpdracht; onSluit: () => void; onKlaar: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onSluit() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [onSluit])
  const naam = projectNaam(o.klant_naam, o.diensten, o.titel)
  const merk = (o.merk ?? bedrijfVan(null, o.diensten)) === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
  return (
    <div className="fixed inset-0 z-50 bg-black/30 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onSluit}>
      <div role="dialog" aria-modal="true" aria-label={`Taak voor ${naam}`} onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white shadow-xl p-4">
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-gray-900">Taak toevoegen</p>
            <p className="text-xs text-gray-500 truncate">{naam} · komt in de agenda</p>
          </div>
          <button type="button" onClick={onSluit} aria-label="Sluiten" className="h-8 w-8 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>
        <NieuweTaak basis={`/api/admin/opdrachten/${o.id}/taken`} waarbij="opdracht" standaardMerk={merk} klant={o.klant_naam ?? null}
          context={[o.klant_naam, o.titel, projectOnderwerp(o.diensten, null) || null].filter(Boolean).join(' · ') || null}
          kader={false} onSluit={onSluit} onKlaar={onKlaar} />
      </div>
    </div>
  )
}

function Kaart({ o, sleept, menuOpen, onOpen, onTaak, onMenu, onKolom, onVerwijder, onDragStart, onDragEnd, opvolging }: {
  onTaak: () => void
  onVerwijder?: () => void
  opvolging?: { dringend: boolean; tekst: string; telt: boolean }
  o: KaartOpdracht
  sleept: boolean
  menuOpen: boolean
  onOpen: () => void
  onMenu: () => void
  onKolom: (k: KolomKey) => void
  onDragStart: (e: React.DragEvent<HTMLElement>) => void
  onDragEnd: () => void
}) {
  const kleur = kaartKleur(o.diensten)
  const kolom = kolomVan(o.status)
  const dagen = dagenSinds(o.status_gewijzigd_op ?? o.created_at)
  const f = o.facturatie
  // Contractwaarde en wat er al gefactureerd is. Afgerond = de volledige waarde
  // is gefactureerd (dat is net waarom de kaart vanzelf naar Afgerond ging).
  const contractwaarde = f?.totaal ?? (o.waarde ?? null)
  const gefactureerd = f?.gefactureerd ?? 0
  const balk = contractwaarde ? Math.min(100, Math.round((gefactureerd / contractwaarde) * 100)) : (kolom === 'afgerond' && f?.volledig ? 100 : null)
  const facturatieZichtbaar = !!f && (kolom === 'getekend' || kolom === 'uitvoering' || kolom === 'afgerond') && (gefactureerd > 0 || contractwaarde !== null)
  const wie = projectVerantwoordelijke(o.verantwoordelijke)
  const notitie = o.laatste_notitie?.tekst?.replace(/\s+/g, ' ').trim() ?? ''
  const onderwerp = projectOnderwerp(o.diensten, o.titel)
  // Bedrijf als een zacht randje rond de kaart (30 nov 2026, in plaats van labels): blauw = Solutions, geel = Media.
  const bedrijf = bedrijfVan(o.merk, o.diensten)
  const rand = bedrijf === 'nextgensolutions' ? 'bg-[#9DBCF2]' : bedrijf === 'nextgenmedia' ? 'bg-[#E8CB62]' : 'bg-transparent'
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  // Het menu staat in <body> (anders knipt de kolom of het bord het af) en
  // hangt onder de knop, of erboven als er onderaan geen plaats is.
  const menuKnop = useRef<HTMLButtonElement>(null)
  const [plek, setPlek] = useState<{ top: number; right: number } | null>(null)
  useEffect(() => {
    if (!menuOpen || !menuKnop.current) { setPlek(null); return }
    const r = menuKnop.current.getBoundingClientRect()
    const hoogte = 330
    const top = r.bottom + 4 + hoogte > window.innerHeight ? Math.max(8, r.top - 4 - hoogte) : r.bottom + 4
    setPlek({ top, right: Math.max(8, window.innerWidth - r.right) })
  }, [menuOpen])
  // Een kaart uit de Pipeline van NextGenSolutions volgt de deal: daar staat hoe het voorstel ging.
  const waarschuwing = kolom === 'offerte' && !o.offerte_via && !o.ngs ? 'Hoe is de offerte gedeeld?' : kolom === 'contract' && !o.contract ? 'Nog geen contract gekoppeld' : null
  const taak = o.opvolgtaak ? opvolgRegel(o.opvolgtaak, new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })) : null

  // De kaart in drie lagen (9 dec 2026): wie en hoeveel, de volgende stap, en de rest rustig eronder.
  // Dezelfde gegevens als vroeger; enkel de volgorde en de vorm zijn anders.
  const naamVolledig = projectNaam(o.klant_naam, o.diensten, o.titel)
  const titelExtra = o.titel && o.klant_naam && o.diensten.length > 0 && o.titel.trim().toLowerCase() !== (onderwerp ?? '').trim().toLowerCase() ? o.titel : null
  const onderwerpRegel = [o.klant_naam && onderwerp ? onderwerp : null, titelExtra].filter(Boolean).join(' · ')
  const signalen: { key: string; toon: 'rood' | 'geel' | 'groen' | 'grijs' | 'zacht'; icoon: React.ReactNode; tekst: string; titel?: string }[] = []
  // Dubbele kaart (23 dec 2026): zelfde klant, bedrijf en dienst. Samenvoegen in het kaartvenster.
  if (o.dubbel?.length) signalen.push({ key: 'dubbel', toon: 'geel', icoon: <AlertCircle className="h-3 w-3 shrink-0" />, tekst: `Lijkt dubbel met "${o.dubbel[0].titel || 'een andere kaart'}"${o.dubbel.length > 1 ? ` en ${o.dubbel.length - 1} andere` : ''}`, titel: 'Zelfde klant, bedrijf en dienst. Open de kaart om ze samen te voegen.' })
  if (opvolging?.telt) signalen.push({ key: 'mail', toon: opvolging.dringend ? 'rood' : 'geel', icoon: <Mail className="h-3 w-3 shrink-0" />, tekst: opvolging.tekst, titel: opvolging.tekst })
  if (waarschuwing) signalen.push({ key: 'let', toon: 'geel', icoon: <AlertCircle className="h-3 w-3 shrink-0" />, tekst: waarschuwing })
  // Een kaart hoort altijd een klant met bedrijfsnaam, btw-nummer en adres te hebben (21 dec 2026).
  const ontbreekt = o.klant_ontbreekt ?? []
  if (ontbreekt.length) signalen.push({ key: 'klant', toon: 'geel', icoon: <AlertCircle className="h-3 w-3 shrink-0" />, tekst: ontbreekt.includes('klant') ? 'Nog geen klant gekoppeld' : `Klant: ${ontbreektTekst(ontbreekt)} ontbreekt` })
  if (offerteBevestigdLabel(o.offerte?.status, kolom)) signalen.push({ key: 'bevestigd', toon: 'groen', icoon: <Check className="h-3 w-3 shrink-0" />, tekst: 'Offerte bevestigd · contract aanmaken of in gang zetten' })
  if (o.voorstel) signalen.push({
    key: 'voorstel', toon: o.voorstel.klaar_op ? 'groen' : 'grijs', icoon: <FileSignature className="h-3 w-3 shrink-0" />,
    tekst: o.voorstel.klaar_op ? `Voorstel klaar (${o.voorstel.door.split(' ')[0]})` : `Voorstel: ${o.voorstel.door.split(' ')[0]}${o.voorstel.deadline ? ` · ${new Date(`${o.voorstel.deadline}T12:00:00`).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' })}` : ''}`,
  })
  if (o.offerte && (kolom === 'potentieel' || kolom === 'offerte' || kolom === 'geaccepteerd')) signalen.push({
    key: 'offerte', toon: o.offerte.status === 'geaccepteerd' ? 'groen' : o.offerte.klant_geopend_op ? 'grijs' : 'zacht', icoon: <Send className="h-3 w-3 shrink-0" />,
    tekst: o.offerte.status === 'geaccepteerd' ? `Bevestigd${o.offerte.geaccepteerd_op ? ` op ${datumKort(o.offerte.geaccepteerd_op)}` : ''}` : geopendTekst(o.offerte.klant_geopend_op) ?? 'Offerte nog niet geopend door de klant',
  })
  else if (kolom === 'offerte' && o.offerte_via) signalen.push({ key: 'via', toon: 'grijs', icoon: <Send className="h-3 w-3 shrink-0" />, tekst: `Offerte ${offerteViaLabel(o.offerte_via)?.toLowerCase()}${o.offerte_op ? ` · ${datumKort(o.offerte_op)}` : ''}` })
  if (o.contract && (kolom === 'contract' || kolom === 'getekend')) signalen.push({
    key: 'contract', toon: 'grijs', icoon: <FileSignature className="h-3 w-3 shrink-0" />,
    tekst: `${o.contract.label ?? o.contract.status}${kolom === 'contract' ? ` · ${geopendTekst(o.contract.klant_geopend_op) ?? 'nog niet geopend door de klant'}` : ''}`,
  })
  if (kolom === 'stopgezet' && o.stop_reden) signalen.push({ key: 'stop', toon: 'grijs', icoon: <X className="h-3 w-3 shrink-0" />, tekst: o.stop_reden })
  if (notitie) signalen.push({ key: 'notitie', toon: 'zacht', icoon: <MessageSquare className="h-3 w-3 shrink-0" />, tekst: notitie, titel: notitie })
  const zichtbaar = signalen.slice(0, 3)
  const meer = signalen.slice(3)
  const TOON: Record<string, string> = {
    rood: 'text-red-700', geel: 'text-amber-700', groen: 'text-emerald-700 font-medium', grijs: 'text-gray-600', zacht: 'text-gray-400',
  }

  return (
    <article
      data-kaart={o.id}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(e) => { onthoudKaart(e.currentTarget); onOpen() }}
      onKeyDown={(e) => { if (e.key === 'Enter') { onthoudKaart(e.currentTarget); onOpen() } }}
      tabIndex={0}
      className={`group relative rounded-xl border border-black/[0.07] hover:border-black/[0.16] bg-white pl-3.5 pr-3 py-2.5 cursor-pointer select-none shadow-[0_1px_2px_rgba(15,15,15,0.04)] transition focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 ${sleept ? 'opacity-40 m-sleept' : ''}`}>
      {/* Het bedrijf als streep links (blauw = Solutions, geel = Media), zoals vroeger het randje. */}
      <span aria-hidden title={bedrijf === 'nextgensolutions' ? 'NextGenSolutions' : bedrijf === 'nextgenmedia' ? 'NextGenMedia' : undefined}
        className={`absolute -left-px -top-px -bottom-px w-[4px] rounded-l-xl ${rand}`} />
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[13.5px] font-semibold text-gray-900 leading-snug truncate" title={naamVolledig}>
            {o.klant_naam || o.titel || 'Geen klant'}
          </p>
          {o.waarde !== null && o.waarde !== undefined && (
            <span className="text-[13px] font-semibold tabular-nums text-gray-900 shrink-0">{formatEuro(o.waarde)}</span>
          )}
        </div>
        {/* De klant (contactpersoon) duidelijk onder de bedrijfsnaam. */}
        {o.klant_contact && (
          <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-gray-700 leading-snug min-w-0" title={`Klant: ${o.klant_contact}`}>
            <User className="h-3 w-3 shrink-0 text-gray-500" /><span className="truncate">{o.klant_contact}</span>
          </p>
        )}
        {(onderwerpRegel || kleur.key) && (
          <p className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-gray-500 leading-snug min-w-0">
            <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: kleur.key ? kleur.rand : 'rgb(var(--c-gray-300))' }} title={kleur.label} />
            <span className="truncate">{onderwerpRegel || kleur.label}</span>
          </p>
        )}
        {/* De eerstvolgende opvolgtaak: de volgende stap, groot genoeg om niet te missen. */}
        {taak && (
          <p className={`mt-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-semibold ${taak.telaat ? 'bg-red-50 text-red-800 ring-1 ring-red-200' : taak.vandaag ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-gray-100 text-gray-800'}`} title={o.opvolgtaak?.omschrijving}>
            <BellRing className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{taak.tekst}</span>
          </p>
        )}
        {zichtbaar.length > 0 && (
          <ul className="mt-1.5 space-y-0.5">
            {zichtbaar.map((g) => (
              <li key={g.key} className={`flex items-center gap-1.5 text-[11.5px] leading-snug min-w-0 ${TOON[g.toon]}`} title={g.titel}>
                {g.icoon}<span className="truncate">{g.tekst}</span>
              </li>
            ))}
            {meer.length > 0 && (
              <li className="text-[11px] text-gray-400" title={meer.map((g) => g.tekst).join('\n')}>+{meer.length} meer in de kaart</li>
            )}
          </ul>
        )}
        {facturatieZichtbaar && (
          <div className="mt-2" title={f?.totaal ? `${formatEuro(f.gefactureerd)} van ${formatEuro(f.totaal)} gefactureerd` : undefined}>
            <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-gray-500">
              <span>Gefactureerd <b className="font-semibold text-gray-800">{formatEuro(gefactureerd)}</b></span>
              {contractwaarde !== null && <span>van {formatEuro(contractwaarde)}</span>}
            </div>
            {balk !== null && (
              <div className="mt-1 h-1 rounded-full bg-gray-100 overflow-hidden"><div className={`h-full rounded-full ${balk >= 100 ? 'bg-emerald-500' : 'bg-gray-800'}`} style={{ width: `${balk}%` }} /></div>
            )}
          </div>
        )}
        <div className="mt-2 pt-2 border-t border-black/[0.05] flex items-center gap-1.5 text-[11px] text-gray-500 min-w-0">
          {wie
            ? <span className="truncate flex items-center gap-1.5 text-gray-600"><PersoonFoto naam={wie} maat={18} />{wie}</span>
            : <span className="truncate text-amber-700">Geen verantwoordelijke</span>}
          <span className="ml-auto flex items-center gap-2 shrink-0">
            {!!o.notities_aantal && <span className="flex items-center gap-0.5"><MessageSquare className="h-3 w-3" />{o.notities_aantal}</span>}
            {dagen !== null && <span title="Zo lang in deze fase">{dagen === 0 ? 'vandaag' : `${dagen} d`}</span>}
          </span>
        </div>
      </div>
      <div className={`absolute right-1 bottom-1 sm:top-1 sm:bottom-auto flex items-center gap-0.5 rounded-lg sm:group-hover:bg-white sm:group-hover:shadow-[-8px_0_8px_rgb(var(--wit))] ${menuOpen ? 'sm:bg-white' : ''}`} onClick={stop}>
        <button type="button" onClick={onTaak} aria-label="Taak toevoegen" title="Taak toevoegen"
          className="h-6 w-6 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100">
          <ListPlus className="h-4 w-4" />
        </button>
        <button ref={menuKnop} type="button" onClick={onMenu} aria-label="Verplaatsen of verwijderen" title="Verplaatsen of verwijderen"
          className={`h-6 w-6 rounded-md flex items-center justify-center text-gray-400 hover:bg-gray-100 hover:text-gray-900 ${menuOpen ? 'bg-gray-100 text-gray-900' : 'sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'}`}>
          <MoreHorizontal className="h-4 w-4" />
        </button>
        {menuOpen && plek && (
          <NaarBody>
          <div onClick={stop} style={{ top: plek.top, right: plek.right }}
            className="fixed z-[60] w-52 rounded-xl border border-gray-200 bg-white text-gray-900 shadow-lg p-1">
            <p className="px-2 pt-1 pb-1 text-[11px] text-gray-500">Verplaats naar</p>
            {KOLOMMEN.map((k) => (
              <button key={k.key} type="button" onClick={() => onKolom(k.key)} disabled={k.key === kolom}
                className="w-full text-left text-[13px] px-2 py-1.5 rounded-md hover:bg-gray-100 disabled:opacity-50 flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${FASE_STIP[k.key]}`} />{k.label}
                {k.key === kolom && <Check className="h-3.5 w-3.5 ml-auto" />}
              </button>
            ))}
            {onVerwijder && <>
              <div className="my-1 border-t border-gray-100" />
              <button type="button" onClick={onVerwijder} className="w-full text-left text-[13px] px-2 py-1.5 rounded-md text-red-700 hover:bg-red-50 flex items-center gap-2">
                <Trash2 className="h-3.5 w-3.5" />Kaart verwijderen
              </button>
            </>}
          </div>
          </NaarBody>
        )}
      </div>
    </article>
  )
}
