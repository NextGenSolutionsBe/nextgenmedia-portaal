'use client'

import { useEffect, useMemo, useState } from 'react'
import { Loader2, Plug, ChevronDown, ChevronRight } from 'lucide-react'
import type { Periode } from '@/lib/omzet/analyse'
import {
  filterBedrijf, perBron, perCategorie, perLeverancier, totaalKosten, BRON_LABEL, categorieVan,
  type Aankoopfactuur, type KoppelingStatus, type KostGroep,
} from '@/lib/boekhouding/model'
import { BalkPaneel, Tegel, type BalkRij } from './balken'

/**
 * Kosten per categorie, naast de omzet. Vandaag uit de app (Kosten, Aankopen,
 * kosten bij facturen); zodra de boekhouding (Clearfacts) gekoppeld is, uit de
 * boekhouding (lib/boekhouding). Enkel lezen, excl. btw.
 */
type Data = { regels: Aankoopfactuur[]; nietMeegeteld: number; koppelingen: KoppelingStatus[]; gekoppeld: boolean; waarschuwingen: string[] }

const EUR = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' })
const EUR0 = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const datumKort = (d: string) => d.split('-').reverse().join('/')
const naarBalk = (g: KostGroep): BalkRij => ({ sleutel: g.sleutel, label: g.label, waarde: g.bedrag, bedrag: EUR0.format(g.bedrag), aandeel: g.aandeel, aantal: g.aantal })

