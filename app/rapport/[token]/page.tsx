export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import type { Metadata } from 'next'
import { CheckCircle2, Download, FileText } from 'lucide-react'
import { createAdminSupabaseClient, getSessionUser, getUserRole, isActiveStaff } from '@/lib/supabase/server'
import { isAutomatischeBezoeker } from '@/lib/klant-geopend'
import { NgsKop, NgsSchil, NgsVoet } from '@/components/ngs-merk'
import { NGS } from '@/lib/ngs-merk'
import { maatLabel } from '@/lib/werking/instellingen'
import { viaLabel } from '@/lib/ngs/verkoop-v3'
import { rapportVanToken, registreerRapportGeopend } from '@/lib/ngs/rapport-link-server'
import { RapportAkkoord } from './akkoord'

export const metadata: Metadata = { title: 'Auditrapport', robots: { index: false, follow: false } }

const datum = (d: string) => new Date(d).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })
const euro = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const getal = (n: number) => n.toLocaleString('nl-BE', { maximumFractionDigits: 1 })

/**
 * Het auditrapport van NextGenSolutions voor de klant (werking versie 3, fase 5).
 * Persoonlijke link, geen login. De klant kiest welke workflows hij neemt en
 * tekent. "Geopend" telt enkel als de klant kijkt (niet het team, geen
 * linkvoorbeelden). Alles komt uit klantWorkflow: nooit de formule, de uurwaarde of de uurprijs.
 */
export default async function RapportPagina({ params }: { params: { token: string } }) {
  const admin = createAdminSupabaseClient()
  const r = await rapportVanToken(admin, params.token)
  if (!r) notFound()
  const { rapport } = r

  if (!rapport.getekend) {
    const h = headers()
    const ua = h.get('user-agent')
    let team = false
    try { const ik = await getSessionUser(); team = !!ik && ((await getUserRole(ik.id)) === 'admin' || (await isActiveStaff(ik.id))) } catch { team = false }
    if (!team && !isAutomatischeBezoeker(ua)) await registreerRapportGeopend(admin, r.linkId, r.deal.id).catch(() => {})
  }

  const g = rapport.getekend
  return (
    <NgsSchil>
      <NgsKop label="Auditrapport" breedte="4xl" />
      <main className="max-w-4xl mx-auto px-4 py-6 space-y-5">
        <section className="bg-white rounded-2xl border border-[#DEDDD8] p-5 sm:p-6 space-y-3">
          <p className="text-xs text-[#5E5E5E]">Auditrapport{rapport.afgerond_op ? ` van ${datum(rapport.afgerond_op)}` : ''}</p>
          <h1 className="text-2xl font-semibold text-[#0B0B0C]">{rapport.bedrijf}</h1>
          <p className="text-sm text-[#5E5E5E]">
            {rapport.workflows.length === 1 ? 'Eén workflow' : `${rapport.workflows.length} workflows`} met een vaste prijs. Elke oplossing heeft een interface of minstens een logboek. Na de bouw volgt een oplevering met video{rapport.nazorgWeken ? ` en ${rapport.nazorgWeken} ${rapport.nazorgWeken === 1 ? 'week' : 'weken'} nazorg` : ''}.
          </p>
          <a href={`/rapport/${params.token}/document?download=1`} className="inline-flex items-center gap-2 rounded-xl border border-[#DEDDD8] bg-white px-4 py-2.5 text-sm font-medium text-[#0B0B0C] hover:bg-[#F4F3EF]">
            <Download className="h-4 w-4" />Rapport als pdf
          </a>
        </section>

        {g ? (
          <section className="bg-white rounded-2xl border border-[#DEDDD8] p-5 sm:p-6 space-y-3">
            <p className="flex items-center gap-2 font-semibold text-[#0B0B0C]"><CheckCircle2 className="h-5 w-5" style={{ color: NGS.blauw }} />Getekend{g.door ? ` door ${g.door}` : ''} op {datum(g.op)}{g.via && g.via !== 'app' ? ` (${viaLabel(g.via)?.toLowerCase()})` : ''}. Bedankt!</p>
            <ul className="divide-y divide-[#DEDDD8]">
              {g.workflows.map((w) => (
                <li key={w.id} className="py-2 flex items-start justify-between gap-3 text-sm">
                  <span className="min-w-0">{w.naam}</span>
                  {w.prijs ? <span className="tabular-nums shrink-0">{euro(w.prijs)}</span> : null}
                </li>
              ))}
            </ul>
            <p className="text-sm font-semibold">Samen {euro(g.totaal)} excl. btw</p>
            <p className="text-xs text-[#5E5E5E]">We nemen snel contact op om de bouw te plannen. De pdf met je akkoord staat hierboven.</p>
          </section>
        ) : (
          <>
            <section className="space-y-3">
              {rapport.workflows.map((w, i) => (
                <article key={w.id} className="bg-white rounded-2xl border border-[#DEDDD8] p-5 space-y-2">
                  <p className="text-[11px] uppercase tracking-wider" style={{ color: NGS.blauw }}>Workflow {i + 1}</p>
                  <h2 className="text-lg font-semibold text-[#0B0B0C]">{w.naam}</h2>
                  <p className="text-sm text-[#5E5E5E] flex flex-wrap gap-x-4 gap-y-1">
                    {w.andere_waarde ? <span>Project zonder tijdswinst</span> : w.maat ? <span>Maat: {maatLabel(w.maat)}</span> : null}
                    {w.prijs ? <span className="font-semibold text-[#0B0B0C]">{euro(w.prijs)} excl. btw</span> : null}
                    {w.uren_per_week ? <span>Bespaard: {getal(w.uren_per_week)} uur per week</span> : null}
                    {w.terugverdientijd_maanden ? <span>Terugverdiend in ongeveer {getal(w.terugverdientijd_maanden)} maanden</span> : null}
                  </p>
                  {w.oplossing && <p className="text-sm text-[#0B0B0C] whitespace-pre-line">{w.oplossing}</p>}
                </article>
              ))}
              {!rapport.workflows.length && <p className="text-sm text-[#5E5E5E] flex items-center gap-2"><FileText className="h-4 w-4" />Het rapport heeft nog geen workflows.</p>}
            </section>
            {rapport.workflows.length > 0 && (
              <RapportAkkoord token={params.token} contact={rapport.contact} klant={rapport.bedrijf}
                workflows={rapport.workflows.map((w) => ({ id: w.id, naam: w.naam, prijs: w.prijs }))}
                voorwaarden={rapport.voorwaarden} betaling={rapport.betaling} versie={rapport.afgerond_op} />
            )}
          </>
        )}
        <p className="text-xs text-[#5E5E5E] text-center">Vragen over het rapport? Antwoord op de mail waarmee je deze link kreeg.</p>
      </main>
      <NgsVoet />
    </NgsSchil>
  )
}
