'use client'

import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Camera, Check, Eye, Loader2, Paperclip, PiggyBank, Plus, RotateCcw, Sparkles, Trash2, Undo2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { leesGetal } from '@/lib/getal'
import { alsJpeg } from '@/lib/foto-naar-jpeg'
import { VENNOTEN, extraRedenUitBon, extraStand, namenLijst, type BonVoorstel, type BudgetExtra, type Periode, type Vennoot } from '@/lib/vennoot-uitgaven'
import type { VennotenData } from '@/lib/vennoot-uitgaven-server'
import { AkkoordChips, KleinKnopje, Venster, bedragTekst, dag, eur, eurKort, inp, lbl, maand, post } from './gedeeld'
import { PersoonFoto } from '@/components/admin/persoon-foto'

type Status = { tekst: string; klasse: string }

/** Is er iets te tonen: wat op een akkoord wacht, of extra budget in de gekozen periode (bij "alles": alles, ook geschrapt). */
export function extraTeTonen(data: VennotenData, vennoot: Vennoot | null, periode: Periode | null): boolean {
  return data.extras.some((e) => (!vennoot || e.vennoten.includes(vennoot)) && (!periode || (!e.gearchiveerd_op && (!extraStand(e, data.extraAkkoorden).allen || periode.maanden.includes(e.maand)))))
}

function statusVan(e: BudgetExtra, data: VennotenData, huidigeMaand: string): Status {
  const s = extraStand(e, data.extraAkkoorden)
  if (!s.allen) return { tekst: 'Wacht op akkoord', klasse: 'bg-amber-50 text-amber-800 border-amber-200' }
  if (e.maand > huidigeMaand) return { tekst: `Goedgekeurd, telt vanaf ${maand(e.maand)}`, klasse: 'bg-gray-50 text-gray-700 border-gray-200' }
  return { tekst: 'Telt mee', klasse: 'bg-green-50 text-green-800 border-green-200' }
}

const voorWie = (e: Pick<BudgetExtra, 'vennoten'>, namen: Record<Vennoot, string>) =>
  e.vennoten.length === VENNOTEN.length ? 'Alle drie' : namenLijst(VENNOTEN.filter((k) => e.vennoten.includes(k)).map((k) => namen[k]))

/**
 * Extra budget: wat een vennoot (of alle drie) in een maand meer mag uitgeven,
 * met de reden. Wat nog op een akkoord wacht staat altijd bovenaan; goedgekeurd
 * extra budget toont de kaart in de gekozen periode.
 */
