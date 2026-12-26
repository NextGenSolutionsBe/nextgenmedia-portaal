'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { KlantAanvullenVenster } from '@/app/admin/invoices/klant-gegevens'
import { ontbreektTekst } from '@/lib/opdrachten-keuze'
import type { KaartOpdracht, Klant } from './types'

/**
 * Klant koppelen aan een kaart (21 dec 2026, op vraag): een kaart hoort altijd een klant
 * met bedrijfsnaam, btw-nummer en adres te hebben. Zonder klant kies je er hier een (of
 * voeg je ze toe, met het btw-register); ontbreekt er iets bij de klant, dan vul je het aan.
 * Bewaart meteen; de prospectnaam op de kaart blijft in de geschiedenis.
 */
export function KlantKoppelen({ o, klantOpties, prospect, onKlantNieuw, onGekoppeld }: {
  o: KaartOpdracht
  klantOpties: KlantOptie[]
  /** De naam van de prospect: voorstel bij Nieuwe klant. */
  prospect: string | null
  onKlantNieuw: (k: Klant) => void
  onGekoppeld: () => void
}) {
  const [bezig, setBezig] = useState(false)
  const [aanvullen, setAanvullen] = useState(false)
  const ontbreekt = o.klant_ontbreekt ?? []
  if (!ontbreekt.length) return null

  const koppel = async (k: KlantOptie | null) => {
    if (!k) return
    setBezig(true)
    try {
      const r = await fetch('/api/admin/opdrachten', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, client_id: k.id }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Koppelen mislukt')
      toast.success(`Kaart gekoppeld aan ${k.company_name}.`)
      onGekoppeld()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Koppelen mislukt') } finally { setBezig(false) }
  }

  return (
    <section className="px-5 py-4 border-b border-gray-100">
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
        {ontbreekt.includes('klant') ? (
          <>
            <p className="text-sm font-semibold text-amber-900 flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />Klant koppelen</p>
            <p className="text-xs text-amber-900">Deze kaart heeft nog geen klant. Kies een bestaande klant of voeg ze toe: met het btw-nummer komen naam en adres uit het btw-register.</p>
            <div className="bg-white rounded-lg">
              <KlantKiezer id="kaart-klant-koppelen" klanten={klantOpties} waarde="" bron="opdracht"
                vooraf={prospect ? { company_name: prospect } : null}
                onKies={(k) => void koppel(k)}
                onNieuw={(k) => { onKlantNieuw({ id: k.id, naam: k.company_name, contact_name: k.contact_name ?? null, email: k.email ?? null }); void koppel(k) }} />
            </div>
            {bezig && <p className="text-xs text-amber-900 inline-flex items-center gap-1.5"><Loader2 className="h-3.5 w-3.5 animate-spin" />Koppelen…</p>}
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-amber-900 flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />Bij de klant ontbreekt nog: {ontbreektTekst(ontbreekt)}</p>
            <button type="button" onClick={() => setAanvullen(true)} className="btn-secondary text-xs">Klantgegevens aanvullen</button>
          </>
        )}
      </div>
      {aanvullen && o.client_id && (
        <KlantAanvullenVenster klantId={String(o.client_id)} onSluit={() => setAanvullen(false)} onKlaar={() => { setAanvullen(false); onGekoppeld() }} />
      )}
    </section>
  )
}
