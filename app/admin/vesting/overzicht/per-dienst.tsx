'use client'

import { useMemo, useState } from 'react'
import { Check, Loader2, Pencil, Plus, X } from 'lucide-react'
import { leesGetal } from '@/lib/getal'
import { DIENST_VOORSTELLEN, dienstFactor, verdelingFactor, type DienstDeel } from '@/lib/vesting'
import type { ContractWeergave } from '@/lib/vesting-weergave'
import { eur, pct } from './delen'

/**
 * Eén contract, meerdere diensten met een andere rol van Marco. Per dienst het
 * bedrag en wat Marco deed (afspraak 50%, closing 50%) of een eigen percentage.
 * Het deel van Marco voor het contract is het gewogen deel van de diensten.
 */

type Rij = { dienst: string; bedrag: string; afspraak: boolean; closing: boolean; pct: string }

const leeg = (): Rij => ({ dienst: '', bedrag: '', afspraak: false, closing: false, pct: '' })
const naarRij = (d: DienstDeel): Rij => ({
  dienst: d.dienst, bedrag: String(d.bedrag).replace('.', ','), afspraak: d.afspraak, closing: d.closing,
  pct: d.pct === null ? '' : String(d.pct).replace('.', ','),
})
const rolTekst = (d: Pick<DienstDeel, 'afspraak' | 'closing' | 'pct'>) =>
  d.pct !== null ? 'eigen percentage' : ([d.afspraak && 'afspraak', d.closing && 'closing'].filter(Boolean).join(' + ') || 'geen rol')

