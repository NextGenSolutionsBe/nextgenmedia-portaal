'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, KanbanSquare, Loader2, Search } from 'lucide-react'
import { KlantAanvullenVenster } from '@/app/admin/invoices/klant-gegevens'
import { ontbreektTekst } from '@/lib/opdrachten-keuze'
import { zoekVeld } from '@/lib/zoekveld'
import { LaadFout } from '@/components/ui/laad-fout'

/**
 * Pipeline bij een contract of voorstel (21 dec 2026, op vraag): altijd kiezen tussen een
 * nieuwe kaart (de app maakt ze uit het document en de klant) of een bestaande kaart.
 * Een kaart heeft altijd een klant met bedrijfsnaam, btw-nummer en adres: ontbreekt er
 * iets, dan vul je het hier meteen aan. De server kijkt hetzelfde nog eens na.
 */

export type PipelineWaarde = { soort: 'nieuw' | 'bestaand'; opdrachtId: string | null }
type Klant = { id: string; naam: string | null; contact: string | null; ontbreekt: string[]; test: boolean }
type Kaart = { id: string; naam: string; titel: string | null; kolom: string; verantwoordelijke: string | null; heeftContract: boolean; vanKlant: boolean }

const KOLOM: Record<string, string> = {
  potentieel: 'Afspraak', offerte: 'Voorstel gestuurd', geaccepteerd: 'Voorstel aanvaard', contract: 'Contract verstuurd',
  getekend: 'Contract getekend', uitvoering: 'In uitvoering',
}

/** Klaar om aan te maken: een klant zonder ontbrekende gegevens en (bij bestaand) een gekozen kaart. */
export function pipelineKlaar(w: PipelineWaarde, klantOk: boolean): boolean {
  return klantOk && (w.soort === 'nieuw' || !!w.opdrachtId)
}

/** Velden voor het formulier of de JSON naar de server. */
export function pipelineVelden(w: PipelineWaarde): { pipeline_soort: string; opdracht_id?: string } {
  return w.soort === 'bestaand' && w.opdrachtId ? { pipeline_soort: 'bestaand', opdracht_id: w.opdrachtId } : { pipeline_soort: 'nieuw' }
}

