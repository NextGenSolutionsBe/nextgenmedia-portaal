'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { AlertCircle, ArrowUpRight, Loader2, Merge } from 'lucide-react'

/**
 * Dubbele kaarten (23 dec 2026): bovenaan het kaartvenster, enkel als de kaart dubbel
 * lijkt (zelfde klant, bedrijf en dienst). Openen toont de andere kaart; Samenvoegen
 * vraagt eerst een bevestiging en zet daarna alles op één kaart.
 */
export function DubbelBlok({ kaartId, dubbel, onOpen, onSamengevoegd }: {
  kaartId: string
  dubbel: { id: string; titel: string }[]
  onOpen: (id: string) => void
  onSamengevoegd: (blijftId: string) => void
}) {
  const [vraag, setVraag] = useState<string | null>(null)
  const [bezig, setBezig] = useState(false)

  const voegSamen = async (anderId: string) => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/opdrachten/samenvoegen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: kaartId, b: anderId }) })
      const j = (await r.json().catch(() => ({}))) as { blijft?: { id: string; titel: string }; error?: string }
      if (!r.ok || !j.blijft) throw new Error(j.error ?? 'Samenvoegen mislukt.')
      toast.success(`Samengevoegd. Alles staat nu op "${j.blijft.titel}".`)
      setVraag(null)
      onSamengevoegd(j.blijft.id)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Samenvoegen mislukt.')
    } finally { setBezig(false) }
  }

  return (
    <section className="mx-5 mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" aria-label="Dubbele kaart">
      <p className="flex items-start gap-2 font-medium">
        <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-amber-700" />
        Deze kaart lijkt dubbel: zelfde klant, bedrijf en dienst.
      </p>
      <ul className="mt-2 space-y-2">
        {dubbel.map((d) => (
          <li key={d.id} className="rounded-lg bg-white/70 border border-amber-200 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium truncate min-w-0 flex-1">{d.titel || 'Kaart zonder titel'}</span>
              <button type="button" onClick={() => onOpen(d.id)} className="btn-secondary text-xs h-8 px-2.5"><ArrowUpRight className="h-3.5 w-3.5" />Openen</button>
              <button type="button" onClick={() => setVraag(vraag === d.id ? null : d.id)} disabled={bezig} className="btn-primary text-xs h-8 px-2.5"><Merge className="h-3.5 w-3.5" />Samenvoegen</button>
            </div>
            {vraag === d.id && (
              <div className="mt-2 text-xs text-amber-950 space-y-2">
                <p>De kaart met het contract blijft (of die het verst staat). Notities, taken, offertes, mails, meetings en bestanden van de andere kaart verhuizen mee, en wat daar leeg is neemt ze over. Daarna verdwijnt de lege kaart. Dat kan je niet ongedaan maken.</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void voegSamen(d.id)} disabled={bezig} className="btn-primary text-xs h-8 px-3">
                    {bezig ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Merge className="h-3.5 w-3.5" />}Ja, samenvoegen
                  </button>
                  <button type="button" onClick={() => setVraag(null)} disabled={bezig} className="btn-secondary text-xs h-8 px-3">Annuleren</button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