export function PerDienst({ c, bezig, onBewaar }: {
  c: ContractWeergave
  bezig: boolean
  onBewaar: (verdeling: DienstDeel[] | null) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)

  if (open) return <Bewerken c={c} bezig={bezig} onAnnuleer={() => setOpen(false)} onBewaar={async (v) => { if (await onBewaar(v)) setOpen(false) }} />

  if (!c.verdeling?.length) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-2 text-xs text-gray-600 underline hover:text-black">
        Meerdere diensten met een andere rol? Opsplitsen per dienst
      </button>
    )
  }

  const totaalDiensten = c.verdeling.reduce((s, d) => s + d.bedrag, 0)
  const voorMarco = c.verdeling.reduce((s, d) => s + d.bedrag * dienstFactor(d), 0)
  const factor = verdelingFactor(c.verdeling) ?? 0
  return (
    <div>
      <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-sm">
        {c.verdeling.map((d, i) => (
          <li key={`${d.dienst}-${i}`} className="flex items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-gray-900 truncate">{d.dienst}</div>
              <div className="text-xs text-gray-500">{eur(d.bedrag, true)} · {rolTekst(d)}</div>
            </div>
            <div className="text-right tabular-nums">
              <div className="font-medium text-gray-900">{pct(dienstFactor(d))}</div>
              <div className="text-xs text-gray-500">{eur(d.bedrag * dienstFactor(d), true)}</div>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-start justify-between gap-3 text-xs text-gray-600">
        <p>
          Deel van Marco over het contract: <b className="text-gray-900">{pct(factor, 2)}</b> ({eur(voorMarco, true)} van {eur(totaalDiensten, true)}).
          {c.kostenAftrek > 0 && ' Kosten gaan er naar verhouding af.'}
          {c.totaal !== null && Math.abs(totaalDiensten - c.totaal) >= 0.01 && <span className="block text-amber-800">De diensten samen zijn {eur(totaalDiensten, true)}, het contract {eur(c.totaal, true)}. Het deel rekent met de verhouding tussen de diensten.</span>}
        </p>
        <button type="button" onClick={() => setOpen(true)} className="inline-flex shrink-0 items-center gap-1 text-gray-500 hover:text-black"><Pencil className="h-3 w-3" />Aanpassen</button>
      </div>
    </div>
  )
}

function Bewerken({ c, bezig, onAnnuleer, onBewaar }: {
  c: ContractWeergave
  bezig: boolean
  onAnnuleer: () => void
  onBewaar: (v: DienstDeel[] | null) => void
}) {
  // Nieuw: twee diensten, de eerste met de rol die nu op het contract staat.
  const [rijen, setRijen] = useState<Rij[]>(() => c.verdeling?.length
    ? c.verdeling.map(naarRij)
    : [{ ...leeg(), afspraak: c.afspraak, closing: c.closing }, leeg()])
  const zet = (i: number, v: Partial<Rij>) => setRijen((r) => r.map((x, j) => (j === i ? { ...x, ...v } : x)))

  // Eén lege bedrag-rij (de laatste) krijgt vanzelf de rest van de contractwaarde.
  const restIndex = useMemo(() => {
    const leegIdx = rijen.map((r, i) => (r.bedrag.trim() === '' ? i : -1)).filter((i) => i >= 0)
    return leegIdx.length === 1 && c.totaal !== null ? leegIdx[0] : -1
  }, [rijen, c.totaal])
  const ingevuld = rijen.reduce((s, r, i) => (i === restIndex ? s : s + (leesGetal(r.bedrag) ?? 0)), 0)
  const rest = c.totaal === null ? null : Math.round((c.totaal - ingevuld) * 100) / 100

  const delen = rijen.map((r, i): DienstDeel => {
    const bedrag = i === restIndex ? Math.max(0, rest ?? 0) : leesGetal(r.bedrag) ?? 0
    const p = r.pct.trim() === '' ? null : leesGetal(r.pct)
    return { dienst: r.dienst.trim(), bedrag, afspraak: r.afspraak, closing: r.closing, pct: p }
  })
  const samen = delen.reduce((s, d) => s + d.bedrag, 0)
  const voorMarco = delen.reduce((s, d) => s + d.bedrag * dienstFactor(d), 0)
  const factor = verdelingFactor(delen)

  const fout = (() => {
    const gevuld = delen.filter((d) => d.dienst || d.bedrag > 0)
    if (gevuld.length < 2) return 'Vul minstens twee diensten in.'
    if (gevuld.some((d) => !d.dienst)) return 'Geef elke dienst een naam.'
    if (rijen.some((r, i) => i !== restIndex && r.bedrag.trim() !== '' && (leesGetal(r.bedrag) === null || (leesGetal(r.bedrag) ?? 0) < 0))) return 'Een bedrag klopt niet.'
    if (rijen.some((r, i) => i !== restIndex && (r.dienst.trim() || r.pct.trim()) && r.bedrag.trim() === '')) return 'Geef elke dienst een bedrag.'
    if (rijen.some((r) => r.pct.trim() !== '' && (leesGetal(r.pct) === null || (leesGetal(r.pct) ?? -1) < 0 || (leesGetal(r.pct) ?? 101) > 100))) return 'Een percentage ligt tussen 0 en 100.'
    if (restIndex >= 0 && rest !== null && rest < 0) return 'De bedragen samen zijn meer dan het contract.'
    if (!(samen > 0)) return 'Geef de bedragen per dienst.'
    return null
  })()

  const chip = (aan: boolean) => `inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${aan ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'}`

  return (
    <div className="space-y-2">
      <datalist id="vesting-diensten">{DIENST_VOORSTELLEN.map((d) => <option key={d} value={d} />)}</datalist>
      {rijen.map((r, i) => {
        const d = delen[i]
        const eigen = r.pct.trim() !== ''
        return (
          <div key={i} className="rounded-lg border border-gray-200 p-2.5 space-y-2">
            <div className="flex gap-2">
              <input className="input-base flex-1 min-w-0" list="vesting-diensten" placeholder="Dienst, bv. Advertising" value={r.dienst}
                onChange={(e) => zet(i, { dienst: e.target.value })} aria-label="Dienst" autoFocus={i === 0 && !r.dienst} />
              <div className="relative w-32 shrink-0">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400">€</span>
                <input className="input-base pl-7 tabular-nums" inputMode="decimal" value={r.bedrag}
                  placeholder={i === restIndex && rest !== null ? `${rest.toLocaleString('nl-BE')} (rest)` : 'bedrag'}
                  onChange={(e) => zet(i, { bedrag: e.target.value })} aria-label="Bedrag excl. btw" />
              </div>
              {rijen.length > 2 && (
                <button type="button" onClick={() => setRijen((x) => x.filter((_, j) => j !== i))} className="h-9 w-9 shrink-0 flex items-center justify-center rounded-md text-gray-400 hover:text-black hover:bg-gray-100" aria-label="Dienst weghalen" title="Weghalen"><X className="h-4 w-4" /></button>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-gray-500">Marco:</span>
              <button type="button" disabled={eigen} className={`${chip(!eigen && r.afspraak)} disabled:opacity-40`} aria-pressed={r.afspraak} onClick={() => zet(i, { afspraak: !r.afspraak })}>{!eigen && r.afspraak && <Check className="h-3 w-3" />}Afspraak gezet</button>
              <button type="button" disabled={eigen} className={`${chip(!eigen && r.closing)} disabled:opacity-40`} aria-pressed={r.closing} onClick={() => zet(i, { closing: !r.closing })}>{!eigen && r.closing && <Check className="h-3 w-3" />}Klant geclosed</button>
              <span className="text-xs text-gray-400">of</span>
              <div className="relative w-24">
                <input className="input-base pr-6 py-1.5 text-xs tabular-nums" inputMode="decimal" placeholder="eigen" value={r.pct}
                  onChange={(e) => zet(i, { pct: e.target.value })} aria-label="Eigen percentage" />
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">%</span>
              </div>
              <span className="ml-auto text-xs tabular-nums text-gray-600"><b className="text-gray-900">{pct(dienstFactor(d))}</b> · {eur(d.bedrag * dienstFactor(d), true)}</span>
            </div>
          </div>
        )
      })}
      <button type="button" onClick={() => setRijen((x) => [...x, leeg()])} disabled={rijen.length >= 12} className="inline-flex items-center gap-1 text-xs text-gray-600 hover:text-black disabled:opacity-40"><Plus className="h-3.5 w-3.5" />Dienst toevoegen</button>

      <div className="rounded-lg bg-gray-50 border border-gray-200 px-3 py-2 text-xs text-gray-700 tabular-nums">
        Samen {eur(samen, true)}{c.totaal !== null && <> van {eur(c.totaal, true)}</>}
        {factor !== null && <> · deel van Marco <b className="text-gray-900">{pct(factor, 2)}</b> ({eur(voorMarco, true)})</>}
        {c.totaal !== null && restIndex < 0 && Math.abs(samen - c.totaal) >= 0.01 && samen > 0 && (
          <span className="block text-amber-800">Samen is niet de contractwaarde. Het deel rekent met de verhouding tussen de diensten.</span>
        )}
      </div>
      {fout && <p className="text-xs text-amber-800">{fout}</p>}

      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" className="btn-primary text-sm" disabled={!!fout || bezig}
          onClick={() => onBewaar(delen.filter((d) => d.dienst || d.bedrag > 0))}>
          {bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren
        </button>
        <button type="button" className="btn-secondary text-sm" onClick={onAnnuleer}>Annuleren</button>
        {!!c.verdeling?.length && (
          <button type="button" className="ml-auto text-xs text-gray-500 underline hover:text-black" disabled={bezig} onClick={() => onBewaar(null)}>Niet meer opsplitsen</button>
        )}
      </div>
    </div>
  )
}
