'use client'

import { useCallback, useEffect, useState } from 'react'
import { CalendarCheck, AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { GEEN_CONTENTKALENDER } from '@/lib/content/agenda-sync'

/**
 * Contentkalender → Agenda: waar deze kalender in de agenda staat (de lijst
 * "… CONTENTKALENDER" van de klant), of waarom het niet kan. Overzetten gebeurt
 * vanzelf; de knop is er voor wie het meteen wil zien.
 */
export function AgendaKoppeling({ clientId }: { clientId: string }) {
  const [stand, setStand] = useState<{ ok: boolean; pad?: string; fout?: string } | null>(null)
  const [bezig, setBezig] = useState(false)
  const laad = useCallback(() => {
    let weg = false
    setStand(null)
    fetch(`/api/admin/social-content/agenda?client_id=${clientId}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!weg) setStand(r.ok ? j : { ok: false, fout: j.error ?? 'Kon de agenda niet nakijken.' }) })
      .catch(() => { if (!weg) setStand(null) })
    return () => { weg = true }
  }, [clientId])
  useEffect(() => laad(), [laad])

  const nu = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/social-content/agenda', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.ok === false) { setStand({ ok: false, fout: j.fout ?? j.error ?? 'Overzetten mislukt.' }); return }
      const n = (j.nieuw ?? 0) + (j.bijgewerkt ?? 0) + (j.overgenomen ?? 0)
      toast.success(n ? `${n} contentitem${n === 1 ? '' : 's'} bijgewerkt in de agenda.` : 'De agenda was al bij.')
    } finally { setBezig(false) }
  }

  if (!stand) return null
  if (!stand.ok) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
        <span>{stand.fout}{stand.fout === GEEN_CONTENTKALENDER && ' Maak in de agenda bij deze klant een lijst met "Contentkalender" in de naam; daarna loopt het vanzelf.'}</span>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-2 flex-wrap text-xs text-gray-600">
      <CalendarCheck className="h-4 w-4 text-gray-500" />
      <span>In de agenda: <span className="font-medium text-gray-800">{stand.pad}</span></span>
      <button type="button" onClick={nu} disabled={bezig} className="inline-flex items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 hover:border-gray-400 disabled:opacity-50">
        {bezig ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}Nu bijwerken
      </button>
    </div>
  )
}
