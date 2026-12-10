'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Ban, Check, ChevronDown, Download, ExternalLink, Eye, FileText, Globe, Inbox, Loader2, Mail, Pencil, Plus, RefreshCw, RotateCcw, Search, Send, Upload, X,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { zoekVeld } from '@/lib/zoekveld'
import {
  ENTITEITEN, RITMES, STATUSSEN, bedragTekst, clearfactsStand, mapNaam, vervalLabel,
  type AankoopFactuur, type AankoopStatus, type ClearfactsInstellingen, type Entiteit, type EntiteitFilter, type Portaal, type PortaalStand, type Ritme,
} from '@/lib/aankoopfacturen/model'
import { BTW_REGIMES, KOST_SOORTEN, aftrekVoor, pctTekst, type BtwRegime, type Regimes } from '@/lib/aankoopfacturen/beroepskosten'

type MailboxStand = { adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null; mappen?: { naam: string; fout: string | null }[]; gevoelig?: boolean; koppelen?: string | null }
type Overgeslagen = { id: string; mailbox: string; map: string | null; van_email: string | null; van_naam: string | null; onderwerp: string | null; bestandsnaam: string; ontvangen_op: string | null; reden: string }
type GmailStand = { adres: string; laatst_gelezen_op: string | null; fout: string | null; gekoppeld_op: string | null }
type PortaalMetStand = Portaal & { stand: PortaalStand }
type Data = {
  facturen: AankoopFactuur[]
  tellers: Record<AankoopStatus, number>
  perEntiteit: Record<EntiteitFilter, number>
  mailboxen: MailboxStand[]
  gmails: GmailStand[]
  portalen: PortaalMetStand[]
  regimes: Regimes
  clearfacts: ClearfactsInstellingen
  overgeslagen: number
}
type Melding = { tekst: string; terug?: () => void; fout?: boolean }

