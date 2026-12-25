import { dagBrussel } from '@/lib/personeel/tijd'

export const dynamic = 'force-dynamic'

import { createAdminSupabaseClient, getSessionUser, getUserRole, isActiveStaff } from '@/lib/supabase/server'
import { klantVelden, saneerVelden } from '@/lib/contracten/ons-velden'
import { documentVersie, gekendeTekenaar } from '@/lib/contracten/tekenlink'
import { notFound } from 'next/navigation'
import { headers } from 'next/headers'
import { isAutomatischeBezoeker, toestelVan } from '@/lib/klant-geopend'
import { FileText, CheckCircle2, Clock } from 'lucide-react'
import { SignatureForm } from './signature-form'
import { NgmKop, NgmSchil, NgmVoet } from '@/components/ngm-merk'
import { NgsKop, NgsSchil, NgsVoet } from '@/components/ngs-merk'
import { logContractEvent } from '@/lib/contract-audit'
import { isNietDoorgegaan } from '@/lib/contract-status'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { eigenVoorwaardenVoor } from '@/lib/voorwaarden'
import { juridischIngevuld } from '@/lib/werking/instellingen'
import { rijOfFout } from '@/lib/leesfout'

/** Opnieuw geopend binnen deze tijd is hetzelfde bezoek: één regel in de tijdlijn. */
const ZELFDE_BEZOEK_MS = 5 * 60_000

