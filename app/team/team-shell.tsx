'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { CalendarDays, CalendarPlus, Bell, LogOut, LayoutDashboard, Palmtree, ClipboardList } from 'lucide-react'
import { uitloggen } from '@/lib/uitloggen'
import { Logo } from '@/components/logo'

// Inklokken en uren zijn weg: planning (inboekingen bevestigen), beschikbaarheid, verlof (versie 3, fase 4) en meldingen.
// Opdrachten (29 nov 2026): werkopdrachten met briefing, taken, bestanden en uren.
const NAV: { href: string; label: string; icon: typeof CalendarDays; exact?: boolean }[] = [
  { href: '/team/opdrachten', label: 'Opdrachten', icon: ClipboardList },
  { href: '/team/planning', label: 'Planning', icon: CalendarDays },
  { href: '/team/beschikbaarheid', label: 'Beschikbaar', icon: CalendarPlus },
  { href: '/team/verlof', label: 'Verlof', icon: Palmtree },
  { href: '/team/meldingen', label: 'Meldingen', icon: Bell },
]

/** Mobiele shell: kop bovenaan, navigatie onderaan (duim-vriendelijk), op desktop gecentreerd. */
export function TeamShell({ voornaam, portaal = false, children }: { voornaam: string; portaal?: boolean; children: React.ReactNode }) {
  const pad = usePathname()
  const [ongelezen, setOngelezen] = useState(0)

  useEffect(() => {
    let weg = false
    // Lukt het even niet, dan blijft de teller staan zoals hij was.
    const haal = () => fetch('/api/team/meldingen', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      if (!weg && j.meldingen) setOngelezen((j.meldingen as { gelezen_op: string | null }[]).filter((m) => !m.gelezen_op).length)
    }).catch(() => {})
    haal()
    const t = setInterval(haal, 60000)
    return () => { weg = true; clearInterval(t) }
  }, [pad])

  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-30 px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="glas rounded-full max-w-2xl mx-auto flex items-center justify-between pl-2 pr-4 h-12">
          <div className="flex items-center gap-2"><Logo className="h-8 w-8" /><span className="font-semibold text-sm">Hoi {voornaam}</span></div>
          <div className="flex items-center gap-3">
            {portaal && <Link href="/admin" prefetch={false} className="text-xs text-gray-600 hover:text-black inline-flex items-center gap-1"><LayoutDashboard className="h-4 w-4" />Portaal</Link>}
            <button type="button" onClick={() => { void uitloggen() }} className="text-xs text-gray-500 hover:text-black inline-flex items-center gap-1"><LogOut className="h-4 w-4" />Uitloggen</button>
          </div>
        </div>
      </header>
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 py-4 pb-32">{children}</main>
      <nav className="fixed bottom-0 inset-x-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none">
        <div className="glas rounded-3xl max-w-2xl mx-auto grid grid-cols-5 px-1 pointer-events-auto">
          {NAV.map((n) => {
            const actief = n.exact ? pad === n.href : pad.startsWith(n.href)
            const Icon = n.icon
            return (
              <Link key={n.href} href={n.href} prefetch={false} className={`relative flex flex-col items-center gap-0.5 py-2 text-[11px] ${actief ? 'text-black font-semibold' : 'text-gray-500'}`}>
                <span className={`rounded-full px-3.5 py-1 ${actief ? 'm-pil' : ''}`}><Icon className="h-5 w-5" /></span>
                {n.label}
                {n.href === '/team/meldingen' && ongelezen > 0 && <span className="absolute top-1 right-[18%] min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] leading-4 text-center">{ongelezen}</span>}
              </Link>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
