export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { Download, FileCode2 } from 'lucide-react'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { leesFactuurLink } from '@/lib/facturen/factuur-mail-server'
import { datumBe, euroBe, MERK_INFO } from '@/lib/facturen/factuur-document'
import { VOORWAARDEN_URL } from '@/lib/facturen/voorwaarden'
import { NgmKop, NgmSchil, NgmVoet } from '@/components/ngm-merk'
import { NgsKop, NgsSchil, NgsVoet } from '@/components/ngs-merk'

export const metadata: Metadata = { title: 'Factuur', robots: { index: false, follow: false } }

/**
 * "Bekijk factuur" uit de factuurmail: de factuur zoals ze vertrok, downloaden
 * als pdf (en xml als ze via Peppol ging), betalen met de QR-code, en een klein
 * linkje naar de algemene voorwaarden. Persoonlijke link (enkel de SHA-256), geen login.
 */
export default async function FactuurPagina({ params }: { params: { token: string } }) {
  const l = await leesFactuurLink(createAdminSupabaseClient(), params.token)
  if (!l) notFound()
  const i = l.info
  const ngs = i.merk === 'nextgensolutions'
  const Schil = ({ children }: { children: React.ReactNode }) => (ngs ? <NgsSchil>{children}<NgsVoet /></NgsSchil> : <NgmSchil>{children}<NgmVoet /></NgmSchil>)
  const woord = i.credit ? 'Creditnota' : 'Factuur'
  const basis = `/factuur/${params.token}`
  const knop = 'inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-medium text-gray-800 hover:bg-gray-50'
  return (
    <Schil>
      {ngs ? <NgsKop label={woord} breedte="4xl" /> : <NgmKop label={woord} breedte="4xl" />}
      <main className="max-w-4xl mx-auto px-4 py-6 space-y-5">
        <section className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6">
          <p className="text-xs text-gray-500">{woord} {i.nummer} van {MERK_INFO[i.merk].naam} aan {i.klant}</p>
          <h1 className="text-2xl font-semibold text-gray-900 mt-1">{euroBe(i.bedrag)}</h1>
          <p className="text-sm text-gray-600 mt-1">{i.credit ? <>Van {datumBe(i.datum)} · gaat af van factuur {i.credit.nummer} van {datumBe(i.credit.datum)}{i.credit.reden && <><br />Reden: {i.credit.reden}</>}</> : <>Factuurdatum {datumBe(i.datum)} · te betalen tegen {datumBe(i.vervaldatum)}</>}</p>
          <div className="mt-5 flex flex-col sm:flex-row gap-3">
            <a href={`${basis}/document?download=1`} className={knop}><Download className="h-4 w-4" />Download pdf</a>
            {l.xml_pad && <a href={`${basis}/xml`} className={knop}><FileCode2 className="h-4 w-4" />Download xml (Peppol)</a>}
          </div>
        </section>

        {i.qr && (
          <section className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 flex flex-col sm:flex-row gap-5 sm:items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${basis}/qr`} alt="QR-code om te betalen" width={160} height={160} className="h-40 w-40 rounded-lg border border-gray-200 bg-white" />
            <div className="text-sm text-gray-700 space-y-1">
              <p className="font-semibold text-gray-900">Scan &amp; betaal met je bankapp</p>
              <p>IBAN {i.iban} · BIC {i.bic}</p>
              {i.mededeling && <p>Mededeling {i.mededeling}</p>}
              <p>Bedrag {euroBe(i.bedrag)}</p>
            </div>
          </section>
        )}

        <section className="bg-white rounded-2xl border border-gray-200 overflow-hidden">
          <iframe src={`${basis}/document`} title={`${woord} ${i.nummer}`} className="w-full h-[75vh] min-h-[480px] bg-gray-100" />
        </section>

        <p className="text-xs text-gray-500 text-center">
          Vragen over deze {woord.toLowerCase()}? Antwoord op de mail. · <a href={VOORWAARDEN_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">Algemene voorwaarden</a>
        </p>
      </main>
    </Schil>
  )
}