export function PipelineKeuze({ clientId, voor, waarde, onWaarde, onKlantOk }: {
  clientId: string | null
  voor: 'contract' | 'offerte'
  waarde: PipelineWaarde
  onWaarde: (w: PipelineWaarde) => void
  /** Of de klant volledig is (bedrijfsnaam, btw-nummer, adres). */
  onKlantOk: (ok: boolean) => void
}) {
  const [klant, setKlant] = useState<Klant | null>(null)
  const [kaarten, setKaarten] = useState<Kaart[]>([])
  const [laden, setLaden] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [q, setQ] = useState('')
  const [aanvullen, setAanvullen] = useState(false)
  const [ronde, setRonde] = useState(0)
  // Met enkel Klanten geeft de server de kaarten van deze klant, zonder zoeken in heel de Pipeline.
  const [magZoeken, setMagZoeken] = useState(true)
  const doc = voor === 'contract' ? 'contract' : 'voorstel'

  useEffect(() => {
    let weg = false
    setLaden(true)
    const t = setTimeout(async () => {
      try {
        const p = new URLSearchParams({ voor, ...(clientId ? { client: clientId } : {}), ...(q.trim().length >= 2 ? { q: q.trim() } : {}) })
        const r = await fetch(`/api/admin/opdrachten/keuze?${p}`, { cache: 'no-store' })
        const j = await r.json().catch(() => ({}))
        if (weg) return
        if (!r.ok) throw new Error(j.error || 'Laden mislukt')
        setKlant(j.klant ?? null)
        setKaarten(j.kaarten ?? []); setMagZoeken(j.zoeken !== false); setMislukt(false)
      } catch { if (!weg) { setKlant(null); setKaarten([]); setMislukt(true) } } finally { if (!weg) setLaden(false) }
    }, q ? 300 : 0)
    return () => { weg = true; clearTimeout(t) }
  }, [clientId, voor, q, ronde])

  const klantOk = !!klant && klant.ontbreekt.length === 0
  useEffect(() => { onKlantOk(klantOk) }, [klantOk]) // eslint-disable-line react-hooks/exhaustive-deps
  // Een gekozen kaart die niet meer in de lijst staat (andere klant gekozen): weer kiezen.
  useEffect(() => {
    if (waarde.soort === 'bestaand' && waarde.opdrachtId && !laden && !q && !kaarten.some((k) => k.id === waarde.opdrachtId)) onWaarde({ soort: 'bestaand', opdrachtId: null })
  }, [kaarten]) // eslint-disable-line react-hooks/exhaustive-deps

  const optie = (soort: 'nieuw' | 'bestaand', titel: string, uitleg: string) => (
    <button type="button" onClick={() => onWaarde({ soort, opdrachtId: soort === 'nieuw' ? null : waarde.opdrachtId })} aria-pressed={waarde.soort === soort}
      className={`flex-1 min-w-[200px] text-left rounded-xl border p-3 transition ${waarde.soort === soort ? 'border-gray-900 bg-gray-50 ring-1 ring-gray-900' : 'border-gray-200 hover:border-gray-400'}`}>
      <span className="flex items-center gap-2 text-sm font-semibold text-gray-900">
        <span className={`h-3.5 w-3.5 rounded-full border-2 ${waarde.soort === soort ? 'border-gray-900 bg-gray-900' : 'border-gray-300'}`} />{titel}
      </span>
      <span className="block text-xs text-gray-500 mt-1 pl-5">{uitleg}</span>
    </button>
  )

  return (
    <div className="rounded-xl border border-gray-200 p-3 space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-900"><KanbanSquare className="h-4 w-4" />Pipeline</div>
      <div className="flex flex-wrap gap-2">
        {optie('nieuw', 'Kaart aanmaken in de Pipeline', `De app maakt de kaart uit dit ${doc} en de klant.`)}
        {optie('bestaand', 'Aan een bestaande kaart toevoegen', `Het ${doc} hoort bij een kaart die er al staat.`)}
      </div>

      {mislukt && !laden && <LaadFout klein opnieuw={() => setRonde((n) => n + 1)} />}

      {/* De klant: altijd bedrijfsnaam, btw-nummer en adres. */}
      {!clientId && <p className="text-xs text-amber-800 flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />Kies eerst de klant (of voeg ze toe). Een kaart heeft altijd een bedrijfsnaam, btw-nummer en adres.</p>}
      {clientId && !klant && laden && <p className="text-xs text-gray-400 inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Klant nakijken…</p>}
      {clientId && klant && !klantOk && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1.5">
          <p className="flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />Bij {klant.naam || 'deze klant'} ontbreekt nog: {ontbreektTekst(klant.ontbreekt)}. Zonder kan er geen kaart in de Pipeline komen.</p>
          <button type="button" onClick={() => setAanvullen(true)} className="btn-secondary text-xs">Klantgegevens aanvullen</button>
        </div>
      )}
      {clientId && klant && klantOk && (
        <p className="text-xs text-emerald-800 inline-flex items-center gap-1.5"><CheckCircle2 className="h-3.5 w-3.5" />{klant.naam}{klant.contact ? ` · ${klant.contact}` : ''}: bedrijfsnaam, btw-nummer en adres in orde.</p>
      )}

      {waarde.soort === 'bestaand' && (
        <div className="space-y-2">
          {magZoeken && (
            <div className="relative">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input {...zoekVeld()} className="input-base pl-8 text-sm" placeholder="Andere kaart zoeken op naam…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          {laden && <p className="text-xs text-gray-400 inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Kaarten laden…</p>}
          {!laden && !mislukt && kaarten.length === 0 && <p className="text-xs text-gray-500">{clientId ? 'Geen lopende kaart van deze klant' : 'Geen lopende kaarten gevonden'}{voor === 'contract' ? ' zonder contract' : ''}. {magZoeken ? 'Zoek op naam of maak een nieuwe kaart.' : 'Maak een nieuwe kaart.'}</p>}
          <ul className="max-h-56 overflow-y-auto space-y-1">
            {kaarten.map((k) => (
              <li key={k.id}>
                <button type="button" onClick={() => onWaarde({ soort: 'bestaand', opdrachtId: k.id })} aria-pressed={waarde.opdrachtId === k.id}
                  className={`w-full text-left rounded-lg border px-2.5 py-1.5 text-sm ${waarde.opdrachtId === k.id ? 'border-gray-900 bg-gray-50' : 'border-gray-200 hover:border-gray-400'}`}>
                  <span className="font-medium text-gray-900">{k.naam}</span>
                  {k.titel && k.titel !== k.naam && <span className="text-gray-500"> · {k.titel}</span>}
                  <span className="block text-[11px] text-gray-500">{KOLOM[k.kolom] ?? k.kolom}{k.verantwoordelijke ? ` · ${k.verantwoordelijke}` : ''}{!k.vanKlant ? ' · andere of nog geen klant' : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {aanvullen && clientId && (
        <KlantAanvullenVenster klantId={clientId} onSluit={() => setAanvullen(false)} onKlaar={() => { setAanvullen(false); setRonde((n) => n + 1) }} />
      )}
    </div>
  )
}