const API = '/api/admin/aankoopfacturen'
const datum = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' }) : null)
const uur = (iso: string | null) => (iso ? new Date(iso).toLocaleString('nl-BE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }) : null)
const vandaag = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const TOON: Record<string, string> = {
  rood: 'bg-red-50 text-red-700 border-red-200',
  geel: 'bg-amber-50 text-amber-800 border-amber-200',
  grijs: 'bg-gray-50 text-gray-600 border-gray-200',
  groen: 'bg-emerald-50 text-emerald-700 border-emerald-200',
}
const FILTERS: { key: EntiteitFilter; label: string }[] = [
  { key: 'alle', label: 'Alle bedrijven' },
  ...ENTITEITEN.map((e) => ({ key: e.key as EntiteitFilter, label: e.label })),
  { key: 'geen', label: 'Nog te kiezen' },
]

async function post<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new Error(j?.error ?? 'Niet gelukt.')
  return j as T
}

/** Aankoopfacturen: uit de mail, Gmail of opgeladen, per bedrijf, downloaden voor Clearfacts en afvinken. */
export function AankoopfacturenClient({ begin, gmailMelding }: { begin: Data; gmailMelding?: string | null }) {
  const [status, setStatus] = useState<AankoopStatus>('te_verwerken')
  const [entiteit, setEntiteit] = useState<EntiteitFilter>('alle')
  const [data, setData] = useState<Data>(begin)
  const [zoek, setZoek] = useState('')
  const [laden, setLaden] = useState(false)
  const [ophalen, setOphalen] = useState(false)
  const [opladen, setOpladen] = useState<string | null>(null)
  const [sleep, setSleep] = useState(false)
  const [melding, setMelding] = useState<Melding | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const versie = useRef(0)
  const meldTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bestandIn = useRef<HTMLInputElement>(null)

  const meld = useCallback((m: Melding) => {
    setMelding(m)
    if (meldTimer.current) clearTimeout(meldTimer.current)
    meldTimer.current = setTimeout(() => setMelding(null), m.fout ? 10000 : 7000)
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
    } catch (err) {
      if (mijn === versie.current) meld({ tekst: err instanceof Error ? err.message : 'De lijst kon niet geladen worden.', fout: true })
    } finally {
      if (mijn === versie.current) setLaden(false)
    }
  }, [meld])
  const herlaad = useCallback(() => laad(status, entiteit, zoek.trim()), [laad, status, entiteit, zoek])

  // Zoeken wacht even na het typen; een andere tab of filter laadt meteen.
  const eerste = useRef(true)
  useEffect(() => {
    if (eerste.current) { eerste.current = false; return }
    const t = setTimeout(() => { void laad(status, entiteit, zoek.trim()) }, zoek ? 250 : 0)
    return () => clearTimeout(t)
  }, [status, entiteit, zoek, laad])

  const vervang = (f: AankoopFactuur) => setData((d) => ({ ...d, facturen: d.facturen.map((x) => (x.id === f.id ? f : x)) }))

  const zet = async (f: AankoopFactuur, nieuw: AankoopStatus, stil = false) => {
    setBezig(f.id)
    const voor = data
    setData((d) => ({
      ...d,
      facturen: d.facturen.filter((x) => x.id !== f.id),
      tellers: { ...d.tellers, [f.status]: Math.max(0, d.tellers[f.status] - 1), [nieuw]: d.tellers[nieuw] + 1 },
    }))
    try {
      await post({ actie: 'status', id: f.id, status: nieuw })
      if (!stil) {
        const naam = `${f.leverancier ?? f.van_naam ?? f.bestandsnaam}${f.factuurnummer ? ` ${f.factuurnummer}` : ''}`
        const tekst = nieuw === 'verwerkt' ? `${naam} staat bij Verwerkt.` : nieuw === 'geen_factuur' ? `${naam} staat bij Geen factuur.` : `${naam} staat terug bij Te verwerken.`
        meld({ tekst, terug: () => { void zetTerug({ ...f, status: nieuw }, f.status) } })
      }
    } catch (e) {
      setData(voor)
      meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true })
    } finally { setBezig(null) }
  }
  const zetTerug = async (f: AankoopFactuur, naar: AankoopStatus) => {
    setMelding(null)
    await zet(f, naar, true)
    void herlaad()
  }

  const kiesEntiteit = async (f: AankoopFactuur, e: Entiteit | null) => {
    setBezig(f.id)
    try {
      const j = await post<{ factuur: AankoopFactuur }>({ actie: 'entiteit', id: f.id, entiteit: e })
      vervang(j.factuur)
      if (entiteit !== 'alle') void herlaad()
    } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) } finally { setBezig(null) }
  }
  const kiesSoort = async (f: AankoopFactuur, soort: string) => {
    vervang({ ...f, kost_soort: soort, kost_soort_bron: 'hand' })
    try {
      const j = await post<{ factuur: AankoopFactuur }>({ actie: 'soort', id: f.id, soort })
      vervang(j.factuur)
    } catch (err) { vervang(f); meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }

  const naarClearfacts = async (f: AankoopFactuur) => {
    setBezig(f.id)
    const naam = `${f.leverancier ?? f.van_naam ?? f.bestandsnaam}${f.factuurnummer ? ` ${f.factuurnummer}` : ''}`
    try {
      await post<{ factuur: AankoopFactuur }>({ actie: 'clearfacts', id: f.id })
      setData((d) => ({
        ...d,
        facturen: d.facturen.filter((x) => x.id !== f.id),
        tellers: { ...d.tellers, te_verwerken: Math.max(0, d.tellers.te_verwerken - 1), verwerkt: d.tellers.verwerkt + 1 },
      }))
      meld({ tekst: `${naam} is doorgemaild naar Clearfacts en staat bij Verwerkt.` })
    } catch (e) {
      meld({ tekst: `${naam}: ${e instanceof Error ? e.message : 'doorsturen lukte niet.'}`, fout: true })
      void herlaad()
    } finally { setBezig(null) }
  }

  const haalOp = async () => {
    setOphalen(true)
    try {
      const j = await post<{ rondes: { mailbox: string; nieuw: number; fout: string | null; klaar: boolean; overgeslagen: string | null }[] }>({ actie: 'ophalen' })
      const nieuw = j.rondes.reduce((s, x) => s + x.nieuw, 0)
      const fout = j.rondes.find((x) => x.fout)?.fout
      const loopt = j.rondes.some((x) => x.overgeslagen) || j.rondes.some((x) => !x.klaar && !x.fout)
      meld({
        tekst: fout ? `Niet alles gelukt: ${fout}` : `${nieuw === 0 ? 'Geen nieuwe facturen' : nieuw === 1 ? '1 nieuwe factuur' : `${nieuw} nieuwe facturen`}${loopt ? '. Er staat nog meer klaar, dat volgt vanzelf binnen een paar minuten.' : '.'}`,
        fout: !!fout,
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
  const totaal = useMemo(() => {
    const eur = data.facturen.filter((f) => (f.munt ?? 'EUR') === 'EUR' && f.bedrag_incl !== null)
    return eur.length ? eur.reduce((s, f) => s + (f.bedrag_incl ?? 0), 0) : null
  }, [data.facturen])

  return (
    <div
      className="space-y-5 animate-fade-in relative"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setSleep(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setSleep(false) }}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setSleep(false); void laadOp(Array.from(e.dataTransfer.files)) }}
    >
      {sleep && (
        <div className="absolute inset-0 z-20 rounded-2xl border-2 border-dashed border-gray-900 bg-white/80 flex items-center justify-center pointer-events-none">
          <p className="text-base font-semibold flex items-center gap-2"><Upload className="h-5 w-5" />Laat los om de pdf&apos;s op te laden</p>
        </div>
      )}

      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold">Aankoopfacturen</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">Facturen uit de mail of opgeladen, per bedrijf klaar voor Clearfacts.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input ref={bestandIn} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ''; if (l.length) void laadOp(l) }} />
          <button type="button" onClick={() => bestandIn.current?.click()} disabled={!!opladen} className="btn-secondary text-sm" title="Of sleep pdf's op deze pagina">
            {opladen ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{opladen ? 'Opladen…' : 'Pdf opladen'}
          </button>
          <button type="button" onClick={haalOp} disabled={ophalen} className="btn-secondary text-sm">
            {ophalen ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{ophalen ? 'Mail lezen…' : 'Nu ophalen'}
          </button>
        </div>
      </div>

      {opladen && <p className="text-sm text-gray-600 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Lezen: {opladen}</p>}

      <Portalen portalen={data.portalen} onOpladen={() => bestandIn.current?.click()} onKlaar={() => { void herlaad() }} meld={meld} />

      <div className="space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="tab-strook" role="tablist">
            {STATUSSEN.map((s) => (
              <button key={s.key} type="button" role="tab" aria-selected={status === s.key} onClick={() => setStatus(s.key)} className="tab-pil">
                {s.label}{data.tellers[s.key] > 0 && <span className="ml-1.5 tabular-nums opacity-70">{data.tellers[s.key]}</span>}
              </button>
            ))}
          </div>
          <label className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input {...zoekVeld('aankoopfacturen-zoeken')} value={zoek} onChange={(e) => setZoek(e.target.value)} placeholder="Zoek leverancier of nummer" className="input-base pl-9" />
          </label>
          {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {FILTERS.filter((f) => f.key !== 'geen' || data.perEntiteit.geen > 0 || entiteit === 'geen').map((f) => (
            <button key={f.key} type="button" onClick={() => setEntiteit(f.key)}
              className={`text-xs rounded-full border px-3 py-1 ${entiteit === f.key ? 'bg-gray-900 text-white border-gray-900' : f.key === 'geen' ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'}`}>
              {f.label}<span className="ml-1.5 tabular-nums opacity-70">{data.perEntiteit[f.key]}</span>
            </button>
          ))}
        </div>
      </div>

      {melding && (
        <div className={`rounded-xl border px-4 py-2.5 text-sm flex items-center gap-3 flex-wrap ${melding.fout ? 'border-red-200 bg-red-50 text-red-800' : 'border-gray-200 bg-white text-gray-800'}`} role="status">
          <span className="flex-1 min-w-[180px]">{melding.tekst}</span>
          {melding.terug && <button type="button" onClick={melding.terug} className="text-sm font-semibold underline underline-offset-2">Ongedaan maken</button>}
          <button type="button" onClick={() => setMelding(null)} className="text-gray-400 hover:text-gray-700" aria-label="Sluiten"><X className="h-4 w-4" /></button>
        </div>
      )}

      {status === 'te_verwerken' && data.facturen.length > 0 && (
        <p className="text-sm text-gray-600">
          {data.facturen.length === 1 ? '1 factuur' : `${data.facturen.length} facturen`} te verwerken{totaal !== null && <> · samen <b className="font-semibold tabular-nums">{bedragTekst(totaal, 'EUR')}</b></>}
        </p>
      )}

      {data.facturen.length === 0 ? (
        <div className="card-base p-8 text-center">
          <Inbox className="h-8 w-8 text-gray-300 mx-auto" />
          <p className="text-sm text-gray-600 mt-2">
            {zoek ? 'Niets gevonden.' : status === 'te_verwerken' ? 'Alles zit in Clearfacts. Nieuwe facturen komen hier vanzelf bij; een pdf van een website sleep je gewoon op deze pagina.' : status === 'verwerkt' ? 'Nog niets verwerkt.' : 'Niets weggezet.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {data.facturen.map((f) => (
            <FactuurRij key={f.id} f={f} dag={dag} bezig={bezig === f.id} regimes={data.regimes} clearfacts={data.clearfacts}
              onZet={(s) => { void zet(f, s) }} onEntiteit={(e) => { void kiesEntiteit(f, e) }} onSoort={(s) => { void kiesSoort(f, s) }}
              onClearfacts={() => { void naarClearfacts(f) }}
              onGedownload={() => setData((d) => ({ ...d, facturen: d.facturen.map((x) => (x.id === f.id ? { ...x, gedownload_op: new Date().toISOString() } : x)) }))} />
          ))}
        </ul>
      )}

      <Bronnen data={data} onRegimes={(r) => setData((d) => ({ ...d, regimes: r }))} onClearfacts={(c) => setData((d) => ({ ...d, clearfacts: c }))} onKlaar={() => { void herlaad() }} meld={meld} />
    </div>
  )
}

function FactuurRij({ f, dag, bezig, regimes, clearfacts, onZet, onEntiteit, onSoort, onClearfacts, onGedownload }: {
  f: AankoopFactuur; dag: string; bezig: boolean; regimes: Regimes; clearfacts: ClearfactsInstellingen
  onZet: (s: AankoopStatus) => void; onEntiteit: (e: Entiteit | null) => void; onSoort: (s: string) => void; onClearfacts: () => void; onGedownload: () => void
}) {
  const cf = clearfactsStand(f, clearfacts)
  const verval = f.status === 'te_verwerken' ? vervalLabel(f.vervaldatum, dag, f.al_betaald, f.factuurdatum) : null
  const titel = f.leverancier ?? f.van_naam ?? f.van_email ?? f.bestandsnaam
  const bedrag = bedragTekst(f.bedrag_incl, f.munt)
  const herkomst = f.mailbox === 'opgeladen' ? `opgeladen${f.opgeladen_door ? ` door ${f.opgeladen_door}` : ''}` : `via ${f.mailbox}${f.map ? ` (${mapNaam(f.map)})` : ''}`
  const aftrek = aftrekVoor(f.kost_soort, regimes[f.entiteit ?? 'bv'], { btwVerlegd: f.btw_verlegd })
  const bronEnt = f.entiteit_bron === 'btw' ? `Volgens het btw-nummer op de factuur${f.klant_btw ? ` (${f.klant_btw})` : ''}`
    : f.entiteit_bron === 'naam' ? `Volgens de naam op de factuur${f.klant_naam ? ` (${f.klant_naam})` : ''}`
    : f.entiteit_bron === 'hand' ? 'Zelf gekozen' : 'Op de factuur staat geen btw-nummer van ons'
  return (
    <li className="card-base px-4 py-3 flex items-start gap-3 flex-wrap sm:flex-nowrap">
      <FileText className="h-5 w-5 text-gray-400 mt-0.5 shrink-0 hidden sm:block" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-semibold text-gray-900 truncate">{titel}</span>
          {f.creditnota && <span className="status-badge bg-blue-50 text-blue-700">Creditnota</span>}
          {verval && <span className={`text-xs rounded-full border px-2 py-0.5 ${TOON[verval.toon]}`}>{verval.tekst}</span>}
          {f.status === 'te_verwerken' && !verval && !f.vervaldatum && <span className="text-xs text-gray-400">Geen vervaldatum</span>}
        </div>
        {f.omschrijving && <p className="text-sm text-gray-700 mt-0.5">{f.omschrijving}</p>}
        <p className="text-xs text-gray-500 mt-1">
          {[
            f.factuurnummer ? `Nr ${f.factuurnummer}` : null,
            f.factuurdatum ? `factuur ${datum(f.factuurdatum)}` : null,
            f.vervaldatum ? `vervalt ${datum(f.vervaldatum)}` : null,
            `ontvangen ${datum(f.ontvangen_op)} ${herkomst}`,
          ].filter(Boolean).join(' · ')}
        </p>

        <div className="mt-2 flex items-center gap-2 flex-wrap">
          <select aria-label="Voor welk bedrijf" value={f.entiteit ?? ''} disabled={bezig} onChange={(e) => onEntiteit(e.target.value ? (e.target.value as Entiteit) : null)}
            className={`text-xs rounded-full border px-2.5 py-1 ${f.entiteit ? 'border-gray-300 text-gray-800 bg-white' : 'border-amber-300 text-amber-800 bg-amber-50'}`} title={bronEnt}>
            <option value="">Welk bedrijf?</option>
            {ENTITEITEN.map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
          </select>
          <select aria-label="Soort beroepskost" value={f.kost_soort ?? ''} onChange={(e) => { if (e.target.value) onSoort(e.target.value) }}
            className="text-xs rounded-full border border-gray-300 px-2.5 py-1 bg-white text-gray-800 max-w-[230px]" title={f.kost_uitleg ?? 'Soort beroepskost'}>
            {!f.kost_soort && <option value="">Soort kost?</option>}
            {KOST_SOORTEN.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          {aftrek && (
            <span className="text-xs text-gray-600" title={f.kost_soort_bron === 'ai' ? 'Voorstel van de AI. Je boekhouder beslist.' : 'Je boekhouder beslist.'}>
              Fiscaal <b className="font-semibold">{pctTekst(aftrek.fiscaal)}</b> · btw terug <b className="font-semibold">{pctTekst(aftrek.btw)}</b>
            </span>
          )}
        </div>
        {aftrek && (aftrek.fiscaal.uitleg || aftrek.btw.uitleg) && (
          <p className="text-[11px] text-gray-500 mt-1">{[aftrek.fiscaal.uitleg, aftrek.btw.uitleg ? `btw: ${aftrek.btw.uitleg}` : null].filter(Boolean).join(' · ')}</p>
        )}

        {f.lees_fout && <p className="text-xs text-amber-700 mt-1">{f.lees_fout}</p>}
        {f.status === 'te_verwerken' && f.clearfacts_status === 'fout' && (
          <p className="text-xs text-red-700 mt-1">Doormailen naar Clearfacts lukte niet{f.clearfacts_fout ? `: ${f.clearfacts_fout}` : ''}. Probeer opnieuw.</p>
        )}
        {f.status === 'te_verwerken' && f.clearfacts_status === 'bezig' && <p className="text-xs text-gray-500 mt-1">Wordt doorgemaild naar Clearfacts…</p>}
        {f.status === 'te_verwerken' && cf.kan && cf.reden && !f.lees_fout && f.clearfacts_status !== 'fout' && <p className="text-xs text-gray-500 mt-1">Niet vanzelf doorgemaild. {cf.reden}.</p>}
        {f.status === 'verwerkt' && f.clearfacts_status === 'verstuurd' && f.clearfacts_op
          ? <p className="text-xs text-emerald-700 mt-1">Doorgemaild naar Clearfacts {uur(f.clearfacts_op)}{f.clearfacts_adres ? ` (${f.clearfacts_adres})` : ''}</p>
          : f.status === 'verwerkt' && f.verwerkt_op && <p className="text-xs text-emerald-700 mt-1">In Clearfacts gezet {uur(f.verwerkt_op)}{f.verwerkt_door ? ` door ${f.verwerkt_door}` : ''}</p>}
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0 w-full sm:w-auto">
        {bedrag && <span className="text-base font-semibold tabular-nums text-gray-900">{bedrag}</span>}
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <a href={`${API}?bestand=${f.id}`} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs px-3 py-1.5" title="Pdf bekijken"><Eye className="h-3.5 w-3.5" />Bekijken</a>
          <a href={`${API}?bestand=${f.id}&download=1`} onClick={onGedownload} className="btn-secondary text-xs px-3 py-1.5" title={f.gedownload_op ? `Al gedownload op ${uur(f.gedownload_op)}` : 'Pdf downloaden'}>
            <Download className="h-3.5 w-3.5" />{f.gedownload_op ? 'Opnieuw' : 'Downloaden'}
          </a>
          {f.status === 'te_verwerken' && cf.kan && (
            <button type="button" disabled={bezig || f.clearfacts_status === 'bezig'} onClick={onClearfacts} className="btn-primary text-xs px-3 py-1.5"
              title={`De pdf mailen naar ${f.entiteit ? clearfacts[f.entiteit].adres ?? '' : ''}`}>
              {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}{f.clearfacts_status === 'fout' ? 'Opnieuw naar Clearfacts' : 'Naar Clearfacts'}
            </button>
          )}
          {f.status === 'te_verwerken' && !cf.kan && (
            <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className="btn-primary text-xs px-3 py-1.5" title="Afvinken: deze factuur zit in Clearfacts">
              {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}In Clearfacts
            </button>
          )}
          {f.status === 'verwerkt' && (
            <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className="btn-secondary text-xs px-3 py-1.5"><RotateCcw className="h-3.5 w-3.5" />Terugzetten</button>
          )}
          {f.status === 'geen_factuur' && (
            <button type="button" disabled={bezig} onClick={() => onZet('te_verwerken')} className="btn-secondary text-xs px-3 py-1.5"><RotateCcw className="h-3.5 w-3.5" />Toch een factuur</button>
          )}
        </div>
        {f.status === 'te_verwerken' && (
          <div className="flex items-center gap-3">
            {cf.kan && (
              <button type="button" disabled={bezig} onClick={() => onZet('verwerkt')} className="text-xs text-gray-400 hover:text-gray-700 inline-flex items-center gap-1" title="Afvinken zonder te mailen">
                <Check className="h-3 w-3" />Staat er al in
              </button>
            )}
            <button type="button" disabled={bezig} onClick={() => onZet('geen_factuur')} className="text-xs text-gray-400 hover:text-gray-700 inline-flex items-center gap-1"><Ban className="h-3 w-3" />Geen factuur</button>
          </div>
        )}
      </div>
    </li>
  )
}

/** Leveranciers met een facturenpagina: wanneer de volgende factuur ontbreekt. */
function Portalen({ portalen, onOpladen, onKlaar, meld }: { portalen: PortaalMetStand[]; onOpladen: () => void; onKlaar: () => void; meld: (m: Melding) => void }) {
  const aandacht = portalen.filter((p) => p.stand.soort !== 'ok').length
  const [open, setOpen] = useState(aandacht > 0)
  const [bewerk, setBewerk] = useState<Partial<Portaal> | null>(null)
  const [bezig, setBezig] = useState(false)

  const bewaar = async () => {
    if (!bewerk) return
    setBezig(true)
    try {
      await post({ actie: 'portaal', id: bewerk.id ?? null, naam: bewerk.naam ?? '', link: bewerk.link ?? '', ritme: bewerk.ritme ?? 'maand', entiteit: bewerk.entiteit ?? null })
      setBewerk(null)
      onKlaar()
    } catch (e) { meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true }) } finally { setBezig(false) }
  }
  const verberg = async (p: Portaal) => {
    try { await post({ actie: 'portaal-weg', id: p.id }); onKlaar(); meld({ tekst: `${p.naam} wordt niet meer opgevolgd.` }) } catch (e) { meld({ tekst: e instanceof Error ? e.message : 'Niet gelukt.', fout: true }) }
  }

  return (
    <section className="card-base">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full px-4 py-3 flex items-center gap-2 text-left" aria-expanded={open}>
        <Globe className="h-4 w-4 text-gray-500" />
        <span className="font-semibold text-sm flex-1">Facturen op een website</span>
        {aandacht > 0 ? <span className="text-xs rounded-full border px-2 py-0.5 bg-amber-50 text-amber-800 border-amber-200">{aandacht} op te halen</span>
          : portalen.length > 0 ? <span className="text-xs text-gray-500">alles binnen</span> : <span className="text-xs text-gray-500">Artlist, Metricool, Supabase …</span>}
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-2">
          <p className="text-xs text-gray-500">Sommige leveranciers zetten hun factuur enkel op hun website. De app kan daar niet inloggen, maar zegt wel wanneer de volgende factuur ontbreekt. Download ze daar en sleep ze op deze pagina.</p>
          {portalen.map((p) => (
            <div key={p.id} className="flex items-center gap-2 flex-wrap border-t border-gray-100 pt-2">
              <span className="font-medium text-sm min-w-[110px]">{p.naam}</span>
              {p.entiteit && <span className="text-[11px] text-gray-500">{ENTITEITEN.find((e) => e.key === p.entiteit)?.kort}</span>}
              <span className={`text-xs rounded-full border px-2 py-0.5 ${TOON[p.stand.toon]}`}>{p.stand.tekst}</span>
              <span className="flex-1" />
              {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs px-3 py-1.5"><ExternalLink className="h-3.5 w-3.5" />Facturenpagina</a>}
              {p.stand.soort !== 'ok' && <button type="button" onClick={onOpladen} className="btn-secondary text-xs px-3 py-1.5"><Upload className="h-3.5 w-3.5" />Opladen</button>}
              <button type="button" onClick={() => setBewerk(p)} className="text-gray-400 hover:text-gray-700 p-1" aria-label={`${p.naam} aanpassen`}><Pencil className="h-3.5 w-3.5" /></button>
              <button type="button" onClick={() => { void verberg(p) }} className="text-gray-400 hover:text-gray-700 p-1" aria-label={`${p.naam} niet meer opvolgen`}><X className="h-3.5 w-3.5" /></button>
            </div>
          ))}
          {bewerk ? (
            <div className="border-t border-gray-100 pt-3 grid gap-2 sm:grid-cols-[1fr_1.4fr_auto_auto] items-end">
              <label className="text-xs text-gray-600">Leverancier
                <input value={bewerk.naam ?? ''} onChange={(e) => setBewerk({ ...bewerk, naam: e.target.value })} placeholder="bv. Artlist" className="input-base mt-1" autoFocus />
              </label>
              <label className="text-xs text-gray-600">Link naar hun facturen (mag leeg)
                <input value={bewerk.link ?? ''} onChange={(e) => setBewerk({ ...bewerk, link: e.target.value })} placeholder="https://…" className="input-base mt-1" inputMode="url" />
              </label>
              <label className="text-xs text-gray-600">Hoe vaak
                <select value={bewerk.ritme ?? 'maand'} onChange={(e) => setBewerk({ ...bewerk, ritme: e.target.value as Ritme })} className="input-base mt-1">
                  {RITMES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select>
              </label>
              <label className="text-xs text-gray-600">Bedrijf
                <select value={bewerk.entiteit ?? ''} onChange={(e) => setBewerk({ ...bewerk, entiteit: (e.target.value || null) as Entiteit | null })} className="input-base mt-1">
                  <option value="">Niet gekozen</option>
                  {ENTITEITEN.map((e) => <option key={e.key} value={e.key}>{e.kort}</option>)}
                </select>
              </label>
              <div className="sm:col-span-4 flex gap-2">
                <button type="button" onClick={() => { void bewaar() }} disabled={bezig} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Bewaren</button>
                <button type="button" onClick={() => setBewerk(null)} className="btn-secondary text-sm">Annuleren</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setBewerk({ ritme: 'maand' })} className="text-sm font-medium inline-flex items-center gap-1.5 text-gray-700 hover:text-gray-900 pt-1">
              <Plus className="h-4 w-4" />Leverancier toevoegen
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** Onderaan: welke mailboxen en Gmails gelezen worden, en het btw-regime per bedrijf. */
function Bronnen({ data, onRegimes, onClearfacts, onKlaar, meld }: { data: Data; onRegimes: (r: Regimes) => void; onClearfacts: (c: ClearfactsInstellingen) => void; onKlaar: () => void; meld: (m: Melding) => void }) {
  const zetRegime = async (e: Entiteit, regime: BtwRegime) => {
    try {
      const j = await post<{ regimes: Regimes }>({ actie: 'regime', entiteit: e, regime })
      onRegimes(j.regimes)
    } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }
  const ontkoppel = async (adres: string) => {
    if (!window.confirm(`${adres} niet meer lezen? De facturen die er al uit kwamen blijven staan.`)) return
    try { await post({ actie: 'gmail-ontkoppel', adres }); onKlaar() } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) }
  }
  return (
    <div className="text-xs text-gray-500 space-y-4 pt-2">
      <ClearfactsBlok clearfacts={data.clearfacts} onClearfacts={onClearfacts} meld={meld} />
      <div className="space-y-0.5">
        <p className="label-mono">Wat de app leest</p>
        <p>Enkel lezen: mails blijven ongelezen, niets wordt verplaatst of verwijderd, en in de app open je nooit een mail, enkel de pdf van een factuur.</p>
        {data.mailboxen.map((m) => (
          <div key={m.adres}>
            <p>
              <span className="label-mono">{m.adres}</span>{' '}
              {!m.gekoppeld ? <>· nog niet gekoppeld{m.koppelen ? <>: zet {m.koppelen} in Vercel</> : null}{m.adres.startsWith('invoices@') ? <>. Mails aan dit adres die in info@ binnenkomen tellen wel al mee</> : null}</>
                : m.fout ? <span className="text-red-700">· {m.fout}</span>
                : m.laatst_gelezen_op ? <>· gelezen {uur(m.laatst_gelezen_op)}</> : <>· wordt binnen 10 minuten voor het eerst gelezen</>}
            </p>
            {m.gekoppeld && (
              <p className="pl-3 text-gray-400">
                Inbox{(m.mappen ?? []).map((x) => (x.fout ? `, ${x.naam} (lukt niet)` : `, ${x.naam}`)).join('')}
                {' '}· niet Verzonden, Concepten of Prullenbak
              </p>
            )}
            {m.gevoelig && (
              <p className="pl-3 text-gray-400">Gevoelige mailbox: enkel mails waarvan het onderwerp of de pdf op een factuur lijkt, worden geopend. Van de rest bewaart de app niets.</p>
            )}
          </div>
        ))}
        {data.gmails.map((g) => (
          <p key={g.adres} className="flex items-center gap-1.5 flex-wrap">
            <span className="label-mono">{g.adres}</span>
            {g.fout ? <span className="text-red-700">· {g.fout}</span>
              : g.laatst_gelezen_op ? <span>· gelezen {uur(g.laatst_gelezen_op)}</span> : <span>· wordt binnen 10 minuten voor het eerst gelezen</span>}
            <button type="button" onClick={() => { void ontkoppel(g.adres) }} className="underline underline-offset-2 hover:text-gray-800">Ontkoppelen</button>
          </p>
        ))}
        <a href={`${API}/gmail`} className="inline-flex items-center gap-1.5 font-medium text-gray-700 hover:text-gray-900 pt-1">
          <Mail className="h-3.5 w-3.5" />{data.gmails.length ? 'Nog een Gmail koppelen' : 'Gmail koppelen (bv. nextgenmediabe@gmail.com)'}
        </a>
      </div>
      <OvergeslagenLijst aantal={data.overgeslagen} />
      <div className="space-y-1">
        <p className="label-mono">Btw-regime</p>
        {ENTITEITEN.map((e) => (
          <label key={e.key} className="flex items-center gap-2 flex-wrap">
            <span className="min-w-[150px] text-gray-700">{e.label}</span>
            <select value={data.regimes[e.key]} onChange={(ev) => { void zetRegime(e.key, ev.target.value as BtwRegime) }} className="text-xs rounded-full border border-gray-300 px-2.5 py-1 bg-white text-gray-800">
              {BTW_REGIMES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </label>
        ))}
        <p>Fiscaal en btw terug zijn een voorstel per soort kost, om aan de boekhouder door te geven. Die beslist.</p>
      </div>
    </div>
  )
}

/** Doormailen naar Clearfacts: per bedrijf het aankoopadres, automatisch aan of uit, en Belgische leveranciers ja of nee. */
function ClearfactsBlok({ clearfacts, onClearfacts, meld }: { clearfacts: ClearfactsInstellingen; onClearfacts: (c: ClearfactsInstellingen) => void; meld: (m: Melding) => void }) {
  const [adressen, setAdressen] = useState<Record<Entiteit, string>>({ bv: clearfacts.bv.adres ?? '', eenmanszaak: clearfacts.eenmanszaak.adres ?? '' })
  const [bezig, setBezig] = useState<Entiteit | null>(null)
  const zet = async (e: Entiteit, patch: { adres?: string; aan?: boolean; belgisch?: boolean }) => {
    setBezig(e)
    try {
      const j = await post<{ clearfacts: ClearfactsInstellingen }>({ actie: 'clearfacts-instelling', entiteit: e, ...patch })
      onClearfacts(j.clearfacts)
      setAdressen((a) => ({ ...a, [e]: j.clearfacts[e].adres ?? '' }))
    } catch (err) { meld({ tekst: err instanceof Error ? err.message : 'Niet gelukt.', fout: true }) } finally { setBezig(null) }
  }
  return (
    <div className="space-y-2">
      <p className="label-mono">Naar Clearfacts</p>
      {ENTITEITEN.map((e) => {
        const c = clearfacts[e.key]
        const gewijzigd = adressen[e.key].trim().toLowerCase() !== (c.adres ?? '')
        return (
          <div key={e.key} className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 space-y-2 text-gray-700">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium min-w-[150px]">{e.label}</span>
              <input value={adressen[e.key]} onChange={(ev) => setAdressen((a) => ({ ...a, [e.key]: ev.target.value }))} placeholder={`aankoop-${e.cijfers}@kantoor.clearfacts.be`}
                className="input-base text-xs py-1.5 flex-1 min-w-[240px]" inputMode="email" aria-label={`Clearfacts-adres voor aankopen van ${e.label}`} />
              {gewijzigd && (
                <button type="button" disabled={bezig === e.key} onClick={() => { void zet(e.key, { adres: adressen[e.key] }) }} className="btn-secondary text-xs px-3 py-1.5">
                  {bezig === e.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Bewaren
                </button>
              )}
            </div>
            {c.adres && (
              <div className="flex items-center gap-4 flex-wrap">
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={c.aan} disabled={bezig === e.key} onChange={(ev) => { void zet(e.key, { aan: ev.target.checked }) }} />
                  Nieuwe facturen vanzelf doormailen{c.aan && c.vanaf ? ` (sinds ${datum(c.vanaf)})` : ''}
                </label>
                <label className="inline-flex items-center gap-1.5" title="Belgische leveranciers sturen sinds 2026 via Peppol. Staat jullie administratie op Peppol, dan komt hun factuur al vanzelf in Clearfacts.">
                  <input type="checkbox" checked={c.belgisch} disabled={bezig === e.key || !c.aan} onChange={(ev) => { void zet(e.key, { belgisch: ev.target.checked }) }} />
                  Ook Belgische leveranciers (komen normaal via Peppol)
                </label>
              </div>
            )}
          </div>
        )
      })}
      <p>Enkel facturen waarvan zeker is voor welk bedrijf ze zijn. Twijfelgevallen en oudere facturen stuur je met de knop Naar Clearfacts. Een factuur gaat nooit twee keer.</p>
    </div>
  )
}

/** De pdf's die de app las maar niet bewaarde: om na te kijken dat er geen factuur tussen zat. */
function OvergeslagenLijst({ aantal }: { aantal: number }) {
  const [open, setOpen] = useState(false)
  const [lijst, setLijst] = useState<Overgeslagen[] | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const openen = async () => {
    const nieuw = !open
    setOpen(nieuw)
    if (!nieuw || lijst) return
    try {
      const r = await fetch(`${API}?overgeslagen=1`, { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) throw new Error(j?.error ?? 'Niet gelukt.')
      setLijst(j.overgeslagen as Overgeslagen[])
    } catch (e) { setFout(e instanceof Error ? e.message : 'Niet gelukt.') }
  }
  return (
    <div className="space-y-1">
      <button type="button" onClick={() => { void openen() }} className="inline-flex items-center gap-1.5 font-medium text-gray-700 hover:text-gray-900" aria-expanded={open}>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
        Overgeslagen pdf&apos;s<span className="tabular-nums text-gray-500">{aantal}</span><span className="font-normal text-gray-500">de voorbije 30 dagen</span>
      </button>
      {open && (
        <div className="space-y-1.5 pl-5">
          <p>Pdf&apos;s uit de mail die volgens de app geen factuur aan ons zijn. Zit er toch een factuur tussen, sleep de pdf dan op deze pagina.</p>
          {fout && <p className="text-red-700">{fout}</p>}
          {!lijst && !fout && <p className="flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Laden…</p>}
          {lijst && lijst.length === 0 && <p>Niets overgeslagen.</p>}
          {lijst && lijst.length > 0 && (
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
              {lijst.map((o) => (
                <li key={o.id} className="px-3 py-2">
                  <p className="text-gray-800"><span className="font-medium">{o.van_naam ?? o.van_email ?? 'Onbekende afzender'}</span>{o.onderwerp ? ` · ${o.onderwerp}` : ''}</p>
                  <p className="text-gray-500">
                    {[o.bestandsnaam || null, o.ontvangen_op ? datum(o.ontvangen_op) : null, `${o.mailbox}${o.map ? ` (${o.map})` : ''}`].filter(Boolean).join(' · ')}
                    {' · '}<span className="text-gray-700">{o.reden}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
