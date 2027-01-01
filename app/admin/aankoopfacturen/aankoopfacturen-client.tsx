'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Ban, Check, CheckCircle2, Download, ExternalLink, Eye, Globe, Inbox, Loader2, RefreshCw, RotateCcw, Search, Send, Settings, Upload, X,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { zoekVeld } from '@/lib/zoekveld'
import { NaarBody } from '@/components/admin/naar-body'
import {
  ENTITEITEN, STATUSSEN, VERWERK_STAPPEN, bedragTekst, clearfactsStand, isBelgischeLeverancier, perStap, verwerkStap, verwerktRegel,
  type AankoopFactuur, type AankoopStatus, type Entiteit, type EntiteitFilter, type VerwerkStap,
} from '@/lib/aankoopfacturen/model'
import {
  API, BedrijfKeuze, Bol, VervalBadge, datum, herkomstVan, kloktijd, kortBedrijf, naamVan, post, titelVan, uur, vandaag, TOON,
  type Data, type Melding,
} from './gedeeld'
import { FactuurVenster } from './factuur-venster'
import { InstellingenPaneel, type InstellingenDeel } from './instellingen-paneel'
import { useNieuwste } from '@/lib/laatste-vraag'
import { LaadFout } from '@/components/ui/laad-fout'
import { vloei } from '@/lib/beweging'

const BEDRIJF_FILTERS: { key: EntiteitFilter; label: string }[] = [
  { key: 'alle', label: 'Alle bedrijven' },
  ...ENTITEITEN.map((e) => ({ key: e.key as EntiteitFilter, label: e.label })),
  { key: 'geen', label: 'Nog te kiezen' },
]
const STAP_ICOON: Record<VerwerkStap, { icoon: typeof Send; chip: string }> = {
  nakijken: { icoon: AlertTriangle, chip: 'bg-amber-100 text-amber-800' },
  versturen: { icoon: Send, chip: 'bg-gray-900 text-white' },
  zelf: { icoon: Download, chip: 'bg-gray-100 text-gray-700' },
}

/**
 * Aankoopfacturen: facturen uit de mail, Gmail of opgeladen. Te verwerken staat
 * per stap (eerst nakijken, klaar voor Clearfacts, zelf doen); één klik op
 * Naar Clearfacts mailt de pdf naar het aankoopadres van Clearfacts.
 */
