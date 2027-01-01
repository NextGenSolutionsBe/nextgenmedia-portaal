import { dagBrussel } from '@/lib/personeel/tijd'

export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { createAdminSupabaseClient, getSessionUser, trySignedUrl } from '@/lib/supabase/server'
import { klantenVoor, magRijZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { formatDate } from '@/lib/utils'
import Link from 'next/link'
import { ChevronLeft, CheckCircle2, ExternalLink, Settings2, PenLine } from 'lucide-react'
import { ContractActions } from './contract-actions'
import { GetekendeDocumenten } from './getekende-documenten'
import { laatsteArchief } from '@/lib/contract-archief'
import { laatsteMeldingStatus, meldingOpnieuwNodig } from '@/lib/contract-archief-model'
import { ContractMailButton } from '@/components/admin/contract-mail-button'
import { ContractLinkManager } from './contract-link-manager'
import { ContractPdfPreview } from './contract-pdf-preview'
import { PdfVervangen } from './pdf-vervangen'
import { NgsSoortKaart } from './ngs-soort-kaart'
import { isNgsSoort } from '@/lib/uitvoering/model'
import { ContractTimeline } from './contract-timeline'
import { VerzondenMails } from '@/components/contracten/verzonden-mails'
import { ContractFacturatie } from './contract-facturatie'
import { FacturenUitContract } from './facturen-uit-contract'
import { ContractNavigatie } from './contract-navigatie'
import { statusInfo, canonicalStatus, isNietDoorgegaan } from '@/lib/contract-status'
import { ContracttypeBewerker } from './contracttype-bewerker'
import { LooptijdDatums } from './looptijd-datums'
import { LooptijdDetail } from '../looptijd'
import { typeVanContract, isNietToegewezen } from '@/lib/contracten/types'
import { baseUrl } from '@/lib/email'
import { leesActorNamen } from '@/lib/actor-namen'
import { ContractGegevens } from './contract-gegevens'
import { OpGetekendZetten, GetekendBuitenApp, type ContractBijlage } from './manueel-getekend'
import { isManueelGetekend } from '@/lib/contracten/manueel-getekend'
import { contractVerantwoordelijke } from '@/lib/contracten/verantwoordelijke'
import { ContractVerantwoordelijkeKaart } from './verantwoordelijke'
import { RecordBedrijfKaart } from '@/components/admin/record-bedrijf-kaart'
import { isTegentekenaar } from '@/lib/contracten/verantwoordelijke'
import { isEnkelOns } from '@/lib/contracten/tegenhandtekening'
import { VeldenZoeken } from '@/components/admin/velden-zoeken'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

async function getContract(id: string) {
  const admin = createAdminSupabaseClient()

  // All independent reads in one round-trip. Client lookup chains off the
  // contract result below; everything else parallelizes.
  const [rij, signatures, events, bijlagenLezing] = await Promise.all([
    admin.from('contracts').select('*').eq('id', id).maybeSingle(),
    admin.from('contract_signatures').select('*').eq('contract_id', id).order('signed_at', { ascending: false }),
    admin.from('contract_events').select('*').eq('contract_id', id).order('created_at', { ascending: false }),
    // Bijlagen (bv. mailverkeer bij "op getekend zetten"); tabel ontbreekt vóór migratie → leeg.
    admin.from('contract_bijlagen').select('id, naam, grootte, created_by, created_at').eq('contract_id', id).order('created_at'),
  ])

  const contract = rijOfFout(rij)
  if (!contract) return null
  // Zonder deze twee lijkt het contract niet in de app getekend en nog nooit gelezen: dan zegt de pagina dat wij niet
  // moeten tegentekenen, en zoekt ze de velden vanzelf opnieuw.
  stopBijLeesfout(signatures, events)

  // Parallelize the remaining I/O: client lookup + both signed URLs.
  // For signed PDFs we speculatively request both the stored path AND the
  // conventional `signed/{id}.pdf` fallback — whichever resolves wins.
  const isSigned = canonicalStatus(contract.status) === 'getekend'
  const [clientRowResult, pdfUrl, signedPdfStored, signedPdfFallback, archief] = await Promise.all([
    contract.client_id
      ? admin.from('clients').select('id, company_name, btw_nummer').eq('id', contract.client_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    trySignedUrl(admin, 'contracts', contract.pdf_path),
    // Enkel wij tekenen en we deden het al: onze getekende versie bestaat ook vóór de andere partij tekent.
    isSigned || (contract.enkel_ons === true && !!contract.tegengetekend_op) ? trySignedUrl(admin, 'contracts', contract.signed_pdf_path) : Promise.resolve(null),
    isSigned ? trySignedUrl(admin, 'contracts', `signed/${contract.id}.pdf`) : Promise.resolve(null),
    // Nieuwste archiefversie (certificaatnummer, datum) — enkel relevant als getekend.
    isSigned ? laatsteArchief(admin, contract.id) : Promise.resolve(null),
  ])
  const [klantenLijst, kaart] = await Promise.all([
    admin.from('clients').select('id, company_name, contact_name, email, archived_at').order('company_name').limit(2000),
    // De verantwoordelijke van het contract = die van zijn projectkaart.
    admin.from('opdrachten').select('verantwoordelijke').eq('contract_id', id).maybeSingle(),
  ])
  // Anders vraagt de pagina om een klant of een verantwoordelijke te kiezen terwijl die er al is.
  stopBijLeesfout(clientRowResult, klantenLijst, kaart)
  const aangemaaktDoor = contract.created_by ? (await leesActorNamen(admin, [contract.created_by]))[contract.created_by]?.naam ?? null : null

  return {
    contract,
    aangemaaktDoor,
    klantenLijst: (klantenLijst.data ?? []) as { id: string; company_name: string; contact_name: string | null; email: string | null; archived_at: string | null }[],
    clientName: clientRowResult.data?.company_name ?? null,
    clientId: clientRowResult.data?.id ?? null,
    clientBtw: (clientRowResult.data as { btw_nummer?: string | null } | null)?.btw_nummer ?? null,
    signatures: signatures.data ?? [],
    events: events.data ?? [],
    // Niet te lezen = null: de pagina blijft open en de kaart zegt het, in plaats van "Nog geen bijlage".
    bijlagen: bijlagenLezing.error ? null : (bijlagenLezing.data ?? []) as ContractBijlage[],
    // Nooit de tijdelijke Supabase-link zelf doorgeven: die verloopt na een uur
    // en dan toont het voorbeeld "InvalidJWT / exp claim". Onze eigen route
    // streamt het bestand met de sessie van de gebruiker en verloopt niet.
    // De tijdelijke links dienen enkel om te weten óf het bestand bestaat.
    pdfUrl: pdfUrl ? `/api/admin/contracts/${contract.id}/download?type=original&weergave=inline&voorbeeld=1` : null,
    signedPdfUrl: (signedPdfStored ?? signedPdfFallback) ? `/api/admin/contracts/${contract.id}/download?type=signed&weergave=inline&voorbeeld=1` : null,
    archief,
    verantwoordelijke: contractVerantwoordelijke((kaart.data as { verantwoordelijke?: string | null } | null)?.verantwoordelijke),
  }
}

/** De gebeurtenissen sinds de laatste keer dat de pdf vervangen werd (de lijst staat nieuwste eerst). */
function sindsLaatstePdf<E extends { event_type?: string }>(events: E[]): E[] {
  const i = events.findIndex((e) => e.event_type === 'pdf_vervangen')
  return i === -1 ? events : events.slice(0, i)
}

export default async function ContractDetailPage({ params }: { params: { id: string } }) {
  const user = await getSessionUser()
  if (!(await magRijZien(user?.id, 'contracts', params.id))) notFound()
  const vast = await vastVoor(user?.id)
  const [data, mijnKlanten] = await Promise.all([getContract(params.id), vast && user ? klantenVoor(user.id, vast) : null])
  if (!data) notFound()
  // Wie aan één bedrijf vastzit, kiest enkel uit de klanten van dat bedrijf (en de klant van dit contract).
  const klantenLijst = mijnKlanten ? data.klantenLijst.filter((k) => mijnKlanten.has(k.id) || k.id === data.clientId) : data.klantenLijst

  const { contract: c, clientName, clientId, clientBtw, signatures, events, pdfUrl, signedPdfUrl, archief, verantwoordelijke } = data
  const style = statusInfo(c.status)
  const statusKey = canonicalStatus(c.status)
  const isSigned = statusKey === 'getekend'
  const manueel = isManueelGetekend(c)
  // Contract van de klant of een andere partij: enkel wij tekenen in de app, geen tekenlink (3 dec 2026).
  const enkelOns = isEnkelOns(c)
  // Geannuleerd, niet geaccepteerd of vervangen: niet meer versturen of laten tekenen.
  const nietDoorgegaan = isNietDoorgegaan(c.status)
  const stopEvent = nietDoorgegaan
    ? (events as { event_type: string; created_at: string; meta?: Record<string, unknown> | null }[]).find((e) => e.event_type === 'cancelled' || e.event_type === 'niet_geaccepteerd') ?? null
    : null
  const stopReden = stopEvent && typeof stopEvent.meta?.reden === 'string' ? stopEvent.meta.reden : null
  const linkVerlopen = !!c.expires_at && String(c.expires_at).slice(0, 10) < dagBrussel(new Date())
  const kanHerinneren = !!c.sent_at && ['verzonden', 'geopend', 'ingevuld'].includes(statusKey) && !linkVerlopen
  const signLink = `${baseUrl()}/sign/${c.access_token}`
  const meldingEvents = (events as { event_type: string; created_at: string; meta?: Record<string, unknown> | null }[])
  const laatsteMelding = laatsteMeldingStatus(meldingEvents)
  const meldingOpnieuw = isSigned && meldingOpnieuwNodig(meldingEvents, !!archief)

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
        <Link href="/admin/contracts" className="btn-secondary px-2 shrink-0" title="Terug naar het overzicht">
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <ContractNavigatie contractId={c.id} />
        </div>
        <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <h1 className="text-xl sm:text-2xl font-semibold truncate">{c.title}</h1>
            <LooptijdDetail contractId={c.id} waarde={{ looptijd_status: c.looptijd_status ?? 'lopend', stop_datum: c.stop_datum ?? null, stop_reden: c.stop_reden ?? null }} />
            <span className={`status-badge ${style.cls}`} title="Ondertekeningsstatus">{style.label}</span>
            <span className={`status-badge ${isNietToegewezen(c.contract_type) ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-600'}`}>
              {typeVanContract(c.contract_type)}
            </span>
          </div>
          {clientId && clientName && (
            <Link href={`/admin/clients/${clientId}`} className="text-sm text-gray-500 hover:text-black">
              {clientName}
            </Link>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <ContractGegevens contractId={c.id} isSigned={!!isSigned} klanten={klantenLijst}
            begin={{ title: c.title, client_id: c.client_id ?? null, service_slug: c.service_slug ?? null, signer_name: c.signer_name ?? null, signer_email: c.signer_email ?? null, duration_type: c.duration_type ?? null }} />
          {!isSigned && !nietDoorgegaan && !enkelOns && (
            <ContractMailButton bedrijf={(c as { bedrijf?: string | null }).bedrijf ?? null}
              contractId={c.id}
              contractTitle={c.title}
              signLink={signLink}
              defaultEmail={c.signer_email ?? null}
              signerName={c.signer_name ?? null}
              clientName={clientName}
              expiresAt={c.expires_at ?? null}
              label="Verstuur contractmail"
            />
          )}
          {/* Herinnering: enkel voor een verstuurd contract met een tekenlink die nog werkt. */}
          {kanHerinneren && (
            <ContractMailButton bedrijf={(c as { bedrijf?: string | null }).bedrijf ?? null}
              contractId={c.id}
              contractTitle={c.title}
              signLink={signLink}
              defaultEmail={c.signer_email ?? null}
              signerName={c.signer_name ?? null}
              clientName={clientName}
              expiresAt={c.expires_at ?? null}
              herinnering
              label="Herinnering sturen"
            />
          )}
          {!isSigned && !nietDoorgegaan && statusKey !== 'template' && (
            <OpGetekendZetten contractId={c.id} />
          )}
          {/* Een nieuwe versie van de pdf in hetzelfde contract, zolang de klant niet tekende. */}
          {!isSigned && !nietDoorgegaan && statusKey !== 'template' && signatures.length === 0 && !!c.pdf_path && !c.tegengetekend_op && (
            <PdfVervangen contractId={c.id} verstuurd={!!c.sent_at} />
          )}
          {!isSigned && (
            <Link
              href={`/admin/contracts/${c.id}/setup`}
              className="btn-secondary flex items-center gap-2 text-sm"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden sm:inline">AI-velden & zone</span>
              <span className="sm:hidden">Velden</span>
            </Link>
          )}
        </div>
        </div>
      </div>

      {/* Opgeladen zonder velden: meteen zoeken (geen omweg via AI-velden & zone). */}
      {/* Ook na "PDF vervangen" met Opnieuw zoeken: enkel een analyse van na de laatste vervanging telt (events: nieuwste eerst). */}
      <VeldenZoeken contractId={c.id} nodig={!isSigned && !nietDoorgegaan && statusKey !== 'template' && !!c.pdf_path
        && !(Array.isArray(c.detected_fields) && c.detected_fields.length)
        && !sindsLaatstePdf(events ?? []).some((e: { event_type?: string }) => e.event_type === 'ai_analyzed')} />

      {statusKey !== 'template' && (
        <RecordBedrijfKaart tabel="contracts" id={c.id} begin={(c as { bedrijf?: string | null }).bedrijf ?? null} />
      )}

      {/* Solutions (30 nov 2026): audit, implementatie of anders, voor de kaart op Projecten. */}
      {statusKey !== 'template' && ((c as { bedrijf?: string | null }).bedrijf === 'nextgensolutions' || !!(c as { ngs_deal_id?: string | null }).ngs_deal_id) && (
        <NgsSoortKaart contractId={c.id} begin={isNgsSoort((c as { ngs_soort?: unknown }).ngs_soort) ? (c as { ngs_soort: 'audit' | 'implementatie' | 'anders' }).ngs_soort : null} />
      )}

      {statusKey !== 'template' && !/^test$/i.test(String(clientName ?? '').trim()) && (
        <ContractVerantwoordelijkeKaart contractId={c.id} begin={verantwoordelijke} />
      )}

      {nietDoorgegaan && statusKey !== 'vervangen' && (
        <div className={`rounded-xl border px-4 py-3 text-sm ${statusKey === 'niet_geaccepteerd' ? 'border-red-200 bg-red-50 text-red-900' : 'border-gray-200 bg-gray-50 text-gray-700'}`}>
          <div className="font-semibold">{statusKey === 'niet_geaccepteerd' ? 'Niet geaccepteerd door de klant' : 'Contract geannuleerd'}{stopEvent ? <span className="font-normal"> · {formatDate(stopEvent.created_at)}</span> : null}</div>
          {stopReden && <div className="mt-0.5">{stopReden}</div>}
          <div className="text-xs mt-1 opacity-80">De gekoppelde facturen worden niet verstuurd. Tekent de klant toch? Zet het contract terug open bij Acties.</div>
        </div>
      )}

      {/* Enkel wij tekenen (contract van de klant of een andere partij) en de andere partij tekende nog niet in de app. */}
      {enkelOns && !isSigned && !nietDoorgegaan && (c.tegengetekend_op ? (
        <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800 flex items-start gap-2 flex-wrap">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-green-600" />
          <span className="flex-1 min-w-[200px]"><b className="font-semibold">Door ons ondertekend</b> door {c.tegengetekend_door} op {formatDate(c.tegengetekend_op)}. De andere partij tekent buiten de app: download de pdf met onze handtekening en zet het contract op getekend zodra je hun handtekening hebt.</span>
          <a href={`/api/admin/contracts/${c.id}/download?type=signed`} className="btn-secondary text-sm shrink-0">Pdf met onze handtekening</a>
        </div>
      ) : (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-center gap-3 flex-wrap">
          <PenLine className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-[200px]"><b className="font-semibold">Wacht op onze handtekening{isTegentekenaar(verantwoordelijke) ? ` (${verantwoordelijke})` : ''}.</b> Contract van de klant of een andere partij: enkel wij tekenen in de app, er vertrekt geen tekenlink.</span>
          <Link href={`/admin/contracts/${c.id}/tegentekenen`} className="btn-primary text-sm shrink-0"><PenLine className="h-4 w-4" />Nu ondertekenen</Link>
        </div>
      ))}

      {/* Na de klant tekenen wij ook: wacht het nog op ons, of staan beide handtekeningen erop? Enkel als de klant in de app tekende. */}
      {isSigned && (c.tegengetekend_op ? (
        <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span><b className="font-semibold">Door beide partijen ondertekend.</b> {c.signer_name ?? 'De klant'}{c.signed_at ? ` op ${formatDate(c.signed_at)}` : ''}, {c.tegengetekend_door} namens {c.tegengetekend_bedrijf ?? 'NextGenMedia'} op {formatDate(c.tegengetekend_op)}. De klant ziet deze versie in de klantapp.</span>
        </div>
      ) : signatures.length === 0 && !enkelOns ? (
        // Handmatig op getekend gezet of als getekende pdf opgeladen: geen opdracht, tegentekenen kan wel.
        <div className="text-xs text-gray-500 flex items-center gap-2 flex-wrap">
          <PenLine className="h-3.5 w-3.5 shrink-0" />
          <span>Getekend buiten de app, dus geen tegentekening nodig.</span>
          <Link href={`/admin/contracts/${c.id}/tegentekenen`} className="underline underline-offset-2 hover:text-gray-900">Toch ondertekenen namens NextGenMedia</Link>
        </div>
      ) : (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-center gap-3 flex-wrap">
          <PenLine className="h-4 w-4 shrink-0" />
          <span className="flex-1 min-w-[200px]"><b className="font-semibold">Wacht nog op onze handtekening{isTegentekenaar(verantwoordelijke) ? ` (${verantwoordelijke})` : ''}.</b> {enkelOns ? `De andere partij tekende${c.signed_at ? ` op ${formatDate(c.signed_at)}` : ''}. Enkel wij tekenen in de app.` : `De klant tekende${c.signed_at ? ` op ${formatDate(c.signed_at)}` : ''}. Zet ook de handtekening van NextGenMedia, dan krijgt de klant het contract met beide handtekeningen.`}</span>
          <Link href={`/admin/contracts/${c.id}/tegentekenen`} className="btn-primary text-sm shrink-0"><PenLine className="h-4 w-4" />Nu ondertekenen</Link>
        </div>
      ))}

      {/* Facturen uit het getekende contract: automatisch gepland, of wat er nog ontbreekt. */}
      {isSigned && <FacturenUitContract contractId={c.id} />}

      {/* Financieel overzicht bovenaan: contractwaarde, facturen, kosten en winst in één oogopslag. */}
      <ContractFacturatie
        contractId={c.id} clientId={clientId} serviceSlug={c.service_slug ?? null} contractTitle={c.title} isSigned={!!isSigned} nietDoorgegaan={nietDoorgegaan}
        expectedCount={c.expected_invoice_count ?? null} invoiceFrequency={c.invoice_frequency ?? null} expectedAmountExcl={c.expected_invoice_amount_excl ?? null}
      />

      <div className="grid lg:grid-cols-3 gap-6">
        {/* PDF Preview — schakel tussen origineel en getekend/ingevuld */}
        <div className="lg:col-span-2 space-y-6">
          <ContractPdfPreview originalUrl={pdfUrl} signedUrl={signedPdfUrl} />
          {/* Getekende documenten: contract + certificaat uit het archief, met downloads/afdrukken en de Legal-melding. */}
          {/* Buiten de app getekend (bv. per mail): notitie + bijlagen i.p.v. archief/certificaat. */}
          {(manueel || !!data.bijlagen?.length) && (
            <GetekendBuitenApp
              contractId={c.id}
              getekend={manueel}
              signedAt={c.signed_at ?? null}
              door={c.ondertekening_door ?? null}
              notitie={c.ondertekening_notitie ?? null}
              via={c.ondertekening_via ?? null}
              bestelbon={c.bestelbon_nummer ?? null}
              bijlagen={data.bijlagen}
              heeftOrigineel={!!pdfUrl}
            />
          )}
          {isSigned && !manueel && (
            <GetekendeDocumenten
              contractId={c.id}
              accessToken={c.access_token}
              heeftGetekendePdf={!!signedPdfUrl}
              heeftOrigineel={!!pdfUrl}
              certificaatNr={archief?.certificaat_nr ?? null}
              gearchiveerdOp={archief?.gearchiveerd_op ?? null}
              archiefVersie={archief?.versie ?? null}
              signedAt={c.signed_at ?? null}
              meldingOpnieuw={meldingOpnieuw}
              laatsteMelding={laatsteMelding}
            />
          )}
          {/* Verzonden mails: elke verzendpoging met de werkelijk verstuurde inhoud. */}
          <VerzondenMails contractId={c.id} compact />
        </div>

        {/* Sidebar */}
        <div className="space-y-4">
          {/* Info */}
          <div className="card-base space-y-3">
            <h2 className="font-semibold text-sm">Details</h2>
            <div className="space-y-2 text-sm">
              <ContracttypeBewerker contractId={c.id} initieel={c.contract_type ?? null} />
              <div className="flex justify-between">
                <span className="text-gray-500">Aangemaakt:</span>
                <span className="text-right">{formatDate(c.created_at)}{data.aangemaaktDoor ? <span className="block text-xs text-gray-500">door {data.aangemaaktDoor}</span> : null}</span>
              </div>
              <LooptijdDatums contractId={c.id} start={c.start_date ?? null} eind={c.end_date ?? null} />
              {c.sent_at && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Verstuurd:</span>
                  <span>{formatDate(c.sent_at)}</span>
                </div>
              )}
              {c.sent_at && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Door klant geopend:</span>
                  <span>{c.klant_geopend_op ? formatDate(c.klant_geopend_op) : <span className="text-gray-400">nog niet</span>}</span>
                </div>
              )}
              {c.signed_at && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Getekend:</span>
                  <span>{formatDate(c.signed_at)}</span>
                </div>
              )}
              {c.signer_name && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Ondertekenaar:</span>
                  <span>{c.signer_name}</span>
                </div>
              )}
              {c.service_slug && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Dienst:</span>
                  <span className="capitalize">{c.service_slug.replace(/-/g, ' ')}</span>
                </div>
              )}
              {clientBtw && (
                <div className="flex justify-between">
                  <span className="text-gray-500">BTW:</span>
                  <span className="font-mono">{clientBtw}</span>
                </div>
              )}
              {c.signer_email && (
                <div className="flex justify-between">
                  <span className="text-gray-500">E-mail:</span>
                  <span className="truncate text-right max-w-[140px]">{c.signer_email}</span>
                </div>
              )}
            </div>
          </div>


          {/* Sign link — only for unsigned contracts (niet als enkel wij tekenen) */}
          {!isSigned && !nietDoorgegaan && !enkelOns && (
            <>
              <div className="card-base space-y-3">
                <h2 className="font-semibold text-sm">Ondertekeningslink</h2>
                {c.expires_at && (
                  <p className="text-xs text-gray-500">
                    Verloopt op {formatDate(c.expires_at)}{statusKey === 'verlopen' ? ' — verlopen' : ''}
                  </p>
                )}
                <div className="flex gap-2">
                  <code className="flex-1 text-xs bg-gray-50 border border-gray-200 rounded px-2 py-1.5 truncate">
                    /sign/{c.access_token?.slice(0, 16)}...
                  </code>
                  <a href={`/sign/${c.access_token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs px-2">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
              <ContractLinkManager contractId={c.id} initialExpiresAt={c.expires_at ?? null} />
            </>
          )}

          {/* Handtekeningzone: via de knop 'AI-velden & zone' bovenaan (zelfde pagina). */}

          {/* Actions */}
          <ContractActions contract={{ id: c.id, status: c.status, access_token: c.access_token, title: c.title, clientName, enkelOns }} />

          {/* Signatures */}
          {signatures.length > 0 && (
            <div className="card-base space-y-3">
              <h2 className="font-semibold text-sm flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-green-500" />
                Handtekeningen
              </h2>
              {signatures.map((sig: {
                id: string
                signer_name: string
                signer_email: string
                signed_at: string
                ip_address?: string | null
              }) => (
                <div key={sig.id} className="text-sm space-y-1">
                  <div className="font-medium">{sig.signer_name}</div>
                  <div className="text-gray-500">{sig.signer_email}</div>
                  <div className="text-xs text-gray-400">{formatDate(sig.signed_at)}</div>
                  {sig.ip_address && (
                    <div className="text-xs text-gray-400 font-mono">IP: {sig.ip_address}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Tijdlijn */}
          <div className="card-base space-y-3">
            <h2 className="font-semibold text-sm">Tijdlijn</h2>
            <ContractTimeline events={events} />
          </div>
        </div>
      </div>
    </div>
  )
}
