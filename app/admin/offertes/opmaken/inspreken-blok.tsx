'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Mic, Sparkles, Undo2 } from 'lucide-react'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import type { OfferteVoorstel } from '@/lib/offerte-inspreken'

export type InspraakSamenvatting = { gevuld: string[]; behouden: string[]; notities: string[] }

/**
 * Offerte inspreken (2 dec 2026): vertellen of typen wat erin moet, de AI
 * stelt de velden voor en de editor vult ze in. Standaard enkel lege velden;
 * Ongedaan maken zet het formulier terug. Er wordt niets bewaard of verstuurd.
 * `vulIn` past het voorstel toe (`opnieuw` = vanaf de stand van voor het
 * vorige invullen) en zegt wat er gebeurde; `ongedaan` zet terug.
 */
export function InsprekenBlok({ vulIn, ongedaan, kanOngedaan }: {
  vulIn: (v: OfferteVoorstel, overschrijven: boolean, opnieuw: boolean) => InspraakSamenvatting
  ongedaan: () => void
  kanOngedaan: boolean
}) {
  const [open, setOpen] = useState(false)
  const [tekst, setTekst] = useState('')
  const [luistert, setLuistert] = useState(false)
  const [leest, setLeest] = useState(false)
  const [overschrijven, setOverschrijven] = useState(false)
  const [uitkomst, setUitkomst] = useState<{ v: OfferteVoorstel; s: InspraakSamenvatting } | null>(null)
  // Na het wachten op de AI: invullen op de stand van nu (wat intussen getypt werd, blijft).
  const vulInNu = useRef(vulIn)
  vulInNu.current = vulIn

  const lees = async () => {
    setLeest(true)
    try {
      const r = await fetch('/api/admin/offertes/inspreken', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tekst }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Invullen mislukt')
      const v = j.voorstel as OfferteVoorstel
      setUitkomst({ v, s: vulInNu.current(v, overschrijven, false) })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Invullen mislukt') } finally { setLeest(false) }
  }

  const tochOverschrijven = () => { if (uitkomst) setUitkomst({ v: uitkomst.v, s: vulIn(uitkomst.v, true, true) }) }
  const terug = () => { ongedaan(); setUitkomst(null) }

  return (
    <section className="card-base space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-gray-900 flex items-center gap-1.5"><Mic className="h-4 w-4" />Offerte inspreken</h2>
          <p className="text-xs text-gray-500 mt-0.5">Vertel wat erin moet. De velden worden ingevuld, je kijkt alles na voor je bewaart.</p>
        </div>
        <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open} className={`btn-secondary !py-1.5 text-sm shrink-0 ${open ? '!bg-black !text-white !border-black' : ''}`}><Mic className="h-4 w-4" />Inspreken</button>
      </div>

      {open && (
        <div className="space-y-2">
          <p className="text-sm text-gray-700">Zeg voor wie, wat je aanbiedt, hoeveel en tegen welke prijs. Klik op de microfoon, spreek, en klik opnieuw om te stoppen. Typen of plakken kan ook.</p>
          <textarea className="input-base min-h-[110px] text-sm" value={tekst} onChange={(e) => setTekst(e.target.value)} maxLength={20_000} aria-label="Wat moet er in de offerte?"
            placeholder="Bv. Offerte voor Bakkerij Peeters. Contentshoot op 15 januari voor reels: drie reels voor 700 euro, ondertiteling inbegrepen. Geldig tot eind januari." />
          <div className="flex items-center gap-2 flex-wrap">
            <DicteerKnop zet={setTekst} context="Offerte voor een klant: diensten, aantallen, datums en prijzen" onBezig={setLuistert} />
            <label className="flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={overschrijven} onChange={(e) => setOverschrijven(e.target.checked)} />Ook velden overschrijven die al ingevuld zijn
            </label>
            <span className="flex-1" />
            <button type="button" className="btn-primary !py-1.5 text-sm" disabled={leest || luistert || tekst.trim().length < 10} onClick={() => void lees()}>
              {leest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{leest ? 'Bezig met invullen…' : 'Invullen'}
            </button>
          </div>
        </div>
      )}

      {uitkomst && (
        <div className="rounded-xl bg-gray-50 border border-gray-200 px-3 py-2 text-xs text-gray-700 space-y-1.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1">{uitkomst.s.gevuld.length ? 'Ingevuld uit je tekst. Kijk alles na voor je bewaart.' : 'Er viel niets nieuws in te vullen.'}</span>
            {kanOngedaan && <button type="button" className="inline-flex items-center gap-1 text-gray-600 hover:text-black shrink-0" onClick={terug}><Undo2 className="h-3.5 w-3.5" />Ongedaan maken</button>}
          </div>
          {uitkomst.s.gevuld.length > 0 && <p><span className="font-medium">Ingevuld:</span> {uitkomst.s.gevuld.join(', ')}.</p>}
          {uitkomst.s.behouden.length > 0 && (
            <p>
              <span className="font-medium">Bleef staan, want al ingevuld:</span> {uitkomst.s.behouden.join(', ')}.{' '}
              <button type="button" className="underline hover:text-black" onClick={tochOverschrijven}>Toch overschrijven</button>
            </p>
          )}
          {uitkomst.v.klantGehoord && <p className="text-amber-800">Klant &quot;{uitkomst.v.klantGehoord}&quot; niet gevonden. Kies of voeg ze toe bij Klant.</p>}
          {uitkomst.v.weggelaten.length > 0 && <p className="text-amber-800">Niet overgenomen, want niet gezegd of niet in onze prijslijst: {uitkomst.v.weggelaten.join(', ')}. Vul zelf in als het klopt.</p>}
          {uitkomst.s.notities.map((n, i) => <p key={i} className="text-amber-800">{n}</p>)}
          {uitkomst.v.opmerking && <p>{uitkomst.v.opmerking}</p>}
        </div>
      )}
    </section>
  )
}