export function ExtraBudgetKaart({ data, huidigeMaand, periode, label, vennoot, onNieuw, onBewerk, onKlaar }: {
  data: VennotenData; huidigeMaand: string; periode: Periode | null; label: string; vennoot: Vennoot | null
  onNieuw: () => void; onBewerk: (e: BudgetExtra) => void; onKlaar: (m: string) => void
}) {
  const [alle, setAlle] = useState(false)
  const [geschraptOpen, setGeschraptOpen] = useState(false)
  const [bezig, setBezig] = useState<string | null>(null)
  const eigen = useMemo(() => data.extras.filter((e) => !vennoot || e.vennoten.includes(vennoot)), [data.extras, vennoot])
  const actief = eigen.filter((e) => !e.gearchiveerd_op)
  const geschrapt = eigen.filter((e) => e.gearchiveerd_op)
  const wacht = (e: BudgetExtra) => !extraStand(e, data.extraAkkoorden).allen
  const zichtbaar = (alle ? actief : actief.filter((e) => wacht(e) || !periode || periode.maanden.includes(e.maand)))
    .sort((a, b) => Number(wacht(b)) - Number(wacht(a)) || b.maand.localeCompare(a.maand))
  const verborgen = actief.length - zichtbaar.length

  const akkoord = async (e: BudgetExtra) => {
    setBezig(e.id)
    try { await post({ actie: 'extra.akkoord', id: e.id }); onKlaar('Akkoord gegeven.') } catch (x) { toast.error(x instanceof Error ? x.message : 'Akkoord mislukt') } finally { setBezig(null) }
  }
  const terug = async (e: BudgetExtra) => {
    try { await post({ actie: 'extra.terugzetten', id: e.id }); onKlaar('Teruggezet. Het telt weer mee zodra alle drie akkoord gaven.') } catch (x) { toast.error(x instanceof Error ? x.message : 'Mislukt') }
  }

  return (
    <section className="card-base !p-0 overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-100">
        <PiggyBank className="h-4 w-4 text-gray-500 shrink-0" />
        <h2 className="font-semibold text-gray-900 flex-1 min-w-0">Extra budget</h2>
        <button type="button" onClick={onNieuw} className="text-xs px-2.5 py-1 rounded-full border border-gray-200 hover:bg-gray-50 inline-flex items-center gap-1"><Plus className="h-3 w-3" />Toevoegen</button>
      </div>
      {zichtbaar.length === 0 ? (
        <p className="px-4 py-4 text-sm text-gray-500">Geen extra budget in {label}.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {zichtbaar.map((e) => {
            const st = statusVan(e, data, huidigeMaand)
            return (
              <li key={e.id} className="px-4 py-3 space-y-2">
                <button type="button" onClick={() => onBewerk(e)} className="w-full text-left flex items-start gap-3 rounded-lg -m-1 p-1 hover:bg-gray-50">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 flex-wrap text-xs">
                      <span className="font-semibold text-gray-900 capitalize text-sm">{maand(e.maand)}</span>
                      <span className="inline-flex text-[11px] font-semibold text-gray-800 rounded-full bg-gray-100 px-2 py-0.5">{voorWie(e, data.namen)}</span>
                    </span>
                    <span className="block text-sm text-gray-600 mt-1 line-clamp-2">{e.reden}</span>
                    {e.bewijs_pad && <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-gray-500"><Paperclip className="h-3 w-3" />{e.bewijs_naam ?? 'Document'}</span>}
                  </span>
                  <span className="text-right shrink-0">
                    <span className="block text-sm font-semibold tabular-nums text-green-700">+{eurKort(e.bedrag)}</span>
                    {e.vennoten.length > 1 && <span className="block text-[11px] text-gray-500">elk</span>}
                  </span>
                </button>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.klasse}`}>{st.tekst}</span>
                  <AkkoordChips stand={extraStand(e, data.extraAkkoorden)} namen={data.namen} ik={data.ik} bezig={bezig === e.id} onAkkoord={() => akkoord(e)} klaarTekst="" />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {(verborgen > 0 || alle || geschrapt.length > 0) && (
        <div className="px-4 py-2.5 border-t border-gray-100 flex gap-2 flex-wrap">
          {(verborgen > 0 || alle) && <KleinKnopje aan={alle} onClick={() => setAlle((x) => !x)}>{alle ? 'Enkel deze periode' : `Toon alle (${actief.length})`}</KleinKnopje>}
          {geschrapt.length > 0 && <KleinKnopje aan={geschraptOpen} onClick={() => setGeschraptOpen((x) => !x)}><Trash2 className="h-3 w-3" />Geschrapt ({geschrapt.length})</KleinKnopje>}
        </div>
      )}
      {geschraptOpen && geschrapt.length > 0 && (
        <ul className="divide-y divide-gray-100 border-t border-gray-100 bg-gray-50/60">
          {geschrapt.map((e) => (
            <li key={e.id} className="px-4 py-3 flex items-start gap-2">
              <div className="min-w-0 flex-1 text-sm">
                <div className="text-gray-700"><span className="capitalize">{maand(e.maand)}</span> · {voorWie(e, data.namen)} · +{eurKort(e.bedrag)}{e.vennoten.length > 1 ? ' elk' : ''}</div>
                <div className="text-xs text-amber-800 mt-0.5">Geschrapt{e.gearchiveerd_door ? ` door ${e.gearchiveerd_door}` : ''}: {e.archief_reden}</div>
              </div>
              <button type="button" onClick={() => terug(e)} className="h-9 w-9 rounded-lg flex items-center justify-center text-gray-500 hover:bg-gray-100 shrink-0" title="Terugzetten" aria-label="Terugzetten"><RotateCcw className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Maanden om uit te kiezen: een jaar terug tot een jaar vooruit (en de maand die er al staat). */
function maandOpties(huidigeMaand: string, extra?: string): string[] {
  const [j, m] = huidigeMaand.split('-').map(Number)
  const uit: string[] = []
  for (let i = 12; i >= -12; i--) {
    const t = j * 12 + (m - 1) + i
    uit.push(`${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`)
  }
  if (extra && !uit.includes(extra)) uit.push(extra)
  return uit.sort((a, b) => b.localeCompare(a))
}

export function ExtraVenster({ e, data, huidigeMaand, beginVennoot, onSchrap, onSluit, onKlaar }: {
  e: BudgetExtra | null; data: VennotenData; huidigeMaand: string; beginVennoot: Vennoot | null
  onSchrap?: () => void; onSluit: () => void; onKlaar: (m: string) => void
}) {
  const [wie, setWie] = useState<Vennoot[]>(e?.vennoten ?? (beginVennoot ? [beginVennoot] : []))
  const [mnd, setMnd] = useState(e?.maand ?? huidigeMaand)
  const [bedrag, setBedrag] = useState(e ? bedragTekst(e.bedrag) : '')
  const [reden, setReden] = useState(e?.reden ?? '')
  const [bezig, setBezig] = useState(false)
  const [akBezig, setAkBezig] = useState(false)
  // Factuur of bonnetje (bv. privé betaald): optioneel. De app leest bedrag en reden voor.
  const [bon, setBon] = useState<{ pad: string; naam: string } | null>(null)
  const [bonWeg, setBonWeg] = useState(false)
  const [laden, setLaden] = useState(false)
  const [lezing, setLezing] = useState<{ status: 'bezig' } | { status: 'fout'; fout: string } | { status: 'klaar'; voorstel: BonVoorstel; vorige: { bedrag: string; reden: string } } | null>(null)
  const kiezer = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const laatste = useRef({ bedrag, reden, aantal: wie.length })
  laatste.current = { bedrag, reden, aantal: wie.length }
  const huidigeBon = e?.bewijs_pad && !bonWeg && !bon ? e : null
  const opties = useMemo(() => maandOpties(huidigeMaand, e?.maand), [huidigeMaand, e?.maand])
  const alleDrie = wie.length === VENNOTEN.length
  const zet = (k: Vennoot) => setWie((l) => (l.includes(k) ? l.filter((x) => x !== k) : VENNOTEN.filter((x) => x === k || l.includes(x))))
  const b = leesGetal(bedrag)
  const geldig = wie.length > 0 && b !== null && b > 0 && reden.trim().length >= 10
  const namen = VENNOTEN.filter((k) => wie.includes(k)).map((k) => data.namen[k])
  const stand = e ? extraStand(e, data.extraAkkoorden) : null
  const heeftAkkoord = !!e && data.extraAkkoorden.some((a) => a.extra_id === e.id)

  const lees = async (pad: string) => {
    setLezing({ status: 'bezig' })
    try {
      const r = await fetch('/api/admin/vennoten/bon/lezen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pad }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Het document lezen lukte niet. Vul bedrag en reden zelf in.')
      const p = j as BonVoorstel
      if (!p.winkel && !p.omschrijving && p.bedrag === null) { setLezing({ status: 'fout', fout: p.opmerking || 'Niets leesbaars gevonden. Vul bedrag en reden zelf in.' }); return }
      const cur = laatste.current
      setLezing({ status: 'klaar', voorstel: p, vorige: { bedrag: cur.bedrag, reden: cur.reden } })
      // Enkel lege velden; het bedrag enkel voor één vennoot (anders is het per persoon).
      if (p.bedrag !== null && p.bedrag > 0 && !cur.bedrag.trim() && cur.aantal <= 1) setBedrag(bedragTekst(p.bedrag))
      const voorstel = extraRedenUitBon(p)
      if (voorstel && !cur.reden.trim()) setReden(voorstel)
    } catch (x) { setLezing({ status: 'fout', fout: x instanceof Error ? x.message : 'Het document lezen lukte niet.' }) }
  }
  const laadBonOp = async (bestand?: File) => {
    if (!bestand) return
    setLaden(true)
    try {
      const f = await alsJpeg(bestand)
      if (f.size > 25 * 1024 * 1024) throw new Error('Het bestand is groter dan 25 MB.')
      const naam = f.name && /\.[a-z0-9]+$/i.test(f.name) ? f.name : `factuur.${(f.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`
      const r = await fetch('/api/admin/vennoten/bon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam, grootte: f.size }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Opladen mislukt')
      const { error } = await createClient().storage.from(j.bucket).uploadToSignedUrl(j.pad, j.token, f, { contentType: j.contentType, upsert: false })
      if (error) throw new Error(error.message)
      setBon({ pad: j.pad, naam })
      void lees(j.pad)
    } catch (x) { toast.error(x instanceof Error ? x.message : 'Opladen mislukt') } finally {
      setLaden(false)
      if (kiezer.current) kiezer.current.value = ''
      if (camera.current) camera.current.value = ''
    }
  }
  const ongedaan = () => {
    if (lezing?.status !== 'klaar') return
    setBedrag(lezing.vorige.bedrag)
    setReden(lezing.vorige.reden)
    setLezing(null)
  }

  const bewaar = async () => {
    setBezig(true)
    try {
      await post({ actie: e ? 'extra.wijzig' : 'extra.nieuw', id: e?.id, vennoten: wie, maand: mnd, bedrag, reden, bon, bon_weg: !bon && bonWeg })
      onKlaar(e ? 'Extra budget aangepast.' : 'Extra budget voorgesteld. Het telt mee zodra alle drie akkoord gaven.')
    } catch (x) { toast.error(x instanceof Error ? x.message : 'Bewaren mislukt'); setBezig(false) }
  }
  const akkoord = async () => {
    if (!e) return
    setAkBezig(true)
    try { await post({ actie: 'extra.akkoord', id: e.id }); onKlaar('Akkoord gegeven.') } catch (x) { toast.error(x instanceof Error ? x.message : 'Akkoord mislukt'); setAkBezig(false) }
  }

  return (
    <Venster titel={e ? 'Extra budget' : 'Extra budget toevoegen'} onSluit={onSluit}>
      <div>
        <span className={lbl}>Factuur of bonnetje (mag ook zonder)</span>
        <input ref={kiezer} type="file" accept="image/*,application/pdf" className="hidden" onChange={(x) => laadBonOp(x.target.files?.[0])} />
        <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(x) => laadBonOp(x.target.files?.[0])} />
        {huidigeBon && (
          <div className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm mb-2">
            <Paperclip className="h-4 w-4 text-gray-400 shrink-0" />
            <span className="truncate flex-1 min-w-0">{huidigeBon.bewijs_naam ?? 'Document'}</span>
            <a href={`/api/admin/vennoten/bon?pad=${encodeURIComponent(huidigeBon.bewijs_pad!)}`} target="_blank" rel="noreferrer" className="h-8 px-2 rounded-lg inline-flex items-center gap-1 text-xs hover:bg-gray-100"><Eye className="h-3.5 w-3.5" />Bekijken</a>
            <button type="button" onClick={() => setBonWeg(true)} className="h-8 px-2 rounded-lg inline-flex items-center gap-1 text-xs text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" />Weghalen</button>
          </div>
        )}
        {bonWeg && !bon && <p className="text-xs text-amber-800 mb-2">Het document gaat weg bij het bewaren. <button type="button" onClick={() => setBonWeg(false)} className="underline">Ongedaan maken</button></p>}
        {bon && (
          <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800 mb-2">
            <Check className="h-4 w-4 shrink-0" /><span className="truncate flex-1 min-w-0">{bon.naam}</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => camera.current?.click()} disabled={laden} className="btn-secondary text-sm justify-center">
            {laden ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}{bon || huidigeBon ? 'Nieuwe foto' : 'Foto trekken'}
          </button>
          <button type="button" onClick={() => kiezer.current?.click()} disabled={laden} className="btn-secondary text-sm justify-center"><Paperclip className="h-4 w-4" />{bon || huidigeBon ? 'Ander bestand' : 'Pdf of foto kiezen'}</button>
        </div>
        {!lezing && !bon && !huidigeBon && <p className="text-[11px] text-gray-500 mt-1.5">Privé een factuur betaald? Voeg ze toe: de app leest het bedrag en schrijft de reden voor. Onderling afgesproken kan ook zonder document.</p>}
        {lezing?.status === 'bezig' && <p className="mt-2 text-xs text-gray-600 inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />De factuur wordt gelezen…</p>}
        {lezing?.status === 'fout' && <p className="mt-2 text-xs text-amber-800">{lezing.fout}</p>}
        {lezing?.status === 'klaar' && (
          <div className="mt-2 rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-xs text-gray-700 space-y-1">
            <p className="flex items-start gap-1.5"><Sparkles className="h-3.5 w-3.5 mt-0.5 shrink-0" /><span>Van de factuur: {[lezing.voorstel.winkel, lezing.voorstel.datum ? dag(lezing.voorstel.datum) : null, lezing.voorstel.bedrag !== null ? eur(lezing.voorstel.bedrag) : null].filter(Boolean).join(' · ') || 'weinig leesbaar'}. Kijk het na.</span></p>
            {wie.length > 1 && lezing.voorstel.bedrag !== null && <p className="text-amber-800">Het bedrag is per vennoot: vul zelf in hoeveel elk krijgt.</p>}
            {lezing.voorstel.zekerheid > 0 && lezing.voorstel.zekerheid < 0.6 && <p className="text-amber-800">De app is niet zeker van wat ze las.</p>}
            <button type="button" onClick={ongedaan} className="inline-flex items-center gap-1 underline"><Undo2 className="h-3 w-3" />Ongedaan maken</button>
          </div>
        )}
      </div>
      <div>
        <span className={lbl}>Voor wie</span>
        <div className="grid grid-cols-3 gap-2">
          {VENNOTEN.map((k) => (
            <button key={k} type="button" onClick={() => zet(k)} aria-pressed={wie.includes(k)} className={`h-11 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-1.5 ${wie.includes(k) ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}>
              <PersoonFoto naam={data.namen[k]} maat={26} />{data.namen[k]}{wie.includes(k) && <Check className="h-3.5 w-3.5" />}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setWie(alleDrie ? [] : [...VENNOTEN])} className="mt-2 text-xs underline text-gray-600">{alleDrie ? 'Niemand' : 'Alle drie'}</button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={lbl}>Welke maand</span>
          <select className={`${inp} capitalize`} value={mnd} onChange={(x) => setMnd(x.target.value)}>
            {opties.map((m) => <option key={m} value={m}>{maand(m)}</option>)}
          </select>
        </label>
        <label className="block"><span className={lbl}>{wie.length > 1 ? 'Extra per vennoot (€)' : 'Extra (€)'}</span>
          <input inputMode="decimal" className={inp} value={bedrag} onChange={(x) => setBedrag(x.target.value)} placeholder="200" />
        </label>
      </div>
      <div className="flex gap-1.5 flex-wrap -mt-2">
        {[100, 200, 250, 500].map((n) => (
          <button key={n} type="button" onClick={() => setBedrag(String(n))} className={`text-xs px-2.5 py-1 rounded-full border ${b === n ? 'bg-black text-white border-black' : 'border-gray-200 hover:bg-gray-50'}`}>+{eurKort(n)}</button>
        ))}
      </div>
      <label className="block"><span className={lbl}>Waarom</span>
        <textarea rows={3} className={inp} value={reden} onChange={(x) => setReden(x.target.value)} maxLength={1000}
          placeholder="bv. Factuur van de fotograaf privé betaald, of: we spraken af dat iedereen in mei € 500 extra mag." />
        {reden.trim().length > 0 && reden.trim().length < 10 && <span className="text-[11px] text-amber-700">Schrijf iets meer, zodat iedereen later nog weet waarom.</span>}
      </label>

      {wie.length > 0 && b !== null && b > 0 && (
        <div className="rounded-xl bg-gray-50 border border-gray-100 px-3.5 py-3 text-sm text-gray-800 space-y-1">
          <p><b className="font-semibold">{alleDrie ? 'Marco, Bram en Chiara krijgen' : `${namenLijst(namen)} ${wie.length === 1 ? 'krijgt' : 'krijgen'}`}{wie.length > 1 ? ' elk' : ''} {eurKort(b)} extra</b> in {maand(mnd)}{wie.length > 1 ? `, samen ${eurKort(b * wie.length)}` : ''}.</p>
          <p className="text-xs text-gray-500">Telt mee in het tegoed zodra alle drie akkoord gaven.{data.ik ? ' Door te bewaren ga jij al akkoord.' : ''}</p>
        </div>
      )}

      {e && stand && (
        <div className="space-y-1.5">
          <span className={lbl}>Akkoord</span>
          <AkkoordChips stand={stand} namen={data.namen} ik={data.ik} bezig={akBezig} onAkkoord={akkoord} />
          {heeftAkkoord && <p className="text-xs text-gray-500">Pas je iets aan, dan geven alle drie opnieuw akkoord.</p>}
          {e.created_by && <p className="text-[11px] text-gray-400">Voorgesteld door {e.created_by}{e.created_at ? ` op ${dag(e.created_at.slice(0, 10))}` : ''}</p>}
        </div>
      )}

      <button type="button" onClick={bewaar} disabled={bezig || !geldig} className="btn-primary w-full">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{e ? 'Wijzigingen bewaren' : 'Voorstellen'}</button>
      {onSchrap && <button type="button" onClick={onSchrap} className="btn-secondary w-full justify-center text-sm"><Trash2 className="h-4 w-4" />Schrappen</button>}
    </Venster>
  )
}
