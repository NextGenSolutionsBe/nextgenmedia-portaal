'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Archive, Building2, FileText, Folder, Library, Upload } from 'lucide-react'
import { PaginaLink } from '@/components/admin/mijn-modules'

/** Een klantovereenkomst zoals de klantfiche ze toont (de server zet status en tekst klaar). */
export type KlantContractRij = {
  id: string; titel: string; datumTekst: string; dienst: string | null; status: { label: string; cls: string }; created_at: string
}
/** Een contract uit de contractbibliotheek dat aan deze klant hangt. */
export type BibliotheekRij = {
  id: string; titel: string; tegenpartij: string | null; map: string | null; status: { label: string; cls: string }; created_at: string; gearchiveerd: boolean; eind_datum: string | null
}

type Tab = 'alle' | 'klant' | 'bibliotheek'
const dag = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' })

/**
 * Alle contracten van een klant op één plek: de klantovereenkomsten en, voor de
 * zaakvoerders, de contracten uit de contractbibliotheek die aan deze klant hangen.
 * Enkel tonen: openen gebeurt in de eigen module.
 */
export function ClientContracten({ clientId, klant, bibliotheek, toonBibliotheek, nieuwContract }: {
  clientId: string
  klant: KlantContractRij[]
  bibliotheek: BibliotheekRij[]
  /** Zaakvoerders: de contractbibliotheek is enkel voor hen. */
  toonBibliotheek: boolean
  /** Knop Nieuw contract (enkel wie contracten mag toevoegen, en niet voor wie aan één bedrijf vastzit). */
  nieuwContract: boolean
}) {
  const [tab, setTab] = useState<Tab>('alle')
  const actiefBib = bibliotheek.filter((b) => !b.gearchiveerd)
  const archiefBib = bibliotheek.filter((b) => b.gearchiveerd)
  const tabs: { key: Tab; label: string; n: number }[] = toonBibliotheek
    ? [{ key: 'alle', label: 'Alle', n: klant.length + bibliotheek.length }, { key: 'klant', label: 'Klantovereenkomsten', n: klant.length }, { key: 'bibliotheek', label: 'Contractbibliotheek', n: bibliotheek.length }]
    : []
  const toon = toonBibliotheek ? tab : 'klant'

  // "Alle": samen, nieuwste eerst; gearchiveerde contracten uit de bibliotheek onderaan.
  const alle = [
    ...klant.map((k) => ({ soort: 'klant' as const, k, op: k.created_at })),
    ...actiefBib.map((b) => ({ soort: 'bib' as const, b, op: b.created_at })),
  ].sort((a, b) => b.op.localeCompare(a.op))

  const klantRij = (k: KlantContractRij, sleutel: string, chip = false) => (
    <PaginaLink key={sleutel} href={`/admin/contracts/${k.id}`} className="flex items-center justify-between gap-3 py-2 px-3 rounded-lg transition-colors" klik="hover:bg-gray-50">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium truncate">{k.titel}</div>
        <div className="text-xs text-gray-400 flex items-center gap-2 flex-wrap">
          {chip && <span className="inline-flex items-center gap-1 text-gray-600"><FileText className="h-3 w-3" />Klantovereenkomst</span>}
          <span>{k.datumTekst}</span>
          {k.dienst && <span className="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded text-[10px]">{k.dienst}</span>}
        </div>
      </div>
      <span className={`status-badge ${k.status.cls}`}>{k.status.label}</span>
    </PaginaLink>
  )
  const bibRij = (b: BibliotheekRij, sleutel: string, chip = false) => (
    <Link key={sleutel} href={`/admin/algemene-contracten/${b.id}`} className={`flex items-center justify-between gap-3 py-2 px-3 rounded-lg hover:bg-gray-50 transition-colors ${b.gearchiveerd ? 'opacity-60' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium truncate">{b.titel}</div>
        <div className="text-xs text-gray-400 flex items-center gap-2 flex-wrap">
          {chip && <span className="inline-flex items-center gap-1 text-gray-600"><Library className="h-3 w-3" />Contractbibliotheek</span>}
          {b.map && <span className="inline-flex items-center gap-1"><Folder className="h-3 w-3" />{b.map}</span>}
          {b.eind_datum && <span>loopt tot {dag(b.eind_datum)}</span>}
          <span>{b.gearchiveerd ? 'gearchiveerd' : `opgeladen ${dag(b.created_at)}`}</span>
        </div>
      </div>
      {b.gearchiveerd ? <span className="status-badge border text-[11px] bg-gray-50 text-gray-600 border-gray-200"><Archive className="inline h-3 w-3 -mt-px" /> Archief</span> : <span className={`status-badge border text-[11px] ${b.status.cls}`}>{b.status.label}</span>}
    </Link>
  )
  const leeg = (tekst: string) => <div className="text-sm text-gray-400 text-center py-6">{tekst}</div>

  return (
    <div className="card-base">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h2 className="font-semibold text-gray-900">Contracten</h2>
        <div className="flex gap-1.5">
          {toonBibliotheek && toon === 'bibliotheek' && (
            <Link href={`/admin/algemene-contracten?klant=${clientId}&opladen=1`} className="btn-secondary text-xs"><Upload className="h-3.5 w-3.5" />Opladen in de bibliotheek</Link>
          )}
          {nieuwContract && toon !== 'bibliotheek' && (
            <Link href={`/admin/contracts/new?client=${clientId}`} className="btn-secondary text-xs"><FileText className="h-3.5 w-3.5" />Nieuw contract</Link>
          )}
        </div>
      </div>

      {tabs.length > 0 && (
        <div className="flex gap-1 rounded-xl bg-gray-100 p-1 mb-3 overflow-x-auto" role="tablist" aria-label="Welke contracten">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={`shrink-0 flex-1 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap ${tab === t.key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}>
              {t.label} <span className="opacity-50">{t.n}</span>
            </button>
          ))}
        </div>
      )}

      {toon === 'klant' && (klant.length ? <div className="space-y-1">{klant.map((k) => klantRij(k, k.id))}</div> : leeg('Nog geen klantovereenkomsten voor deze klant'))}

      {toon === 'bibliotheek' && (bibliotheek.length ? (
        <div className="space-y-1">
          {actiefBib.map((b) => bibRij(b, b.id))}
          {archiefBib.map((b) => bibRij(b, b.id))}
        </div>
      ) : (
        <div className="text-center py-6 space-y-2">
          <Building2 className="h-6 w-6 text-gray-300 mx-auto" />
          <p className="text-sm text-gray-400">Nog geen contracten uit de bibliotheek aan deze klant gekoppeld.</p>
          <p className="text-xs text-gray-400">Koppel een contract bij de gegevens in de Contractbibliotheek, of laad er hier een op.</p>
        </div>
      ))}

      {toon === 'alle' && (alle.length || archiefBib.length ? (
        <div className="space-y-1">
          {alle.map((x) => (x.soort === 'klant' ? klantRij(x.k, `k${x.k.id}`, true) : bibRij(x.b, `b${x.b.id}`, true)))}
          {archiefBib.map((b) => bibRij(b, `a${b.id}`, true))}
        </div>
      ) : leeg('Nog geen contracten voor deze klant'))}
    </div>
  )
}
