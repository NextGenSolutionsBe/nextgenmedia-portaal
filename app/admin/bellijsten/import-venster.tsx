'use client'

import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Download, FileSpreadsheet, Loader2 } from 'lucide-react'
import { Modal } from '@/app/admin/materiaal/dialogen'
import { NaarBody } from '@/components/admin/naar-body'
import { BEL_KOLOMMEN, leadsUitTabel, leesCsv, leesUitkomst, voorbeeldBestand, type BelUitkomst, type KolomKeuze, type NieuweLead } from '@/lib/bellijsten/model'
import { nieuweSleutel } from '@/lib/deelstappen'
import { post, focusRing, type Lijst } from './gedeeld'
import { cn } from '@/lib/utils'

type Controle = { dubbels: { i: number; teksten: string[]; refs: string[] }[]; tellers: Record<string, number>; sleutel: string }
type Stap = 'kies' | 'kolommen' | 'controle' | 'bezig'

const PER_KEER = 1000
const MAX_RIJEN = 10_000

/** Tekst van een csv: UTF-8, anders Windows-1252 (zoals Excel het soms bewaart). */
async function leesTekst(f: File): Promise<string> {
  const buf = await f.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('windows-1252').decode(buf) }
}

/**
 * Leads importeren uit een csv- of Excel-bestand: kolommen nakijken, dubbels
 * zien (bij klanten, in de Pipeline, in elke bellijst en de prullenmand, in
 * de oude belpipeline en in het bestand zelf) en kiezen wat mee moet.
 * Een mogelijke dubbel blokkeert nooit.
 */