export function KostenOverzicht({ P, bedrijf }: { P: Periode; bedrijf: string }) {
  const [data, setData] = useState<Data | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  const [laden, setLaden] = useState(false)
  const [lijst, setLijst] = useState(false)
  const [categorie, setCategorie] = useState<string | null>(null)

  useEffect(() => {
    let weg = false
    setLaden(true); setFout(null)
    fetch(`/api/admin/revenue/kosten?van=${P.van}&tot=${P.tot}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Laden mislukt'); return j as Data })
      .then((j) => { if (!weg) setData(j) })
      .catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Laden mislukt') })
      .finally(() => { if (!weg) setLaden(false) })
    return () => { weg = true }
  }, [P.van, P.tot])

  const regels = useMemo(() => filterBedrijf(data?.regels ?? [], bedrijf || null), [data, bedrijf])
  const totaal = totaalKosten(regels)
  const cats = useMemo(() => perCategorie(regels), [regels])
  const leveranciers = useMemo(() => perLeverancier(regels).filter((g) => g.sleutel !== '—').slice(0, 10), [regels])
  const bronnen = useMemo(() => perBron(regels), [regels])
  const getoond = useMemo(() => [...regels].filter((x) => !categorie || categorieVan(x.categorie).sleutel === categorie).sort((a, b) => b.datum.localeCompare(a.datum) || b.bedrag_excl - a.bedrag_excl), [regels, categorie])

  if (fout) return <div className="card-base text-sm text-red-700">Kosten laden mislukt: {fout}</div>
  if (!data) return <div className="card-base py-16 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>

  const koppeling = data.koppelingen[0]
  return (
    <div className="space-y-4">
      {/* Koppeling met de boekhouding */}
      <div className="card-base p-3 flex items-start gap-3 flex-wrap">
        <Plug className="h-4 w-4 mt-0.5 text-gray-500 shrink-0" />
        <div className="flex-1 min-w-[220px] text-sm">
          <div className="font-medium">{data.koppelingen.map((k) => `${k.naam}: ${k.melding}`).join(' · ') || 'Boekhouding: nog niet gekoppeld'}</div>
          <div className="text-xs text-gray-500">
            {data.gekoppeld
              ? <>De kosten komen uit de boekhouding.{data.nietMeegeteld > 0 && <> {EUR.format(data.nietMeegeteld)} die ook in de app ingevoerd is, telt niet nog eens mee.</>}</>
              : <>Kosten komen uit de boekhouding ({koppeling?.naam ?? 'Clearfacts'}) zodra die gekoppeld is. Tot dan staat hier wat in de app ingevoerd is: Kosten, goedgekeurde Aankopen en kosten bij facturen.</>}
          </div>
        </div>
        {laden && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
      </div>
      {data.waarschuwingen.length > 0 && <div className="text-xs text-amber-800">{data.waarschuwingen.join(' ')}</div>}

      {regels.length === 0 ? (
        <div className="card-base py-10 text-center space-y-1">
          <div className="text-sm font-medium text-gray-800">Nog geen kosten in deze periode.</div>
          <p className="text-xs text-gray-500 max-w-md mx-auto">Kosten komen uit de boekhouding zodra die gekoppeld is. Tot dan tellen enkel de kosten die je in de app invoert.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
            <Tegel titel="Kosten" waarde={EUR0.format(totaal)} sub="Excl. btw" />
            <Tegel titel="Posten" waarde={String(regels.length)} />
            <Tegel titel="Grootste categorie" waarde={cats[0] ? EUR0.format(cats[0].bedrag) : '—'} sub={cats[0]?.label} />
            <Tegel titel="Categorieën" waarde={String(cats.length)} sub={bronnen.map((b) => `${b.label} ${EUR0.format(b.bedrag)}`).join(' · ')} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <BalkPaneel titel="Per categorie" ondertitel="Klik om de kosten van die categorie te zien" eenheidAantal="posten"
              rijen={cats.map(naarBalk)} onKlik={(s) => { setCategorie((c) => (c === s ? null : s)); setLijst(true) }} />
            <BalkPaneel titel="Per leverancier" ondertitel="Top 10, enkel posten met een leverancier" eenheidAantal="posten"
              rijen={leveranciers.map(naarBalk)} leeg="Nog geen leveranciers bij de kosten in deze periode." />
          </div>

          <section className="card-base space-y-2">
            <button type="button" onClick={() => setLijst((x) => !x)} className="text-sm font-semibold inline-flex items-center gap-1.5">
              {lijst ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Alle kosten{categorie ? ` · ${cats.find((c) => c.sleutel === categorie)?.label ?? ''}` : ''} ({getoond.length})
            </button>
            {categorie && <button type="button" onClick={() => setCategorie(null)} className="btn-secondary text-xs ml-2">Alle categorieën</button>}
            {lijst && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-[11px] text-gray-500 border-b border-gray-200 text-left">
                    <th className="px-1 py-1.5 font-medium">Datum</th><th className="px-1 py-1.5 font-medium">Omschrijving</th><th className="px-1 py-1.5 font-medium">Categorie</th>
                    <th className="px-1 py-1.5 font-medium hidden sm:table-cell">Leverancier</th><th className="px-1 py-1.5 font-medium hidden md:table-cell">Bron</th><th className="px-1 py-1.5 font-medium text-right">Excl. btw</th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-100">
                    {getoond.slice(0, 300).map((x) => (
                      <tr key={x.id}>
                        <td className="px-1 py-1.5 tabular-nums whitespace-nowrap">{datumKort(x.datum)}</td>
                        <td className="px-1 py-1.5 max-w-[260px] truncate" title={x.omschrijving ?? ''}>{x.omschrijving || '—'}</td>
                        <td className="px-1 py-1.5">{categorieVan(x.categorie).label}</td>
                        <td className="px-1 py-1.5 hidden sm:table-cell">{x.leverancier || '—'}</td>
                        <td className="px-1 py-1.5 hidden md:table-cell text-gray-500">{BRON_LABEL[x.bron]}</td>
                        <td className="px-1 py-1.5 text-right tabular-nums whitespace-nowrap">{EUR.format(x.bedrag_excl)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {getoond.length > 300 && <p className="text-[11px] text-gray-500 mt-1">De eerste 300 van {getoond.length}.</p>}
              </div>
            )}
          </section>
        </>
      )}
      <p className="text-[11px] text-gray-500">Kosten excl. btw. Een abonnement telt per maand (omgerekend), een eenmalige kost op haar datum. Een goedgekeurde aankoop die al een kost werd, telt één keer.</p>
    </div>
  )
}
