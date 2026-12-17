'use client'

import { useMemo } from 'react'
import { dienstLabel } from '@/lib/omzet/diensten'
import type { Feit, Periode } from '@/lib/omzet/analyse'
import { kerncijfers, ranglijst, OVERIGE, type RangRij } from '@/lib/financieel/rapport'
import { BalkPaneel, Tegel, type BalkRij } from './balken'

/**
 * Overzicht van de Omzetrapportage: wat brengt het meeste op? Per bedrijf, per
 * dienst en de klanten die we het meest factureerden. Zelfde cijfers en
 * filters als Details (lib/omzet/analyse.ts), excl. btw.
 */
const EUR0 = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const eur0 = (cent: number) => EUR0.format(cent / 100)
const pct = (p: number | null) => (p === null ? '—' : `${p > 0 ? '+' : ''}${p.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%`)
const BEDRIJF_NAAM: Record<string, string> = { nextgenmedia: 'NextGenMedia', nextgensolutions: 'NextGenSolutions', algemeen: 'Algemeen' }
const bedrijfNaam = (k: string) => BEDRIJF_NAAM[k] ?? 'Nog geen bedrijf'

export function RapportOverzicht({ feiten, P, V, metVergelijking, klantNaam, onDienst, onKlant, onBedrijf }: {
  feiten: Feit[]
  P: Periode
  V: Periode
  /** Bij "Alles" is er geen vorige periode. */
  metVergelijking: boolean
  klantNaam: (id: string) => string
  onDienst: (dienst: string) => void
  onKlant: (clientId: string) => void
  onBedrijf: (bedrijf: string) => void
}) {
  // P en V zijn bij elke render nieuwe objecten: rekenen op hun datums.
  const sleutel = `${P.van}|${P.tot}|${V.van}|${V.tot}`
  const k = useMemo(() => kerncijfers(feiten, P, V), [feiten, sleutel]) // eslint-disable-line react-hooks/exhaustive-deps
  const bedrijven = useMemo(() => ranglijst(feiten, P, V, 'bedrijf'), [feiten, sleutel]) // eslint-disable-line react-hooks/exhaustive-deps
  const diensten = useMemo(() => ranglijst(feiten, P, V, 'dienst'), [feiten, sleutel]) // eslint-disable-line react-hooks/exhaustive-deps
  const klanten = useMemo(() => ranglijst(feiten, P, V, 'client_id', 10), [feiten, sleutel]) // eslint-disable-line react-hooks/exhaustive-deps

  const groei = (r: RangRij) => (metVergelijking && r.groeiPct !== null ? <span className={r.groeiPct > 0 ? 'text-green-700' : r.groeiPct < 0 ? 'text-red-700' : ''}>{pct(r.groeiPct)} t.o.v. vorige periode</span> : null)
  const naarBalk = (r: RangRij, label: string): BalkRij => ({
    sleutel: r.sleutel, label, waarde: r.bedrag, bedrag: eur0(r.bedrag), aandeel: r.aandeel, aantal: r.aantal, sub: groei(r),
    extra: metVergelijking ? [eur0(r.vorige), pct(r.groeiPct)] : [],
  })
  const extraKoppen = metVergelijking ? ['Vorige periode', 'Groei'] : []
  const top = klanten.rijen.find((r) => r.sleutel !== OVERIGE && r.sleutel !== '—')

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2">
        <Tegel titel="Gefactureerd" waarde={eur0(k.totaal)} sub={metVergelijking ? <>{pct(k.groeiPct)} t.o.v. {eur0(k.vorige)}</> : 'Excl. btw'} />
        <Tegel titel="Facturen" waarde={String(k.aantalFacturen)} sub={`Gemiddeld ${eur0(k.gemiddeld)}`} />
        <Tegel titel="Klanten met omzet" waarde={String(k.klanten)} sub={top ? <>Meeste: {klantNaam(top.sleutel)}</> : undefined} />
        <Tegel titel="Terugkerend" waarde={eur0(k.terugkerend)} sub={`${k.terugkerendPct.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}% van de omzet`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <BalkPaneel titel="Per bedrijf" ondertitel="Klik om enkel dat bedrijf te bekijken" extraKoppen={extraKoppen}
          rijen={bedrijven.rijen.map((r) => naarBalk(r, bedrijfNaam(r.sleutel)))} onKlik={(s) => onBedrijf(s === '—' ? 'geen' : s)} />
        <BalkPaneel titel="Per dienst" ondertitel="Klik voor de klanten en facturen" extraKoppen={extraKoppen}
          rijen={diensten.rijen.map((r) => naarBalk(r, dienstLabel(r.sleutel)))} onKlik={onDienst} />
      </div>

      <BalkPaneel titel="Klanten die we het meest factureerden" ondertitel={klanten.rijen.some((r) => r.sleutel === OVERIGE) ? 'Top 10, de rest samen onder Overige klanten' : 'Klik voor de evolutie en de facturen'}
        extraKoppen={extraKoppen}
        rijen={klanten.rijen.map((r) => naarBalk(r, r.sleutel === OVERIGE ? `Overige klanten (${r.samengevoegd})` : klantNaam(r.sleutel)))}
        onKlik={(s) => { if (s !== OVERIGE && s !== '—') onKlant(s) }} />

      <p className="text-[11px] text-gray-500">
        Telt mee: wat gefactureerd is (verstuurd, ook de oude status betaald), op de factuurdatum, excl. btw. Te factureren en geannuleerd tellen niet.
        Een gecrediteerde factuur telt op haar datum en gaat eraf op de creditdatum. WAM- en setterfacturen zijn geen omzet.
      </p>
    </div>
  )
}
