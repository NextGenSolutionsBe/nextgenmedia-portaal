'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Contact, CalendarDays, Bell, UserCog, Settings, ClipboardCheck } from 'lucide-react'
import { SectieMedewerkers } from '@/app/admin/instellingen/sectie-medewerkers'
import { OverzichtTab } from './overzicht-tab'
import { PlanningTab } from './planning-tab'
import { MeldingenTab } from './meldingen-tab'
import { TeBeslissenTab } from './te-beslissen-tab'

const TABS = [
  { key: 'overzicht', label: 'Personeel', icon: Contact },
  { key: 'beslissen', label: 'Te beslissen', icon: ClipboardCheck },
  { key: 'planning', label: 'Planning', icon: CalendarDays },
  { key: 'meldingen', label: 'Meldingen', icon: Bell },
  { key: 'accounts', label: 'Accounts en rechten', icon: UserCog },
] as const
type Tab = (typeof TABS)[number]['key']

export function PersoneelClient({ isAdmin = false }: { isAdmin?: boolean }) {
  const zoek = useSearchParams()
  const router = useRouter()
  const tabs = TABS.filter((t) => (t.key !== 'accounts' && t.key !== 'beslissen') || isAdmin)
  const tab = (tabs.some((t) => t.key === zoek.get('tab')) ? zoek.get('tab') : 'overzicht') as Tab
  const kies = (t: Tab) => router.replace(`/admin/personeel${t === 'overzicht' ? '' : `?tab=${t}`}`, { scroll: false })
  return (
    <div className="space-y-5 animate-fade-in">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold flex items-center gap-2"><Contact className="h-6 w-6" />Personeel</h1>
        <p className="text-sm text-gray-500 mt-0.5">Dossiers, planning en logins van iedereen die voor ons werkt.</p>
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {tabs.map((t) => {
          const Icon = t.icon
          return <button key={t.key} type="button" onClick={() => kies(t.key)} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border whitespace-nowrap transition-colors ${tab === t.key ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}><Icon className="h-4 w-4" />{t.label}</button>
        })}
      </div>
      {tab === 'overzicht' && <OverzichtTab />}
      {tab === 'planning' && <PlanningTab />}
      {tab === 'meldingen' && <MeldingenTab />}
      {tab === 'beslissen' && isAdmin && <TeBeslissenTab />}
      {tab === 'accounts' && isAdmin && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-sm text-gray-500">Interne logins, rollen en modules. Elke login heeft automatisch een personeelsdossier (uren, planning, documenten) — één persoon, één account.</p>
            <Link href="/admin/instellingen?tab=rechten" prefetch={false} className="btn-secondary text-sm"><Settings className="h-4 w-4" />Gebruikersrechten</Link>
          </div>
          <SectieMedewerkers isAdmin />
        </div>
      )}
    </div>
  )
}
