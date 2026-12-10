'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Check, Download, Eye, FileText, Inbox, Loader2, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { zoekVeld } from '@/lib/zoekveld'
import { STATUSSEN, bedragTekst, vervalLabel, type AankoopFactuur, type AankoopStatus } from '@/lib/aankoopfacturen/model'

type MailboxStand = { adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null }
type Data = { facturen: AankoopFactuur[]; tellers: Record<AankoopStatus, number>; mailboxen: MailboxStand[] }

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

/** Aankoopfacturen: wat uit de mail kwam, downloaden voor Clearfacts en afvinken. */
export function AankoopfacturenClient({ begin }: { begin: Data }) {
  const [status, setStatus] = useState<AankoopStatus>('te_verwerken')
  const [data, setData] = useState<Data>(begin)
  const [zoek, setZoek] = useState('')
  const [laden, setLaden] = useState(false)
  const [ophalen, setOphalen] = useState(false)
  const [melding, setMelding] = useState<{ tekst: string; terug?: () => void; fout?: boolean } | null>(null)
  const [bezig, setBezig] = useState<string | null>(null)
  const versie = useRef(0)
  const meldTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const meld = useCallback((m: { tekst: string; terug?: () => void; fout?: boolean }) => {
    setMelding(m)
    if (meldTimer.current) clearTimeout(meldTimer.current)
    meldTimer.current = setTimeout(() => setMelding(null), m.fout ? 9000 : 7000)
  }, [])

  const laad = useCallback(async (s: AankoopStatus, q: string) => {
    const mijn = ++versie.current
    setLaden(true)
    try {
      const r = await fetch(`${API}?status=${s}${q ? `&zoek=${encodeURIComponent(q)}` : ''}`, { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (mijn !== versie.current) return
      if (!r.ok || !j) throw new Error(j?.error ?? 'De lijst kon niet geladen worden.')
      setData(j as Data)
    } catch (e) {
      if (mijn === versie.current) meld({ tekst: e instanceof Error ? e.message : 'De lijst kon niet geladen worden.', fout: true })
    } finally {
      if (mijn === versie.current) setLaden(false)
    }
  }, [meld])

  // Zoeken wacht even na het typen; een andere tab laadt meteen.
  const eerste = useRef(true)
  useEffect(() => {
    if (eerste.current) { eerste.current = false; return }
    const t = setTimeout(() => { void laad(status, zoek.trim()) }, zoek ? 250 : 0)
    return () => clearTimeout(t)
  }, [status, zoek, laad])

  const zet = async (f: AankoopFactuur, nieuw: AankoopStatus, stil = false) => {
    setBezig(f.id)
    const voor = data
    setData((d) => ({
      ...d,
      facturen: d.facturen.filter((x) => x.id !== f.id),
      tellers: { ...d.tellers, [f.status]: Math.max(0, d.tellers[f.status] - 1), [nieuw]: d.tellers[nieuw] + 1 },
    }))
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'status', id: f.id, status: nieuw }) })
      const j = await r.json().catch(() => null)
      if (!r.ok) throw new Error(j?.error ?? 'Niet gelukt.')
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
    void laad(status, zoek.trim())
  }

  const haalOp = async () => {
    setOphalen(true)
    try {
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'ophalen' }) })
      const j = await r.json().catch(() => null) as { rondes?: { mailbox: string; nieuw: number; fout: string | null; klaar: boolean; overgeslagen: string | null }[]; error?: string } | null
      if (!r.ok || !j?.rondes) throw new Error(j?.error ?? 'Ophalen lukte niet.')
      const nieuw = j.rondes.reduce((s, x) => s + x.nieuw, 0)
      const fout = j.rondes.find((x) => x.fout)?.fout
      const loopt = j.rondes.some((x) => x.overgeslagen) || j.rondes.some((x) => !x.klaar && !x.fout)
      meld({
        tekst: fout ? `Niet alles gelukt: ${fout}` : `${nieuw === 0 ? 'Geen nieuwe facturen' : nieuw === 1 ? '1 nieuwe factuur' : `${nieuw} nieuwe facturen`}${loopt ? '. Er staat nog meer klaar, dat volgt vanzelf binnen een paar minuten.' : '.'}`,
        fout: !!fout,
      })
      await laad(status, zoek.trim())
    } catch (e) {
      meld({ tekst: e instanceof Error ? e.message : 'Ophalen lukte niet.', fout: true })
    } finally { setOphalen(false) }
  }

  const dag = vandaag()
  const totaal = useMemo(() => {
    const eur = data.facturen.filter((f) => (f.munt ?? 'EUR') === 'EUR' && f.bedrag_incl !== null)
    return eur.length ? eur.reduce((s, f) => s + (f.bedrag_incl ?? 0), 0) : null
  }, [data.facturen])

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold">Aankoopfacturen</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">Facturen uit de mail, klaar om op te laden in Clearfacts.</p>
        </div>
        <button type="button" onClick={haalOp} disabled={ophalen} className="btn-secondary text-sm">
          {ophalen ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{ophalen ? 'Mail lezen…' : 'Nu ophalen'}
        </button>
      </div>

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

      {melding && (
        <div className={`rounded-xl border px-4 py-2.5 text-sm flex items-center gap-3 flex-wrap ${melding.fout ? 'border-red-200 bg-red-50 text-red-800' : 'border-gray-200 bg-white text-gray-800'}`} role="status">
          <span className="flex-1 min-w-[180px]">{melding.tekst}</span>
          {melding.terug && <button type="button" onClick={melding.terug} className="text-sm font-semibold underline underline-offset-2">Ongedaan maken</button>}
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
            {zoek ? 'Niets gevonden.' : status === 'te_verwerken' ? 'Alles zit in Clearfacts. Nieuwe facturen uit de mail komen hier vanzelf bij.' : status === 'verwerkt' ? 'Nog niets verwerkt.' : 'Niets weggezet.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {data.facturen.map((f) => (
            <FactuurRij key={f.id} f={f} dag={dag} bezig={bezig === f.id} onZet={(s) => { void zet(f, s) }}
              onGedownload={() => setData((d) => ({ ...d, facturen: d.facturen.map((x) => (x.id === f.id ? { ...x, gedownload_op: new Date().toISOString() } : x)) }))} />
          ))}
        </ul>
      )}

      <div className="text-xs text-gray-500 space-y-0.5 pt-2">
        {data.mailboxen.map((m) => (
          <p key={m.adres}>
            <span className="label-mono">{m.adres}</span>{' '}
            {!m.gekoppeld ? <>· nog geen eigen mailbox in de app; mails aan dit adres die in info@ binnenkomen tellen wel mee</>
              : m.fout ? <span className="text-red-700">· {m.fout}</span>
              : m.laatst_gelezen_op ? <>· gelezen {uur(m.laatst_gelezen_op)}</> : <>· wordt binnen 10 minuten voor het eerst gelezen</>}
          </p>
        ))}
      </div>
    </div>
  )
}