export function AankoopfacturenClient({ begin, gmailMelding }: { begin: Data; gmailMelding?: string | null }) {
  const [status, setStatus] = useState<AankoopStatus>('te_verwerken')
  const [entiteit, setEntiteit] = useState<EntiteitFilter>('alle')
  const [data, setData] = useState<Data>(begin)
  const [zoek, setZoek] = useState('')
  const [laden, setLaden] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [ophalen, setOphalen] = useState(false)
  const [opladen, setOpladen] = useState<string | null>(null)
  const [sleep, setSleep] = useState(false)
  const [melding, setMelding] = useState<Melding | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const [selectie, setSelectie] = useState<Set<string>>(new Set())
  const [reeks, setReeks] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [instellingen, setInstellingen] = useState<InstellingenDeel | null>(null)
  const versie = useRef(0)
  const meldTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bestandIn = useRef<HTMLInputElement>(null)

  const meld = useCallback((m: Melding) => {
    setMelding(m)
    if (meldTimer.current) clearTimeout(meldTimer.current)
    meldTimer.current = setTimeout(() => setMelding(null), m.fout ? 12000 : 7000)
  }, [])

  useEffect(() => {
    if (!gmailMelding) return
    const t: Record<string, Melding> = {
      gekoppeld: { tekst: 'Gmail is gekoppeld. De facturen van de voorbije maand komen er binnen 10 minuten bij.' },
      geweigerd: { tekst: 'Je gaf Google geen toestemming. Er is niets gekoppeld.', fout: true },
      mislukt: { tekst: 'Gmail koppelen lukte niet. Probeer opnieuw.', fout: true },
    }
    if (t[gmailMelding]) meld(t[gmailMelding])
    try { window.history.replaceState(null, '', '/admin/aankoopfacturen') } catch { /* niet erg */ }
  }, [gmailMelding, meld])

  const laad = useCallback(async (s: AankoopStatus, e: EntiteitFilter, q: string) => {
    const mijn = ++versie.current
    setLaden(true)
    try {
      const r = await fetch(`${API}?status=${s}&entiteit=${e}${q ? `&zoek=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (mijn !== versie.current) return
      if (!r.ok || !j) throw new Error(j?.error ?? 'De lijst kon niet geladen worden.')
      setData(j as Data)
      setMislukt(false)
    } catch (err) {
      if (mijn === versie.current) { setMislukt(true); meld({ tekst: err instanceof Error ? err.message : 'De lijst kon niet geladen worden.', fout: true }) }
    } finally {
      if (mijn === versie.current) setLaden(false)
    }
  }, [meld])
  const herlaad = useNieuwste(() => laad(status, entiteit, zoek.trim()))

  // Zoeken wacht even na het typen; een andere tab of filter laadt meteen.
  const eerste = useRef(true)
  useEffect(() => {
    if (eerste.current) { eerste.current = false; return }
    setSelectie(new Set())
    const t = setTimeout(() => { void laad(status, entiteit, zoek.trim()) }, zoek ? 250 : 0)
    return () => clearTimeout(t)
  }, [status, entiteit, zoek, laad])

  const vervang = (f: AankoopFactuur) => setData((d) => ({ ...d, facturen: d.facturen.map((x) => (x.id === f.id ? f : x)) }))
  /** Facturen uit de lijst halen en de tellers mee aanpassen. */
  const haalWeg = (weg: AankoopFactuur[], naar: AankoopStatus) => {
    const ids = new Set(weg.map((f) => f.id))
    setData((d) => {
      const tellers = { ...d.tellers }
      for (const f of weg) { tellers[f.status] = Math.max(0, tellers[f.status] - 1); tellers[naar] += 1 }
      return { ...d, facturen: d.facturen.filter((x) => !ids.has(x.id)), tellers }
    })
    setSelectie((s) => { const n = new Set(s); ids.forEach((i) => n.delete(i)); return n })
  }

  const zet = async (f: AankoopFactuur, nieuw: AankoopStatus, stil = false): Promise<boolean> => {
    setBezig(f.id)
    haalWeg([f], nieuw)
    try {
      await post({ actie: 'status', id: f.id, status: nieuw })
      if (!stil) {
        const tekst = nieuw === 'verwerkt' ? `${naamVan(f)} staat bij Verwerkt.` : nieuw === 'geen_factuur' ? `${naamVan(f)} staat bij Geen factuur.` : `${naamVan(f)} staat terug bij Te verwerken.`
        meld({ tekst, terug: () => { setMelding(null); void zet({ ...f, status: nieuw }, f.status, true).then(() => herlaad()) } })
      }
      return true
    } catch (e) {
      meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true })
      void herlaad()
      return false
    } finally { setBezig(null) }
  }

  const stuur = async (f: AankoopFactuur): Promise<boolean> => {
    setBezig(f.id)
    try {
      await post({ actie: 'clearfacts', id: f.id })
      haalWeg([f], 'verwerkt')
      meld({ tekst: `${naamVan(f)} is naar Clearfacts gestuurd. Je vindt hem bij Verwerkt.` })
      return true
    } catch (e) {
      meld({ tekst: `${naamVan(f)}: ${e instanceof Error ? e.message : 'doorsturen lukte niet.'}`, fout: true })
      void herlaad()
      return false
    } finally { setBezig(null) }
  }

  const kiesEntiteit = async (f: AankoopFactuur, e: Entiteit | null) => {
    setBezig(f.id)
    vervang({ ...f, entiteit: e, entiteit_bron: e ? 'hand' : null })
    try {
      const j = await post<{ factuur: AankoopFactuur }>({ actie: 'entiteit', id: f.id, entiteit: e })
      vervang(j.factuur)
    } catch (err) { vervang(f); meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) } finally { setBezig(null) }
  }
  const kiesSoort = async (f: AankoopFactuur, soort: string) => {
    vervang({ ...f, kost_soort: soort, kost_soort_bron: 'hand' })
    try {
      const j = await post<{ factuur: AankoopFactuur }>({ actie: 'soort', id: f.id, soort })
      vervang(j.factuur)
    } catch (err) { vervang(f); meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }
  const nagekeken = async (f: AankoopFactuur) => {
    setBezig(f.id)
    vervang({ ...f, twijfel: false })
    try {
      const j = await post<{ factuur: AankoopFactuur }>({ actie: 'nagekeken', id: f.id })
      vervang(j.factuur)
    } catch (err) { vervang(f); meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) } finally { setBezig(null) }
  }

  /** Meerdere facturen na elkaar: naar Clearfacts, of een andere status. */
  const doeMeerdere = async (lijst: AankoopFactuur[], wat: 'clearfacts' | AankoopStatus) => {
    if (!lijst.length) return
    let ok = 0
    const gelukt: AankoopFactuur[] = []
    const fouten: string[] = []
    for (let i = 0; i < lijst.length; i++) {
      const f = lijst[i]
      setReeks(`${wat === 'clearfacts' ? 'Versturen' : 'Bezig'}: ${i + 1} van ${lijst.length}`)
      try {
        if (wat === 'clearfacts') await post({ actie: 'clearfacts', id: f.id })
        else await post({ actie: 'status', id: f.id, status: wat })
        ok++
        gelukt.push(f)
        haalWeg([f], wat === 'clearfacts' ? 'verwerkt' : wat)
      } catch (e) { fouten.push(`${naamVan(f)}: ${e instanceof Error ? e.message : 'niet gelukt'}`) }
    }
    setReeks(null)
    setSelectie(new Set())
    const aantal = ok === 1 ? '1 factuur' : `${ok} facturen`
    const tekst = wat === 'clearfacts' ? `${aantal} naar Clearfacts gestuurd.` : wat === 'verwerkt' ? `${aantal} bij Verwerkt gezet.` : wat === 'geen_factuur' ? `${aantal} bij Geen factuur gezet.` : `${aantal} terug bij Te verwerken.`
    const terug = wat !== 'clearfacts' && gelukt.length ? () => {
      setMelding(null)
      void (async () => { for (const f of gelukt) await post({ actie: 'status', id: f.id, status: f.status }).catch(() => null); await herlaad() })()
    } : undefined
    meld({ tekst: fouten.length ? `${ok ? `${tekst} ` : ''}Niet gelukt: ${fouten.join(' · ')}` : tekst, fout: fouten.length > 0, terug })
    if (fouten.length) void herlaad()
  }

  const haalOp = async () => {
    setOphalen(true)
    try {
      const j = await post<{ rondes: { mailbox: string; nieuw: number; fout: string | null; klaar: boolean; overgeslagen: string | null }[] }>({ actie: 'ophalen' })
      const nieuw = j.rondes.reduce((s, x) => s + x.nieuw, 0)
      const fout = j.rondes.find((x) => x.fout)
      const loopt = j.rondes.some((x) => !x.klaar && !x.fout)
      const deel = nieuw === 0 ? 'Geen nieuwe facturen' : nieuw === 1 ? '1 nieuwe factuur' : `${nieuw} nieuwe facturen`
      meld({
        tekst: `${deel}.${loopt ? ' Er staat nog meer klaar, dat volgt binnen een paar minuten.' : ''}${fout ? ` ${fout.mailbox} leest niet: bekijk het bij Instellingen.` : ''}`,
        fout: !!fout && nieuw === 0,
      })
      await herlaad()
    } catch (e) {
      meld({ tekst: e instanceof Error ? e.message : 'Ophalen lukte niet.', fout: true })
    } finally { setOphalen(false) }
  }

  /** Pdf's rechtstreeks in de opslag zetten en laten lezen, één voor één. */
  const laadOp = async (bestanden: File[]) => {
    const pdfs = bestanden.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf')
    if (!pdfs.length) { meld({ tekst: 'Enkel pdf-bestanden. Sla een foto of Word-bestand eerst op als pdf.', fout: true }); return }
    let nieuw = 0
    const dubbels: string[] = []
    const fouten: string[] = []
    for (let i = 0; i < pdfs.length; i++) {
      const f = pdfs[i]
      setOpladen(pdfs.length > 1 ? `${i + 1} van ${pdfs.length}: ${f.name}` : f.name)
      try {
        const link = await post<{ bucket: string; pad: string; token: string }>({ actie: 'upload-link', naam: f.name, grootte: f.size })
        const { error } = await createClient().storage.from(link.bucket).uploadToSignedUrl(link.pad, link.token, f, { contentType: 'application/pdf', upsert: false })
        if (error) throw new Error('Opladen lukte niet.')
        const j = await post<{ factuur?: AankoopFactuur; dubbel?: { leverancier: string | null; factuurnummer: string | null } }>({ actie: 'opgeladen', pad: link.pad, naam: f.name })
        if (j.factuur) nieuw++
        else if (j.dubbel) dubbels.push(`${j.dubbel.leverancier ?? f.name}${j.dubbel.factuurnummer ? ` ${j.dubbel.factuurnummer}` : ''}`)
      } catch (e) {
        fouten.push(`${f.name}: ${e instanceof Error ? e.message : 'niet gelukt'}`)
      }
    }
    setOpladen(null)
    const delen = [
      nieuw ? `${nieuw === 1 ? '1 factuur' : `${nieuw} facturen`} toegevoegd` : null,
      dubbels.length ? `al in de app: ${dubbels.join(', ')}` : null,
      fouten.length ? fouten.join(' · ') : null,
    ].filter(Boolean)
    meld({ tekst: `${delen.join('. ')}.`, fout: fouten.length > 0 && nieuw === 0 })
    if (nieuw && status !== 'te_verwerken') setStatus('te_verwerken')
    else void herlaad()
  }

  const dag = vandaag()
  const groepen = useMemo(() => (status === 'te_verwerken' ? perStap(data.facturen, data.clearfacts) : null), [status, data.facturen, data.clearfacts])
  /** De volgorde op het scherm (ook voor Vorige en Volgende in het venster). */
  const volgorde = useMemo(() => (groepen ? groepen.flatMap((g) => g.facturen) : data.facturen), [groepen, data.facturen])
  const totaal = useMemo(() => {
    const eur = data.facturen.filter((f) => (f.munt ?? 'EUR') === 'EUR' && f.bedrag_incl !== null)
    return eur.length ? eur.reduce((s, f) => s + (f.bedrag_incl ?? 0), 0) : null
  }, [data.facturen])
  const gekozen = volgorde.filter((f) => selectie.has(f.id))
  const teVersturen = gekozen.filter((f) => clearfactsStand(f, data.clearfacts).kan)
  const kies = (id: string, aan: boolean) => setSelectie((s) => { const n = new Set(s); if (aan) n.add(id); else n.delete(id); return n })

  return (
    <div
      className="space-y-5 animate-fade-in relative pb-24"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setSleep(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setSleep(false) }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setSleep(false); void laadOp(Array.from(e.dataTransfer.files)) }}
    >
      {sleep && (
        <div className="absolute inset-0 z-20 rounded-2xl border-2 border-dashed border-gray-900 bg-white/85 flex items-center justify-center pointer-events-none">
          <p className="text-base font-semibold flex items-center gap-2"><Upload className="h-5 w-5" />Laat los om de pdf&apos;s op te laden</p>
        </div>
      )}

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold">Aankoopfacturen</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">Facturen van leveranciers. Kijk ze na en stuur ze met één klik naar Clearfacts.</p>
        </div>
        <div className="flex items-center gap-2">
          <input ref={bestandIn} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; if (l.length) void laadOp(l) }} />
          <button type="button" onClick={() => bestandIn.current?.click()} disabled={!!opladen} className="btn-secondary text-sm" title="Of sleep pdf's op deze pagina">
            {opladen ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Pdf opladen
          </button>
          <button type="button" onClick={() => setInstellingen('clearfacts')} className="btn-secondary text-sm" aria-label="Instellingen">
            <Settings className="h-4 w-4" /><span className="hidden sm:inline">Instellingen</span>
          </button>
        </div>
      </div>

      <BronStatus data={data} ophalen={ophalen} onLees={() => { void haalOp() }} onOpen={() => setInstellingen('bronnen')} />

      {opladen && (
        <div className="card-base !py-3 flex items-center gap-2 text-sm text-gray-700"><Loader2 className="h-4 w-4 animate-spin" />Pdf lezen: {opladen}</div>
      )}

      <PortaalSeintje data={data} onOpladen={() => bestandIn.current?.click()} onBeheren={() => setInstellingen('websites')} />

      <div className="flex items-center gap-2 flex-wrap">
        <div className="tab-strook w-full sm:w-auto" role="tablist" aria-label="Status">
          {STATUSSEN.map((s) => (
            <button key={s.key} type="button" role="tab" aria-selected={status === s.key} onClick={() => setStatus(s.key)} className="tab-pil flex-1 sm:flex-none justify-center px-2.5 sm:px-3.5">
              {s.label}{data.tellers[s.key] > 0 && <span className="tabular-nums opacity-80">{data.tellers[s.key]}</span>}
            </button>
          ))}
        </div>
        <label className="relative flex-1 min-w-[180px] max-w-xs">
          <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input {...zoekVeld('aankoopfacturen-zoeken')} value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek leverancier of nummer" className="input-base pl-9" />
        </label>
        <select aria-label="Bedrijf" value={entiteit} onChange={(e) => setEntiteit(e.target.value as EntiteitFilter)} className={`input-base w-auto ${entiteit === 'alle' ? '' : 'border-gray-900'}`}>
          {BEDRIJF_FILTERS.filter((f) => f.key !== 'geen' || data.perEntiteit.geen > 0 || entiteit === 'geen').map((f) => (
            <option key={f.key} value={f.key}>{f.label} ({data.perEntiteit[f.key]})</option>
          ))}
        </select>
        {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
      </div>

      <div className={`transition-opacity ${laden ? 'opacity-60' : ''}`}>
        {mislukt ? (
          <LaadFout opnieuw={herlaad} />
        ) : data.facturen.length === 0 ? (
          <Leeg status={status} zoek={!!zoek} />
        ) : groepen ? (
          <div className="space-y-7">
            <p className="text-sm text-gray-600">
              {data.facturen.length === 1 ? '1 factuur' : `${data.facturen.length} facturen`} te verwerken{totaal !== null && <> · samen <b className="font-semibold tabular-nums text-gray-900">{bedragTekst(totaal, 'EUR')}</b></>}
            </p>
            {groepen.filter((g) => g.facturen.length > 0).map((g) => {
              const info = VERWERK_STAPPEN.find((s) => s.key === g.stap)!
              const I = STAP_ICOON[g.stap]
              const alle = g.facturen.every((f) => selectie.has(f.id))
              return (
                <section key={g.stap} className="space-y-2.5" aria-label={info.titel}>
                  <div className="flex items-center gap-3">
                    <span className={`h-8 w-8 rounded-xl flex items-center justify-center shrink-0 ${I.chip}`}><I.icoon className="h-4 w-4" /></span>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-semibold text-gray-900">{info.titel} <span className="tabular-nums text-gray-400 font-normal">{g.facturen.length}</span></h2>
                      <p className="text-xs text-gray-500">{info.uitleg}</p>
                    </div>
                    {g.facturen.length > 1 && (
                      <button type="button" onClick={() => setSelectie((s) => { const n = new Set(s); g.facturen.forEach((f) => (alle ? n.delete(f.id) : n.add(f.id))); return n })}
                        className="text-xs text-gray-500 hover:text-gray-900 shrink-0">{alle ? 'Niets selecteren' : 'Alles selecteren'}</button>
                    )}
                  </div>
                  <ul ref={vloei} className="space-y-2">
                    {g.facturen.map((f) => (
                      <FactuurKaart key={f.id} f={f} data={data} dag={dag} bezig={bezig === f.id || !!reeks}
                        gekozen={selectie.has(f.id)} onKies={(aan) => kies(f.id, aan)} onOpen={() => setOpen(f.id)}
                        onStuur={() => { void stuur(f) }} onZet={(s) => { void zet(f, s) }} onEntiteit={(e) => { void kiesEntiteit(f, e) }} />
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        ) : (
          <ul ref={vloei} className="space-y-2">
            {data.facturen.map((f) => (
              <FactuurKaart key={f.id} f={f} data={data} dag={dag} bezig={bezig === f.id} onOpen={() => setOpen(f.id)}
                onStuur={() => { void stuur(f) }} onZet={(s) => { void zet(f, s) }} onEntiteit={(e) => { void kiesEntiteit(f, e) }} />
            ))}
          </ul>
        )}
      </div>

      {open && (
        <FactuurVenster lijst={volgorde} id={open} data={data} dag={dag} bezig={!!bezig}
          acties={{ stuur, zet: (f, s) => zet(f, s), entiteit: kiesEntiteit, soort: kiesSoort, nagekeken }}
          onNaar={setOpen} onInstellingen={() => { setOpen(null); setInstellingen('clearfacts') }} />
      )}
      {instellingen && (
        <InstellingenPaneel data={data} deel={instellingen} onSluit={() => setInstellingen(null)}
          onRegimes={(r) => setData((d) => ({ ...d, regimes: r }))} onClearfacts={(c) => setData((d) => ({ ...d, clearfacts: c }))}
          onKlaar={() => { void herlaad() }} meld={meld} />
      )}

      <NaarBody>
        <div className="fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4 pointer-events-none">
          {melding && (
            <div role="status" className={`m-op pointer-events-auto max-w-xl w-full sm:w-auto rounded-2xl px-4 py-3 text-sm flex items-center gap-3 shadow-xl border ${melding.fout ? 'bg-red-50 border-red-200 text-red-800' : 'bg-gray-900 border-gray-900 text-white'}`}>
              {melding.fout ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
              <span className="flex-1">{melding.tekst}</span>
              {melding.terug && <button type="button" onClick={melding.terug} className="font-semibold underline underline-offset-2 shrink-0">Ongedaan maken</button>}
              <button type="button" onClick={() => setMelding(null)} className="opacity-60 hover:opacity-100 shrink-0" aria-label="Sluiten"><X className="h-4 w-4" /></button>
            </div>
          )}
          {status === 'te_verwerken' && (gekozen.length > 0 || reeks) && !open && (
            <div className="m-op pointer-events-auto glas rounded-2xl shadow-xl px-3 py-2.5 flex items-center gap-2 flex-wrap justify-center max-w-full">
              {reeks ? (
                <span className="text-sm font-medium flex items-center gap-2 px-2"><Loader2 className="h-4 w-4 animate-spin" />{reeks}</span>
              ) : (
                <>
                  <span className="text-sm font-medium px-2 tabular-nums">{gekozen.length} geselecteerd</span>
                  <button type="button" disabled={!teVersturen.length} onClick={() => { void doeMeerdere(teVersturen, 'clearfacts') }} className="btn-primary text-sm"
                    title={teVersturen.length < gekozen.length ? `${gekozen.length - teVersturen.length} kunnen nog niet naar Clearfacts (bedrijf of adres ontbreekt)` : undefined}>
                    <Send className="h-4 w-4" />Naar Clearfacts{teVersturen.length !== gekozen.length ? ` (${teVersturen.length})` : ''}
                  </button>
                  <button type="button" onClick={() => { void doeMeerdere(gekozen, 'verwerkt') }} className="btn-secondary text-sm"><Check className="h-4 w-4" />Staat al in Clearfacts</button>
                  <button type="button" onClick={() => { void doeMeerdere(gekozen, 'geen_factuur') }} className="btn-secondary text-sm"><Ban className="h-4 w-4" />Geen factuur</button>
                  <button type="button" onClick={() => setSelectie(new Set())} className="p-2 rounded-full hover:bg-black/[0.05]" aria-label="Selectie wissen"><X className="h-4 w-4" /></button>
                </>
              )}
            </div>
          )}
        </div>
      </NaarBody>
    </div>
  )
}

/** Eén factuur in de lijst. Klik = het venster met de pdf. */
function FactuurKaart({ f, data, dag, bezig, gekozen, onKies, onOpen, onStuur, onZet, onEntiteit }: {
  f: AankoopFactuur; data: Data; dag: string; bezig: boolean; gekozen?: boolean; onKies?: (aan: boolean) => void
  onOpen: () => void; onStuur: () => void; onZet: (s: AankoopStatus) => void; onEntiteit: (e: Entiteit) => void
}) {
  const stap = f.status === 'te_verwerken' ? verwerkStap(f, data.clearfacts) : null
  const bedrag = bedragTekst(f.bedrag_incl, f.munt)
  const verwerkt = f.status === 'verwerkt' ? verwerktRegel(f) : null
  const peppol = stap?.stap === 'versturen' && isBelgischeLeverancier(f.leverancier_btw) && f.clearfacts_status !== 'fout'
  const meta = [
    f.factuurnummer ? `Nr ${f.factuurnummer}` : null,
    f.factuurdatum ? datum(f.factuurdatum) : `ontvangen ${datum(f.ontvangen_op)}`,
    kortBedrijf(f.entiteit),
    herkomstVan(f),
  ].filter(Boolean).join(' · ')
  const knopKlein = 'text-xs px-3 py-1.5'

  const acties = (() => {
    if (f.status === 'verwerkt') return (
      <>
        <button type="button" onClick={onOpen} className={`btn-secondary ${knopKlein}`}><Eye className="h-3.5 w-3.5" />Bekijken</button>
        <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className={`btn-secondary ${knopKlein}`} title="Terug naar Te verwerken"><RotateCcw className="h-3.5 w-3.5" />Terugzetten</button>
      </>
    )
    if (f.status === 'geen_factuur') return (
      <>
        <button type="button" onClick={onOpen} className={`btn-secondary ${knopKlein}`}><Eye className="h-3.5 w-3.5" />Bekijken</button>
        <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className={`btn-secondary ${knopKlein}`}><RotateCcw className="h-3.5 w-3.5" />Toch een factuur</button>
      </>
    )
    if (stap?.stap === 'zelf') return (
      <>
        <a href={`${API}?bestand=${f.id}&download=1`} className={`btn-secondary ${knopKlein}`}><Download className="h-3.5 w-3.5" />Downloaden</a>
        <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className={`btn-primary ${knopKlein}`}>
          {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Staat in Clearfacts
        </button>
      </>
    )
    if (stap?.stap === 'nakijken') return f.twijfel ? (
      <button type="button" onClick={onOpen} className={`btn-primary ${knopKlein}`}><Eye className="h-3.5 w-3.5" />Nakijken</button>
    ) : (
      <>
        <BedrijfKeuze waarde={f.entiteit} bezig={bezig} onKies={onEntiteit} />
        <button type="button" onClick={onOpen} className={`btn-secondary ${knopKlein}`}><Eye className="h-3.5 w-3.5" />Bekijken</button>
      </>
    )
    return (
      <>
        <button type="button" onClick={onOpen} className={`btn-secondary ${knopKlein}`}><Eye className="h-3.5 w-3.5" />Bekijken</button>
        {peppol && <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className={`btn-secondary ${knopKlein}`} title="Afvinken zonder te mailen"><Check className="h-3.5 w-3.5" />Staat er al in</button>}
        <button type="button" disabled={bezig || f.clearfacts_status === 'bezig'} onClick={onStuur} className={`btn-primary ${knopKlein}`}
          title={f.entiteit && data.clearfacts[f.entiteit].adres ? `De pdf mailen naar ${data.clearfacts[f.entiteit].adres}` : undefined}>
          {bezig || f.clearfacts_status === 'bezig' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          {f.clearfacts_status === 'fout' ? 'Opnieuw naar Clearfacts' : 'Naar Clearfacts'}
        </button>
      </>
    )
  })()

  return (
    <li className={`card-base !p-0 transition-shadow ${gekozen ? 'ring-2 ring-gray-900' : ''}`}>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3.5">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {onKies && (
            <input type="checkbox" checked={!!gekozen} onChange={(e) => onKies(e.target.checked)} aria-label={`${titelVan(f)} selecteren`}
              className="mt-1 h-4 w-4 shrink-0 accent-gray-900 cursor-pointer" />
          )}
          <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left group">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-gray-900 group-hover:underline underline-offset-2 break-words">{titelVan(f)}</span>
              {f.creditnota && <span className="text-[11px] font-medium rounded-full border px-2 py-0.5 bg-blue-50 text-blue-700 border-blue-200">Creditnota</span>}
              <VervalBadge f={f} dag={dag} />
            </span>
            {f.omschrijving && <span className="block text-sm text-gray-600 mt-0.5 line-clamp-1">{f.omschrijving}</span>}
            <span className="block text-xs text-gray-500 mt-1">{meta}</span>
            {stap?.reden && (
              <span className={`mt-1.5 flex items-start gap-1.5 text-xs ${f.clearfacts_status === 'fout' ? 'text-red-700' : 'text-amber-800'}`}>
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />{stap.reden}
              </span>
            )}
            {verwerkt && (
              <span className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-700">
                {verwerkt.soort === 'clearfacts' ? <Send className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                {verwerkt.soort === 'clearfacts' ? 'Naar Clearfacts gestuurd' : 'Afgevinkt'}{verwerkt.wanneer ? ` op ${uur(verwerkt.wanneer)}` : ''}{verwerkt.door ? ` door ${verwerkt.door}` : ''}
              </span>
            )}
            {f.status === 'geen_factuur' && f.lees_fout && <span className="mt-1.5 block text-xs text-gray-500">{f.lees_fout}</span>}
          </button>
        </div>
        <div className={`flex items-center gap-3 justify-between sm:justify-end shrink-0 ${onKies ? 'pl-7 sm:pl-0' : ''}`}>
          {bedrag && <span className="text-base font-semibold tabular-nums text-gray-900 whitespace-nowrap">{bedrag}</span>}
          <div className="flex items-center gap-1.5 flex-wrap justify-end">{acties}</div>
        </div>
      </div>
    </li>
  )
}

/** Eén regel: wanneer de mail het laatst gelezen werd, of welke bron niet leest. */
function BronStatus({ data, ophalen, onLees, onOpen }: { data: Data; ophalen: boolean; onLees: () => void; onOpen: () => void }) {
  const bronnen = [
    ...data.mailboxen.filter((m) => m.gekoppeld).map((m) => ({ adres: m.adres, fout: m.fout, laatst: m.laatst_gelezen_op })),
    ...data.gmails.map((g) => ({ adres: g.adres, fout: g.fout, laatst: g.laatst_gelezen_op })),
  ]
  const fouten = bronnen.filter((b) => b.fout)
  const laatst = bronnen.map((b) => b.laatst).filter((x): x is string => !!x).sort().pop() ?? null
  const lees = (
    <button type="button" onClick={onLees} disabled={ophalen} className="inline-flex items-center gap-1.5 font-medium text-gray-700 hover:text-gray-900 disabled:opacity-60">
      {ophalen ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}{ophalen ? 'Mail lezen…' : 'Nu lezen'}
    </button>
  )
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-sm text-gray-500">
        <Bol toon={fouten.length ? 'geel' : 'groen'} />
        <span>{laatst ? `Mail gelezen ${kloktijd(laatst)}` : 'Mail wordt binnen 10 minuten gelezen'} · {bronnen.length === 1 ? '1 bron' : `${bronnen.length} bronnen`}</span>
        <span className="text-gray-300">·</span>
        {lees}
      </div>
      {fouten.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 flex items-start gap-2.5 flex-wrap">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-[200px] space-y-0.5">
            {fouten.map((b) => <p key={b.adres}><b className="font-semibold">{b.adres}</b> leest niet: {(b.fout ?? '').split(/\.\s/)[0].replace(/\.$/, '')}.</p>)}
          </div>
          <button type="button" onClick={onOpen} className="font-semibold underline underline-offset-2 shrink-0">Bekijken</button>
        </div>
      )}
    </div>
  )
}

/** Enkel als er een factuur op een website ontbreekt. Beheren gebeurt bij Instellingen. */
function PortaalSeintje({ data, onOpladen, onBeheren }: { data: Data; onOpladen: () => void; onBeheren: () => void }) {
  const aandacht = data.portalen.filter((p) => p.stand.soort !== 'ok')
  if (!aandacht.length) return null
  return (
    <section className="card-base !p-0">
      <div className="px-4 py-3 flex items-center gap-2.5">
        <span className="h-8 w-8 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center shrink-0"><Globe className="h-4 w-4" /></span>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold text-sm text-gray-900">Facturen op een website ophalen</h2>
          <p className="text-xs text-gray-500">Download ze op hun website en sleep de pdf op deze pagina.</p>
        </div>
        <button type="button" onClick={onBeheren} className="text-xs text-gray-500 hover:text-gray-900 shrink-0">Beheren</button>
      </div>
      <ul className="border-t border-gray-100 divide-y divide-gray-100">
        {aandacht.map((p) => (
          <li key={p.id} className="px-4 py-2.5 flex items-center gap-2 flex-wrap">
            <span className="font-medium text-sm min-w-[100px]">{p.naam}</span>
            <span className={`text-[11px] rounded-full border px-2 py-0.5 ${TOON[p.stand.toon]}`}>{p.stand.tekst}</span>
            <span className="flex-1" />
            {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs px-3 py-1.5"><ExternalLink className="h-3.5 w-3.5" />Facturenpagina</a>}
            <button type="button" onClick={onOpladen} className="btn-secondary text-xs px-3 py-1.5"><Upload className="h-3.5 w-3.5" />Opladen</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Leeg({ status, zoek }: { status: AankoopStatus; zoek: boolean }) {
  if (zoek) return <div className="card-base text-center py-10"><Search className="h-7 w-7 text-gray-300 mx-auto" /><p className="text-sm text-gray-600 mt-2">Niets gevonden.</p></div>
  if (status === 'te_verwerken') return (
    <div className="card-base text-center py-12">
      <CheckCircle2 className="h-9 w-9 text-emerald-500 mx-auto" />
      <p className="text-base font-semibold text-gray-900 mt-3">Alles is verwerkt</p>
      <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">Nieuwe facturen uit de mail komen hier vanzelf bij. Een pdf van een website sleep je gewoon op deze pagina.</p>
    </div>
  )
  return (
    <div className="card-base text-center py-10">
      <Inbox className="h-7 w-7 text-gray-300 mx-auto" />
      <p className="text-sm text-gray-600 mt-2">{status === 'verwerkt' ? 'Nog niets verwerkt.' : 'Hier komen pdf\'s die geen factuur zijn.'}</p>
    </div>
  )
}
