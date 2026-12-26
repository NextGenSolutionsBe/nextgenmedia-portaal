'use client'

import { useMemo, useState } from 'react'
import { CheckCircle2, Loader2, PenLine } from 'lucide-react'
import { HandtekeningVak } from '@/components/admin/handtekening-vak'
import { VOORWAARDEN_URL, PRIVACY_PAD, AKKOORD_PRIVACY_TEKST, akkoordVoorwaardenTekst, type EigenVoorwaarden } from '@/lib/voorwaarden'
import { NGS } from '@/lib/ngs-merk'

const euro = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })

/**
 * De klant kiest welke workflows hij neemt en tekent (werking versie 3, fase 5):
 * naam, twee verplichte vinkjes (voorwaarden en privacy) en een handtekening.
 * Twee keer tekenen telt één keer; er vertrekt geen mail naar de klant.
 */
export function RapportAkkoord({ token, contact, klant, workflows, voorwaarden: eigen, betaling, versie }: {
  token: string; contact: string | null; klant: string
  workflows: { id: string; naam: string; prijs: number | null }[]
  voorwaarden: EigenVoorwaarden | null
  betaling: { tekst: string; versie: string } | null
  /** Wanneer het rapport dat hier staat afgerond werd: gaat mee bij het tekenen. */
  versie: string | null
}) {
  const [kies, setKies] = useState<Set<string>>(() => new Set(workflows.map((w) => w.id)))
  const [naam, setNaam] = useState(contact ?? '')
  const [voorwaarden, setVoorwaarden] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [png, setPng] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const [klaar, setKlaar] = useState<{ aantal: number; totaal: number } | null>(null)
  const totaal = useMemo(() => workflows.filter((w) => kies.has(w.id)).reduce((s, w) => s + (w.prijs ?? 0), 0), [workflows, kies])

  const wissel = (id: string, aan: boolean) => setKies((s) => { const n = new Set(s); if (aan) n.add(id); else n.delete(id); return n })
  const teken = async () => {
    if (!kies.size) { setFout('Kies minstens één workflow.'); return }
    if (naam.trim().length < 2) { setFout('Vul je voornaam en naam in.'); return }
    if (!voorwaarden || !privacy) { setFout('Vink aan dat je akkoord gaat met de algemene voorwaarden en de privacyverklaring.'); return }
    if (!png) { setFout('Teken je handtekening.'); return }
    setBezig(true); setFout(null)
    try {
      const r = await fetch(`/api/rapport/${encodeURIComponent(token)}/teken`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naam, workflows: [...kies], akkoord_voorwaarden: voorwaarden, akkoord_privacy: privacy, handtekening: png, voorwaarden_versie: eigen?.versie ?? null, rapport_versie: versie }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Er ging iets mis.')
      setKlaar({ aantal: Number(j.aantal) || kies.size, totaal: Number(j.totaal) || totaal })
    } catch (e) { setFout(e instanceof Error ? e.message : 'Er ging iets mis.') } finally { setBezig(false) }
  }

  if (klaar) {
    return (
      <section key="klaar" className="bg-white rounded-2xl border border-[#DEDDD8] p-5 sm:p-6 space-y-2">
        <p className="font-semibold flex items-center gap-2"><CheckCircle2 className="h-5 w-5" style={{ color: NGS.blauw }} />Bedankt, het rapport is getekend.</p>
        <p className="text-sm text-[#5E5E5E]">{klaar.aantal === 1 ? 'Eén workflow' : `${klaar.aantal} workflows`}, samen {euro(klaar.totaal)} excl. btw. We nemen snel contact op om de bouw te plannen.</p>
        <button type="button" onClick={() => window.location.reload()} className="text-sm underline">Rapport met je akkoord bekijken</button>
      </section>
    )
  }

  const vink = (aan: boolean, zet: (v: boolean) => void, tekst: string, link: string, linkTekst: string) => (
    <label className="flex items-start gap-3 cursor-pointer">
      <input type="checkbox" checked={aan} onChange={(e) => zet(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300" style={{ accentColor: NGS.blauw }} />
      <span className="text-sm text-[#0B0B0C]">
        {tekst}
        <a href={link} target="_blank" rel="noreferrer" className="block mt-0.5 text-[11px] text-[#5E5E5E] underline underline-offset-2">{linkTekst}</a>
      </span>
    </label>
  )

  return (
    <section className="bg-white rounded-2xl border border-[#DEDDD8] p-5 sm:p-6 space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-[#0B0B0C]">Welke workflows neem je?</h2>
        <p className="text-sm text-[#5E5E5E]">Vink aan wat we voor {klant} bouwen en teken onderaan.</p>
      </div>
      <ul className="space-y-2">
        {workflows.map((w) => (
          <li key={w.id}>
            <label className="flex items-center gap-3 rounded-xl border border-[#DEDDD8] px-3.5 py-3 cursor-pointer">
              <input type="checkbox" checked={kies.has(w.id)} onChange={(e) => wissel(w.id, e.target.checked)} className="h-5 w-5 shrink-0" style={{ accentColor: NGS.blauw }} aria-label={`${w.naam} nemen`} />
              <span className="flex-1 min-w-0 text-sm text-[#0B0B0C]">{w.naam}</span>
              {w.prijs ? <span className="text-sm tabular-nums shrink-0">{euro(w.prijs)}</span> : null}
            </label>
          </li>
        ))}
      </ul>
      {/* Eén tekst per element: op een vertaalde pagina werkt React losse stukken tekst niet meer bij, en dan stond er een oud bedrag. */}
      <p className="text-sm font-semibold">{`Samen ${euro(totaal)} excl. btw`}</p>

      <div>
        <label className="block text-xs font-medium text-[#5E5E5E] mb-1" htmlFor="rapport-naam">Voornaam en naam</label>
        <input id="rapport-naam" className="w-full rounded-xl border border-[#DEDDD8] px-3 py-2.5 text-base" value={naam} onChange={(e) => setNaam(e.target.value)} autoComplete="name" maxLength={80} />
      </div>
      <div className="space-y-3">
        {eigen ? (
          <div>
            <label className="flex items-start gap-3 cursor-pointer">
              <input type="checkbox" checked={voorwaarden} onChange={(e) => setVoorwaarden(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0" style={{ accentColor: NGS.blauw }} />
              <span className="text-sm text-[#0B0B0C]">{akkoordVoorwaardenTekst(eigen)}</span>
            </label>
            <details className="ml-8 mt-1">
              <summary className="text-[11px] text-[#5E5E5E] underline underline-offset-2 cursor-pointer">Lees nu de algemene voorwaarden</summary>
              <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-[#DEDDD8] p-3 text-xs text-[#0B0B0C] whitespace-pre-wrap">{eigen.tekst}</div>
            </details>
          </div>
        ) : vink(voorwaarden, setVoorwaarden, akkoordVoorwaardenTekst(null), VOORWAARDEN_URL, 'Lees nu de algemene voorwaarden')}
        {vink(privacy, setPrivacy, AKKOORD_PRIVACY_TEKST, PRIVACY_PAD, 'Lees nu de privacyverklaring')}
        {betaling && (
          <details>
            <summary className="text-[11px] text-[#5E5E5E] underline underline-offset-2 cursor-pointer">Betalingsvoorwaarden en verwijlintrest</summary>
            <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-[#DEDDD8] p-3 text-xs text-[#0B0B0C] whitespace-pre-wrap">{betaling.tekst}</div>
          </details>
        )}
      </div>
      <div className="space-y-1">
        <p className="text-sm text-[#0B0B0C] flex items-center gap-1.5"><PenLine className="h-4 w-4" />Je handtekening</p>
        <HandtekeningVak onChange={setPng} hoogte={150} />
        <p className="text-[11px] text-[#5E5E5E]">Je handtekening komt met de datum en het uur op het rapport.</p>
      </div>
      {fout && <p className="text-sm text-red-700" role="alert">{fout}</p>}
      <button type="button" onClick={teken} disabled={bezig} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-base font-semibold text-white disabled:opacity-60" style={{ background: NGS.blauw }}>
        {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />}<span>{`Ja, ik teken voor ${kies.size === 1 ? 'deze workflow' : `deze ${kies.size} workflows`}`}</span>
      </button>
    </section>
  )
}