export default async function SignContractPage({ params }: { params: { token: string } }) {
  const admin = createAdminSupabaseClient()

  const contract = rijOfFout(await admin
    .from('contracts')
    .select('*')
    .eq('access_token', params.token)
    .maybeSingle())
  if (!contract) notFound()
  // Contracten van NextGenMedia (alles behalve NextGenSolutions) in de huisstijl van NextGenMedia.
  const ngm = (contract as { bedrijf?: string | null }).bedrijf !== 'nextgensolutions'
  // Eigen voorwaarden en betalingsvoorwaarden uit Instellingen → Werking → Juridische teksten (leeg = zoals vroeger).
  const juridisch = await leesInstellingen().then((i) => i.werking.juridisch).catch(() => null)
  const eigenVoorwaarden = juridisch ? eigenVoorwaardenVoor((contract as { bedrijf?: string | null }).bedrijf, juridisch) : null
  const betaling = juridisch && juridischIngevuld(juridisch.verwijlintrest) ? juridisch.verwijlintrest : null
  // NextGenMedia of NextGenSolutions: elk in de eigen huisstijl (lib/ngm-merk.ts, lib/ngs-merk.ts).
  const Schil = ({ children }: { children: React.ReactNode }) => (ngm ? <NgmSchil>{children}</NgmSchil> : <NgsSchil>{children}</NgsSchil>)

  // ── Vervaldatum: verlopen tekenlink blokkeert toegang ──────────────────────
  const alreadySignedStatus = contract.status === 'signed' || contract.status === 'getekend'
  // Geannuleerd, niet geaccepteerd of vervangen: niet meer te tekenen, en de status blijft zoals ze is.
  const nietGeldig = !alreadySignedStatus && isNietDoorgegaan(contract.status)
  let isExpired = false
  if (!alreadySignedStatus && !nietGeldig && contract.expires_at) {
    const today = dagBrussel(new Date())
    if (String(contract.expires_at).slice(0, 10) < today) {
      isExpired = true
      // Best-effort: markeer verlopen + log (één keer).
      if (contract.status !== 'expired') {
        // NIET stil wegslikken. Deze update faalde jarenlang op een te enge
        // CHECK-constraint zonder dat iemand het merkte; de status "Verlopen"
        // bestond wel in het scherm maar werd nooit bereikt. De ontvanger mag
        // er niets van merken, maar wij willen het in de logs zien.
        // Voorwaardelijk: tekende of annuleerde iemand het net, dan blijft dat staan.
        const { data: gezet, error } = await admin.from('contracts').update({ status: 'expired' }).eq('id', contract.id).eq('status', contract.status).select('id')
        if (error) console.error('[sign page] status → expired mislukt:', error.message)
        if (gezet?.length) try { await logContractEvent(admin, contract.id, 'expired', { meta: { via: 'sign-page' } }) } catch { }
      }
    }
  }

  if (nietGeldig) {
    return (
      <Schil>
        {ngm ? <NgmKop label="Contract" /> : <NgsKop label="Contract" />}
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center max-w-md">
            <div className="h-12 w-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
              <FileText className="h-6 w-6 text-gray-500" />
            </div>
            <h1 className="font-semibold text-lg mb-1">Dit contract is niet meer geldig.</h1>
            <p className="text-sm text-gray-500">Neem contact op met NextGenMedia als je vragen hebt.</p>
          </div>
        </div>
      </Schil>
    )
  }

  if (isExpired) {
    return (
      <Schil>
        {ngm ? <NgmKop label="Contract" /> : <NgsKop label="Contract" />}
        <div className="flex-1 flex items-center justify-center p-4">
          <div className="bg-white border border-gray-200 rounded-2xl p-8 text-center max-w-md">
            <div className="h-12 w-12 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-3">
              <Clock className="h-6 w-6 text-red-600" />
            </div>
            <h1 className="font-semibold text-lg mb-1">Deze tekenlink is verlopen.</h1>
            <p className="text-sm text-gray-500">Neem contact op met NextGenMedia voor een nieuwe ondertekeningslink.</p>
          </div>
        </div>
      </Schil>
    )
  }

  // ── Audit: geopend door de klant (best-effort) + status naar 'bekeken' ─────
  // Enkel als de klant kijkt: niet als iemand van het team ingelogd is (dan
  // geen melding "geopend"), en niet bij een linkvoorbeeld of virusscanner.
  if (!alreadySignedStatus) {
    const ua = headers().get('user-agent')
    let team = false
    try {
      const ik = await getSessionUser()
      team = !!ik && ((await getUserRole(ik.id)) === 'admin' || (await isActiveStaff(ik.id)))
    } catch { team = false }
    if (!team && !isAutomatischeBezoeker(ua)) {
      let zelfdeBezoek = false
      if (contract.klant_geopend_op) {
        const { data: vorige } = await admin.from('contract_events').select('created_at').eq('contract_id', contract.id).eq('event_type', 'opened').order('created_at', { ascending: false }).limit(1).maybeSingle()
        zelfdeBezoek = !!vorige && Date.now() - new Date(vorige.created_at).getTime() < ZELFDE_BEZOEK_MS
      }
      if (!zelfdeBezoek) {
        try { await logContractEvent(admin, contract.id, 'opened', { ua, meta: { via: 'sign-page', door: 'klant', toestel: toestelVan(ua) } }) } catch { }
      }
      const nu = new Date().toISOString()
      // Eerste keer dat de klant opent: datum bewaren (veerkrachtig vóór de migratie).
      if (!contract.klant_geopend_op) {
        const { error: e1 } = await admin.from('contracts').update({ klant_geopend_op: nu }).eq('id', contract.id).is('klant_geopend_op', null)
        if (e1 && !/klant_geopend_op/.test(e1.message)) console.error('[sign page] klant_geopend_op mislukt:', e1.message)
      }
      if (contract.status === 'sent') {
        // Voorwaardelijk: nooit een intussen getekend contract terugzetten.
        const { error } = await admin.from('contracts').update({ status: 'viewed' }).eq('id', contract.id).eq('status', 'sent')
        if (error) console.error('[sign page] status → viewed mislukt:', error.message)
      }
    }
  }

  // Fetch client details for pre-filled name/email/company
  let companyName: string | null = null
  let contactName: string | null = null
  let contactEmail: string | null = null

  if (contract.client_id) {
    // Lukt dit niet, dan zegt de pagina dat ze even niet laadt: anders vraagt ze "Wie tekent?" terwijl de naam op het contract al vastligt.
    const clientRow = rijOfFout(await admin
      .from('clients')
      .select('company_name, contact_name, email')
      .eq('id', contract.client_id)
      .maybeSingle())
    companyName = clientRow?.company_name ?? null
    contactName = clientRow?.contact_name ?? null
    contactEmail = clientRow?.email ?? null
  }

  // Resolve signer name/email: contract overrides → client contact → client email
  const { naam: signerName, email: signerEmail } = gekendeTekenaar(contract, { company_name: companyName, contact_name: contactName, email: contactEmail })

  const alreadySigned = alreadySignedStatus

  // Document server-side streamen via een app-route (geen verlopende signed-URL).
  const pdfUrl = contract.pdf_path ? `/sign/${params.token}/document` : null

  return (
    <Schil>
      {/* Header */}
      {ngm ? <NgmKop label="Contractondertekening" sticky /> : <NgsKop label="Contractondertekening" sticky />}

      <div className="flex-1 max-w-3xl mx-auto w-full px-4 py-6 space-y-5">
        {/* Title */}
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">{contract.title}</h1>
          {companyName && (
            <p className="text-sm text-gray-500 mt-0.5">{companyName}</p>
          )}
        </div>

        {alreadySigned ? (
          <div className="bg-green-50 border border-green-200 rounded-xl p-6 text-center">
            <div className="h-12 w-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-3">
              <CheckCircle2 className="h-6 w-6 text-green-600" />
            </div>
            <h2 className="font-semibold text-green-800 mb-1">Contract reeds ondertekend</h2>
            <p className="text-sm text-green-700">Dit contract is al ondertekend. Bekijk het hieronder of ga terug naar uw portaal.</p>
          </div>
        ) : (
          <div className="bg-gray-100 border border-gray-900 rounded-xl p-4 text-sm text-gray-700">
            <strong className="font-semibold">Lees het contract</strong> aandachtig door en zet daarna uw handtekening onderaan.
          </div>
        )}

        {/* PDF viewer */}
        {pdfUrl ? (
          <div className="card-base p-0 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 flex items-center gap-2">
              <FileText className="h-4 w-4 text-gray-400" />
              <span className="text-sm font-medium">Contractdocument</span>
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto text-xs text-gray-400 hover:text-black flex items-center gap-1"
              >
                Openen ↗
              </a>
            </div>
            {/* Taller on desktop, shorter on mobile to leave room for signing */}
            <iframe
              src={pdfUrl}
              className="w-full"
              style={{ height: 'min(60vh, 500px)' }}
              title="Contract PDF"
            />
          </div>
        ) : (
          <div className="card-base text-center py-8 text-gray-400">
            <FileText className="h-8 w-8 mx-auto mb-2 opacity-30" />
            <p className="text-sm">PDF-document niet beschikbaar</p>
            {!alreadySigned && <p className="text-sm mt-1">Neem contact op met NextGenMedia.</p>}
          </div>
        )}

        {/* Signature form — only for unsigned contracts, never without the document */}
        {!alreadySigned && pdfUrl && (
          <SignatureForm
            voorwaarden={eigenVoorwaarden}
            betaling={betaling}
            contractId={contract.id}
            token={params.token}
            signerName={signerName}
            signerEmail={signerEmail}
            documentVersie={documentVersie(contract.pdf_path)}
            fields={klantVelden(saneerVelden(contract.detected_fields))}
          />
        )}
      </div>
      {ngm ? <NgmVoet /> : <NgsVoet />}
    </Schil>
  )
}