function FactuurRij({ f, dag, bezig, onZet, onGedownload }: { f: AankoopFactuur; dag: string; bezig: boolean; onZet: (s: AankoopStatus) => void; onGedownload: () => void }) {
  const verval = f.status === 'te_verwerken' ? vervalLabel(f.vervaldatum, dag, f.al_betaald, f.factuurdatum) : null
  const titel = f.leverancier ?? f.van_naam ?? f.van_email ?? f.bestandsnaam
  const bedrag = bedragTekst(f.bedrag_incl, f.munt)
  const via = f.mailbox.split('@')[0]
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
            `ontvangen ${datum(f.ontvangen_op)} via ${via}@`,
          ].filter(Boolean).join(' · ')}
        </p>
        {f.lees_fout && <p className="text-xs text-amber-700 mt-1">{f.lees_fout}</p>}
        {f.status === 'verwerkt' && f.verwerkt_op && <p className="text-xs text-emerald-700 mt-1">In Clearfacts gezet {uur(f.verwerkt_op)}{f.verwerkt_door ? ` door ${f.verwerkt_door}` : ''}</p>}
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0 w-full sm:w-auto">
        {bedrag && <span className="text-base font-semibold tabular-nums text-gray-900">{bedrag}</span>}
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <a href={`${API}?bestand=${f.id}`} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs px-3 py-1.5" title="Pdf bekijken"><Eye className="h-3.5 w-3.5" />Bekijken</a>
          <a href={`${API}?bestand=${f.id}&download=1`} onClick={onGedownload} className="btn-secondary text-xs px-3 py-1.5" title={f.gedownload_op ? `Al gedownload op ${uur(f.gedownload_op)}` : 'Pdf downloaden'}>
            <Download className="h-3.5 w-3.5" />{f.gedownload_op ? 'Opnieuw' : 'Downloaden'}
          </a>
          {f.status === 'te_verwerken' && (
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
          <button type="button" disabled={bezig} onClick={() => onZet('geen_factuur')} className="text-xs text-gray-400 hover:text-gray-700 inline-flex items-center gap-1"><Ban className="h-3 w-3" />Geen factuur</button>
        )}
      </div>
    </li>
  )
}