export function ImportVenster({ lijst, onSluit, onKlaar }: { lijst: Lijst; onSluit: () => void; onKlaar: () => void }) {
  const [stap, setStap] = useState<Stap>('kies')
  const [bestand, setBestand] = useState<string | null>(null)
  const [tabel, setTabel] = useState<string[][]>([])
  const [keuze, setKeuze] = useState<KolomKeuze[]>([])
  const [leest, setLeest] = useState(false)
  const [controle, setControle] = useState<Controle | null>(null)
  /** Per rij met een mogelijke duplicaat: nagekeken als geen of wel duplicaat (niets = importeren met het driehoekje). */
  const [beslist, setBeslist] = useState<Map<number, 'geen' | 'wel'>>(new Map())
  const [voortgang, setVoortgang] = useState(0)
  /** Een poging ging mis: er kunnen al leads in de lijst staan, dus bij het sluiten ververst ze. */
  const [halverwege, setHalverwege] = useState(false)
  /** Zelfde bestand en zelfde kolommen = dezelfde sleutels, ook na Terug en opnieuw controleren: wat al in de lijst staat, komt er niet nog eens bij. */
  const poging = useRef<{ tabel: string[][]; keuze: string; sleutel: string } | null>(null)

  const uitkomst = useMemo(() => (tabel.length ? leadsUitTabel(tabel, keuze) : null), [tabel, keuze])
  const metNaam = keuze.includes('naam')
  const metStatus = keuze.includes('status')
  /** Wat de kolom Status zegt: per uitkomst, zonder datum of beller, en wat we niet herkennen. */
  const stand = useMemo(() => {
    if (!uitkomst || !metStatus) return null
    const per: Record<BelUitkomst, number> = { geen_interesse: 0, terugbellen: 0, afspraak: 0, niet_opgenomen: 0 }
    const onbekend = new Map<string, number>()
    let zonderDatum = 0, zonderDoor = 0
    for (const l of uitkomst.leads) {
      if (l.uitkomst) { per[l.uitkomst]++; if (!l.gebeld_op) zonderDatum++; if (!l.door) zonderDoor++ }
      else if (l.status && leesUitkomst(l.status) === 'onbekend') onbekend.set(l.status, (onbekend.get(l.status) ?? 0) + 1)
    }
    const totaal = Object.values(per).reduce((a, b) => a + b, 0)
    return { per, totaal, onbekend: [...onbekend].sort((a, b) => b[1] - a[1]), zonderDatum, zonderDoor }
  }, [uitkomst, metStatus])

  const kies = async (f: File | undefined) => {
    if (!f) return
    setLeest(true)
    try {
      const naam = f.name.toLowerCase()
      let t: string[][]
      if (naam.endsWith('.xlsx')) { const { leesXlsx } = await import('@/lib/xlsx-lezen'); t = await leesXlsx(f) }
      else if (naam.endsWith('.xls')) { const { leesXls } = await import('@/lib/xls-lezen'); t = await leesXls(f) }
      else t = leesCsv(await leesTekst(f))
      t = t.filter((r) => r.some((c) => String(c ?? '').trim()))
      if (t.length < 2) throw new Error('Er staan geen rijen in dit bestand (de eerste rij zijn de kolomnamen).')
      if (t.length - 1 > MAX_RIJEN) throw new Error(`Hoogstens ${MAX_RIJEN.toLocaleString('nl-BE')} bedrijven per bestand. Splits het bestand.`)
      const eerste = leadsUitTabel(t)
      setTabel(t); setKeuze(eerste.keuze); setBestand(f.name); setStap('kolommen')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Dit bestand kon niet gelezen worden.') }
    setLeest(false)
  }

  const controleer = async () => {
    if (!uitkomst?.leads.length) return
    setLeest(true)
    try {
      const leads = uitkomst.leads.map((l) => ({ naam: l.naam, website: l.website, telefoon: l.telefoon, email: l.email, btw_nummer: l.btw_nummer }))
      const r = await post<Omit<Controle, 'sleutel'>>({ actie: 'controle', lijst_id: lijst.id, leads })
      const kolommen = keuze.join('|')
      if (poging.current?.tabel !== tabel || poging.current.keuze !== kolommen) poging.current = { tabel, keuze: kolommen, sleutel: nieuweSleutel() }
      setControle({ ...r, sleutel: poging.current.sleutel }); setBeslist(new Map()); setStap('controle')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Controleren lukte niet.') }
    setLeest(false)
  }

  const importeer = async () => {
    if (!uitkomst || !controle) return
    const refs = new Map(controle.dubbels.map((d) => [d.i, d.refs]))
    const mee: NieuweLead[] = uitkomst.leads.flatMap((l, i) => {
      const b = beslist.get(i)
      if (b === 'wel') return []
      // Een vaste sleutel per rij: ging het mis en klik je nog eens, dan komt enkel bij wat er nog niet stond.
      const rij = { ...l, sleutel: `${controle.sleutel}:${i}` }
      return [b === 'geen' && refs.get(i)?.length ? { ...rij, geen_dubbel: refs.get(i) } : rij]
    })
    if (!mee.length) { toast.message('Niets om te importeren.'); return }
    setStap('bezig'); setVoortgang(0)
    let toegevoegd = 0, aanKaart = 0
    try {
      for (let i = 0; i < mee.length; i += PER_KEER) {
        const r = await post<{ toegevoegd: number; aanKaart?: number }>({ actie: 'import', lijst_id: lijst.id, leads: mee.slice(i, i + PER_KEER), zonder_dubbels: false })
        toegevoegd += r.toegevoegd
        aanKaart += r.aanKaart ?? 0
        setVoortgang(Math.min(mee.length, i + PER_KEER))
      }
      toast.success(`${toegevoegd} ${toegevoegd === 1 ? 'bedrijf' : 'bedrijven'} toegevoegd aan "${lijst.naam}".${aantalWel ? ` ${aantalWel} ${aantalWel === 1 ? 'duplicaat' : 'duplicaten'} niet geïmporteerd.` : ''}${aanKaart ? ` ${aanKaart} ${aanKaart === 1 ? 'afspraak hangt' : 'afspraken hangen'} aan een kaart in de Pipeline.` : ''}`)
      onKlaar()
    } catch (e) {
      // Het venster blijft open: enkel van hieruit heeft elke rij bij de volgende klik nog dezelfde sleutel.
      toast.error(`${toegevoegd ? `${toegevoegd} toegevoegd, daarna ging het mis: ` : ''}${e instanceof Error ? e.message : 'Importeren lukte niet.'}`, { description: 'Importeer nog eens: enkel wat ontbreekt, komt erbij.' })
      setHalverwege(true); setStap('controle')
    }
  }

  const downloadVoorbeeld = () => {
    const url = URL.createObjectURL(new Blob([voorbeeldBestand()], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = 'voorbeeld-bellijst.csv'; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const dubbelRijen = controle?.dubbels ?? []
  const naamVan = (i: number) => uitkomst?.leads[i]?.naam ?? `Rij ${i + 2}`
  const aantalWel = [...beslist.values()].filter((b) => b === 'wel').length
  const aantalMee = (uitkomst?.leads.length ?? 0) - aantalWel

  return (
    <NaarBody>
      <Modal breed titel={`Leads importeren in "${lijst.naam}"`} sub={bestand ?? 'Een csv- of Excel-bestand (.xlsx of .xls), één bedrijf per rij'} onSluit={stap === 'bezig' ? () => undefined : halverwege ? onKlaar : onSluit}
        voet={
          stap === 'kolommen' ? <>
            <button type="button" onClick={() => setStap('kies')} className="btn-secondary">Ander bestand</button>
            <button type="button" disabled={!metNaam || !uitkomst?.leads.length || leest} onClick={controleer} className="btn-primary">{leest && <Loader2 className="h-4 w-4 animate-spin" />}Controleren op duplicaten</button>
          </> : stap === 'controle' ? <>
            <button type="button" onClick={() => setStap('kolommen')} className="btn-secondary">Terug</button>
            <button type="button" disabled={!aantalMee} onClick={importeer} className="btn-primary">{aantalMee} {aantalMee === 1 ? 'bedrijf' : 'bedrijven'} importeren</button>
          </> : undefined
        }>
        {stap === 'kies' && (
          <div className="space-y-4">
            <label className={cn('flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-200 hover:border-gray-400 p-8 cursor-pointer text-center', focusRing)}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void kies(e.dataTransfer.files?.[0]) }}>
              {leest ? <Loader2 className="h-6 w-6 animate-spin text-gray-400" /> : <FileSpreadsheet className="h-8 w-8 text-gray-400" />}
              <span className="font-medium">Kies een bestand of sleep het hierheen</span>
              <span className="text-xs text-gray-500">.csv, .xlsx of .xls · eerste rij = kolomnamen</span>
              <input type="file" accept=".csv,.txt,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" className="sr-only" onChange={(e) => void kies(e.target.files?.[0])} />
            </label>
            <p className="text-sm text-gray-600">Kolommen zoals bedrijfsnaam, verantwoordelijke, telefoon, e-mail, website, adres en gemeente worden vanzelf herkend. Andere kolommen bewaren we bij de lead.</p>
            <p className="text-sm text-gray-600">Al gebeld? Een kolom Status (niet opgenomen, geen interesse, later terugbellen, afspraak), Gebeld op, Terugbellen op en Gebeld door zet elke lead meteen goed.</p>
            <button type="button" onClick={downloadVoorbeeld} className="text-sm underline inline-flex items-center gap-1"><Download className="h-3.5 w-3.5" />Voorbeeldbestand</button>
          </div>
        )}

        {stap === 'kolommen' && uitkomst && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Kijk na welke kolom wat is. {uitkomst.leads.length} bedrijven gevonden{uitkomst.overgeslagen ? `, ${uitkomst.overgeslagen} rijen zonder bedrijfsnaam slaan we over` : ''}.</p>
            {!metNaam && <p className="text-sm text-red-700">Duid aan welke kolom de bedrijfsnaam is.</p>}
            <div className="rounded-xl border border-gray-200 divide-y divide-gray-100">
              {uitkomst.koppen.map((kop, i) => (
                <div key={i} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{kop || `Kolom ${i + 1}`}</div>
                    <div className="text-xs text-gray-500 truncate">{tabel.slice(1, 4).map((r) => String(r[i] ?? '').trim()).filter(Boolean).join(' · ') || 'leeg'}</div>
                  </div>
                  <select className="input-base w-auto py-1.5 text-sm" value={keuze[i]} aria-label={`Kolom ${kop}`}
                    onChange={(e) => setKeuze((k) => k.map((x, j) => {
                      const nieuw = e.target.value as KolomKeuze
                      if (j === i) return nieuw
                      // Een veld hoort bij één kolom: de vorige met dat veld wordt "overige gegevens".
                      return x === nieuw && nieuw !== 'extra' && nieuw !== 'negeer' ? 'extra' : x
                    }))}>
                    {BEL_KOLOMMEN.map((c) => <option key={c.veld} value={c.veld}>{c.kop}</option>)}
                    <option value="extra">Overige gegevens (bewaren)</option>
                    <option value="negeer">Niet importeren</option>
                  </select>
                </div>
              ))}
            </div>
            {stand && <StatusStand stand={stand} />}
          </div>
        )}

        {stap === 'controle' && uitkomst && controle && (
          <div className="space-y-3">
            {stand && <StatusStand stand={stand} />}
            {dubbelRijen.length === 0 ? (
              <p className="text-sm text-gray-700">Geen mogelijke duplicaten gevonden. {uitkomst.leads.length} bedrijven klaar om te importeren.</p>
            ) : (
              <>
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900 flex gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0" fill="currentColor" stroke="white" strokeWidth={1.5} />
                  <div>
                    <div className="font-semibold">{dubbelRijen.length} mogelijke {dubbelRijen.length === 1 ? 'duplicaat' : 'duplicaten'}</div>
                    <div className="text-xs mt-0.5">
                      {[controle.tellers.klant && `${controle.tellers.klant} al klant`, controle.tellers.pipeline && `${controle.tellers.pipeline} in de Pipeline`,
                        (controle.tellers.andere_lijst || controle.tellers.oud) && `${(controle.tellers.andere_lijst ?? 0) + (controle.tellers.oud ?? 0)} al ooit gebeld of in een andere lijst`,
                        controle.tellers.lijst && `${controle.tellers.lijst} al in deze lijst of dubbel in het bestand`].filter(Boolean).join(' · ')}
                    </div>
                    <div className="text-xs mt-1">Wel duplicaat = niet importeren. Geen duplicaat = importeren zonder driehoekje. Niets gekozen = importeren met het oranje driehoekje, je kan het later nog controleren.</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setBeslist(new Map(dubbelRijen.map((d) => [d.i, 'wel' as const])))} className="btn-secondary px-3 py-1.5 text-xs">Alle duplicaten niet importeren</button>
                  <button type="button" onClick={() => setBeslist(new Map())} className="btn-secondary px-3 py-1.5 text-xs">Alles importeren</button>
                </div>
                <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100 max-h-[45vh] overflow-y-auto">
                  {dubbelRijen.map((d) => {
                    const b = beslist.get(d.i)
                    const weg = b === 'wel'
                    const zet = (v: 'geen' | 'wel') => setBeslist((m) => { const n = new Map(m); if (n.get(d.i) === v) n.delete(d.i); else n.set(d.i, v); return n })
                    return (
                      <li key={d.i} className={cn('px-3 py-2.5 flex flex-wrap items-start gap-3', weg && 'bg-gray-50')}>
                        <div className="min-w-0 flex-1">
                          <div className={cn('text-sm font-medium', weg && 'line-through text-gray-400')}>{naamVan(d.i)}</div>
                          <ul className="mt-0.5 space-y-0.5">{d.teksten.map((t, j) => <li key={j} className="text-xs text-gray-600">{t}</li>)}</ul>
                        </div>
                        <div className="flex rounded-full border border-gray-200 overflow-hidden text-xs shrink-0">
                          <button type="button" aria-pressed={b === 'geen'} onClick={() => zet('geen')} className={cn('px-3 py-1.5', b === 'geen' ? 'bg-gray-900 text-white' : 'bg-white hover:bg-gray-50')}>Geen duplicaat</button>
                          <button type="button" aria-pressed={weg} onClick={() => zet('wel')} className={cn('px-3 py-1.5 border-l border-gray-200', weg ? 'bg-gray-900 text-white' : 'bg-white hover:bg-gray-50')}>Wel duplicaat</button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </div>
        )}

        {stap === 'bezig' && (
          <div className="py-8 space-y-3 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400 mx-auto" />
            <div className="text-sm">Importeren… {voortgang} van {aantalMee}</div>
            <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden max-w-sm mx-auto"><div className="h-full bg-gray-900 transition-all" style={{ width: `${aantalMee ? (voortgang / aantalMee) * 100 : 0}%` }} /></div>
          </div>
        )}
      </Modal>
    </NaarBody>
  )
}

type Stand = { per: Record<BelUitkomst, number>; totaal: number; onbekend: [string, number][]; zonderDatum: number; zonderDoor: number }

const STAND_LABEL: Record<BelUitkomst, string> = {
  geen_interesse: 'geen interesse (prullenmand)', terugbellen: 'later terugbellen', afspraak: 'afspraak', niet_opgenomen: 'niet opgenomen',
}

/** Wat de kolom Status doet met de leads. */
function StatusStand({ stand }: { stand: Stand }) {
  const delen = (Object.keys(STAND_LABEL) as BelUitkomst[]).filter((u) => stand.per[u]).map((u) => `${stand.per[u]} ${STAND_LABEL[u]}`)
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm space-y-1">
      {stand.totaal ? <>
        <div><span className="font-medium">Uit de kolom Status:</span> {delen.join(' · ')}.</div>
        <div className="text-xs text-gray-600">Ze staan meteen zo in de lijst. Wat uit een bestand komt, telt niet mee in de statistieken: die tellen enkel belletjes in de app. Terugbellen vandaag of later komt als taak in de agenda van wie belde. Een afspraak hangt aan de kaart in de Pipeline als die er al is.</div>
        {stand.zonderDatum > 0 && <div className="text-xs text-gray-600">{stand.zonderDatum} zonder datum: die staan op vandaag.</div>}
        {stand.zonderDoor > 0 && <div className="text-xs text-gray-600">{stand.zonderDoor} zonder Gebeld door: die staan op jouw naam.</div>}
      </> : <div>Geen status herkend in de kolom Status.</div>}
      {stand.onbekend.length > 0 && (
        <div className="text-xs text-amber-800">
          Niet herkend, blijft te bellen (de status bewaren we bij de lead): {stand.onbekend.slice(0, 8).map(([t, n]) => `"${t}" (${n})`).join(', ')}{stand.onbekend.length > 8 ? ` en ${stand.onbekend.length - 8} andere` : ''}.
        </div>
      )}
    </div>
  )
}
