'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { NAKIJK_SOORTEN } from '@/lib/werking/medewerkers'
import { PaginaLink } from '@/components/admin/mijn-modules'

type Data = {
  nakijken: boolean; drempel: number; tellers: Record<string, number> | null
  aanvragen: { id: string; label: string; titel: string; href: string | null; status: string; opmerking: string | null; beoordeeld_door: string | null; created_at: string }[]
  gebroken: { id: string; titel: string; deadline: string; nieuwe_afspraak: string | null }[]
  telperiode: number
}
const STATUS: Record<string, string> = { wacht: 'Wacht op controle', goedgekeurd: 'Goedgekeurd', teruggestuurd: 'Teruggestuurd', ingetrokken: 'Ingetrokken' }
const dag = (iso: string) => new Date(iso).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })

/**
 * Mijn account (werking versie 3, fase 4): hoe ver ik sta met de eerste keren
 * nakijken, wat ik ter controle zette, en mijn gebroken afspraken. Enkel over
 * mezelf; niets als er niets is.
 */
export function MijnWerking() {
  const [d, setD] = useState<Data | null>(null)
  const laad = () => { fetch('/api/admin/account/medewerker', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then(setD).catch(() => null) }
  useEffect(() => { laad() }, [])
  if (!d) return null
  const open = d.aanvragen.filter((a) => a.status === 'wacht' || a.status === 'teruggestuurd' || a.status === 'goedgekeurd').slice(0, 8)
  if (!d.nakijken && !open.length && !d.gebroken.length) return null
  const trekIn = async (id: string) => {
    const r = await fetch('/api/admin/account/medewerker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actie: 'nakijken.intrekken', id }) })
    if (r.ok) { toast.success('Ingetrokken.'); laad() } else toast.error('Intrekken mislukt')
  }
  return (
    <div className="card-base space-y-3">
      <h2 className="font-semibold text-sm">Mijn werk en afspraken</h2>
      {d.nakijken && d.tellers && (
        <div>
          <div className="label-mono text-gray-500 mb-1">De eerste {d.drempel} keer nagekeken</div>
          <ul className="text-sm grid gap-1 sm:grid-cols-2">{NAKIJK_SOORTEN.map((s) => { const n = d.tellers![s.key] ?? 0; return <li key={s.key} className="flex justify-between gap-2"><span>{s.label}</span><span className={`tabular-nums ${n >= d.drempel ? 'text-green-800 font-semibold' : 'text-gray-600'}`}>{n >= d.drempel ? 'Je verstuurt zelf' : `${n} van ${d.drempel}`}</span></li> })}</ul>
        </div>
      )}
      {open.length > 0 && (
        <div>
          <div className="label-mono text-gray-500 mb-1">Ter controle</div>
          <ul className="text-sm space-y-1.5">{open.map((a) => (
            <li key={a.id} className="flex items-start gap-2 flex-wrap">
              <span className="flex-1 min-w-0">{a.href ? <PaginaLink href={a.href} prefetch={false} klik="underline">{a.titel}</PaginaLink> : a.titel} <span className="text-gray-500">· {a.label} · {dag(a.created_at)}</span>{a.opmerking && <span className="block text-gray-700">{a.beoordeeld_door ? `${a.beoordeeld_door.split(' ')[0]}: ` : ''}{a.opmerking}</span>}</span>
              <span className={`text-xs rounded-full px-2 py-0.5 border ${a.status === 'goedgekeurd' ? 'bg-green-50 text-green-800 border-green-200' : a.status === 'teruggestuurd' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-gray-100 text-gray-600 border-gray-200'}`}>{STATUS[a.status] ?? a.status}</span>
              {a.status === 'wacht' && <button type="button" onClick={() => trekIn(a.id)} className="text-xs text-gray-500 hover:text-gray-900">Intrekken</button>}
            </li>
          ))}</ul>
        </div>
      )}
      {d.gebroken.length > 0 && (
        <div>
          <div className="label-mono text-gray-500 mb-1">Gebroken afspraken, laatste {d.telperiode} dagen · {d.gebroken.length}</div>
          <ul className="text-sm space-y-1">{d.gebroken.map((g) => <li key={g.id}>{g.titel} <span className="text-gray-500">· deadline {dag(g.deadline)}</span>{g.nieuwe_afspraak && <span className="block text-gray-700">Nieuwe afspraak: {g.nieuwe_afspraak}</span>}</li>)}</ul>
        </div>
      )}
    </div>
  )
}
