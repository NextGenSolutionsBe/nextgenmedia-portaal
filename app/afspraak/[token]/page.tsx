export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { CalendarX } from 'lucide-react'
import { NgmKop, NgmSchil, NgmVoet } from '@/components/ngm-merk'
import { NgsKop, NgsSchil, NgsVoet } from '@/components/ngs-merk'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { linkVoorToken } from '@/lib/bellijsten/afspraak-server'
import { AfspraakClient } from './afspraak-client'

export const metadata: Metadata = { title: 'Afspraak aanvragen', robots: { index: false, follow: false } }

/**
 * Afspraak aanvragen via de persoonlijke link uit een mail van de bellijst: een vrij moment
 * kiezen (9 tot 5, werkdagen, vanaf morgen) in de huisstijl van het bedrijf dat mailde.
 * Wij bevestigen; daarna komt de uitnodiging met de Google Meet-link.
 */
export default async function AfspraakPagina({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const l = await linkVoorToken(createAdminSupabaseClient(), token).catch(() => null)
  const ngs = l?.bedrijf === 'nextgensolutions'
  const Schil = ngs ? NgsSchil : NgmSchil
  const inhoud = !l ? (
    <div className="flex-1 flex items-center justify-center p-4">
      <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center max-w-md">
        <div className="h-12 w-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3"><CalendarX className="h-6 w-6 text-gray-500" /></div>
        <h1 className="font-semibold text-lg mb-1">Deze link werkt niet.</h1>
        <p className="text-sm text-gray-500">Kijk of je de volledige link uit de mail gebruikte, of antwoord gewoon op de mail.</p>
      </div>
    </div>
  ) : (
    <main className="flex-1 px-4 py-6 sm:py-10"><AfspraakClient token={token} /></main>
  )
  return (
    <Schil>
      {ngs ? <NgsKop label="Afspraak" breedte="2xl" /> : <NgmKop label="Afspraak" breedte="2xl" />}
      {inhoud}
      {ngs ? <NgsVoet /> : <NgmVoet />}
    </Schil>
  )
}
