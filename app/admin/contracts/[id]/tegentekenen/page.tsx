import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, CheckCircle2 } from 'lucide-react'
import { createAdminSupabaseClient, getSessionUser, requireAdmin, trySignedUrl } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { leesProfiel } from '@/lib/account-server'
import { KLANT_TEKENDE_IN_APP, isEnkelOns, namensVoor, onsZoneVan, redenNietTegentekenen, volgendeInLijst, wachtOpOnsEnkel } from '@/lib/contracten/tegenhandtekening'
import { formatDate } from '@/lib/utils'
import { canonicalStatus } from '@/lib/contract-status'
import { hoortBij } from '@/lib/te-tekenen'
import { TegentekenScherm } from './tegenteken-scherm'
import { isTegentekenaar } from '@/lib/contracten/verantwoordelijke'
import { documentVersie } from '@/lib/contracten/tekenlink'
import { onsVelden, saneerVelden } from '@/lib/contracten/ons-velden'
import { BEDRIJF } from '@/lib/offerte-afzender'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/** Het contract ook namens NextGenMedia ondertekenen, na de klant. Enkel zaakvoerders (admins). */
export default async function TegentekenenPagina({ params, searchParams }: { params: { id: string }; searchParams?: { van?: string } }) {
  const admin = createAdminSupabaseClient()
  // Vanuit de taak "contracten tegentekenen" van Marco, Bram of Chiara: enkel hun contracten (+ gezamenlijk en zonder verantwoordelijke).
  const van = isTegentekenaar(searchParams?.van) ? searchParams.van : null
  const qs = van ? `?van=${van}` : ''
  const [contract, openRijen, enkelRijen] = await Promise.all([
    admin.from('contracts').select('*').eq('id', params.id).maybeSingle(),
    // Alles wat nog op onze handtekening wacht (de klant tekende in de app), recentste eerst: zelfde lijst als het Command Center.
    admin.from('contracts').select(`id, ${KLANT_TEKENDE_IN_APP}`).in('status', ['signed', 'getekend']).is('tegengetekend_op', null)
      .order('signed_at', { ascending: false, nullsFirst: false }).order('id').limit(500),
    // Plus de contracten waar enkel wij tekenen (contract van de klant of een andere partij).
    admin.from('contracts').select('id, status, pdf_path, signed_pdf_path, tegengetekend_op, enkel_ons')
      .eq('enkel_ons', true).is('tegengetekend_op', null).order('created_at', { ascending: false }).limit(200),
  ])
  const c = rijOfFout(contract)
  if (!c || !(await magRijZien((await getSessionUser())?.id, 'contracts', params.id))) notFound()
  stopBijLeesfout(openRijen, enkelRijen)
  const viaLink = ((openRijen.data ?? []) as { id: string }[]).map((r) => r.id)
  const enkel = ((enkelRijen.data ?? []) as { id: string; status: string | null; pdf_path: string | null; signed_pdf_path: string | null; tegengetekend_op: string | null; enkel_ons: boolean | null }[])
    .filter((r) => wachtOpOnsEnkel(r) && !viaLink.includes(r.id)).map((r) => r.id)
  let open = [...viaLink, ...enkel]
  if (van && open.length) {
    const kaarten = await lijstOfFout<{ contract_id: string; verantwoordelijke: string | null }>(admin.from('opdrachten').select('contract_id, verantwoordelijke').in('contract_id', open))
    const verantw = new Map(kaarten.map((k) => [k.contract_id, k.verantwoordelijke]))
    open = open.filter((id) => id === params.id || hoortBij(van, verantw.get(id) ?? null))
  }
  const volgende = volgendeInLijst(open, c.id)
  const naarVolgende = volgende ? (
    <Link href={`/admin/contracts/${volgende}/tegentekenen${qs}`} className="btn-primary text-sm">Volgende contract ({open.filter((x) => x !== c.id).length} nog te tekenen)</Link>
  ) : null
  const ik = await requireAdmin()
  const terug = (
    <Link href={`/admin/contracts/${c.id}`} className="btn-secondary px-2 shrink-0" title="Terug naar het contract"><ChevronLeft className="h-4 w-4" /></Link>
  )
  const kop = (sub: string) => (
    <div className="flex items-center gap-3">
      {terug}
      <div className="min-w-0">
        <h1 className="text-xl font-semibold truncate">Ondertekenen namens ons</h1>
        <p className="text-sm text-gray-500 mt-0.5 truncate">{c.title}{sub ? ` · ${sub}` : ''}</p>
      </div>
    </div>
  )

  if (c.tegengetekend_op) {
    return (
      <div className="space-y-6 animate-fade-in">
        {kop('')}
        <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900 flex items-start gap-2">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <span>Al ondertekend door {c.tegengetekend_door} op {formatDate(c.tegengetekend_op)}. {isEnkelOns(c) && canonicalStatus(c.status) !== 'getekend' ? 'De andere partij tekent buiten de app: zet het contract op getekend zodra je hun handtekening hebt.' : 'Het contract staat met beide handtekeningen in de klantapp.'}</span>
        </div>
        {naarVolgende ?? <p className="text-sm text-gray-600">Er wachten geen andere contracten meer op onze handtekening.</p>}
      </div>
    )
  }
  if (!ik) {
    return <div className="space-y-6 animate-fade-in">{kop('')}<p className="text-sm text-gray-600">Enkel een zaakvoerder kan namens NextGenMedia tekenen.</p></div>
  }
  const reden = redenNietTegentekenen(c)
  if (reden) return <div className="space-y-6 animate-fade-in">{kop('')}<p className="text-sm text-gray-600">{reden}</p>{naarVolgende}</div>

  const pdfPad = (c.signed_pdf_path as string | null) ?? (c.pdf_path as string)
  const [pdfUrl, profiel, kaart, klant] = await Promise.all([
    trySignedUrl(admin, 'contracts', pdfPad, 3600),
    leesProfiel(ik).catch(() => null),
    admin.from('opdrachten').select('merk').eq('contract_id', c.id).maybeSingle(),
    c.client_id ? admin.from('clients').select('company_name').eq('id', c.client_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  // Anders staat er de verkeerde naam onder: het bedrijf waarvoor we tekenen komt uit de kaart als het contract er geen heeft.
  stopBijLeesfout(kaart, klant)
  const naam = (profiel ? `${profiel.voornaam} ${profiel.achternaam}`.trim() : '') || (ik.email ?? '').split('@')[0]
  const klantNaam = (klant.data as { company_name?: string | null } | null)?.company_name ?? null

  return (
    <div className="space-y-6 animate-fade-in">
      {kop(klantNaam ?? '')}
      <TegentekenScherm
        contractId={c.id}
        pdfUrl={pdfUrl}
        documentVersie={documentVersie(pdfPad)}
        beginZone={onsZoneVan(c)}
        naam={naam}
        email={ik.email ?? null}
        vennootschap={BEDRIJF.vennootschap}
        beginVelden={onsVelden(saneerVelden(c.detected_fields))}
        volgendeId={volgende}
        qs={qs}
        aantalOpen={open.length}
        positie={Math.max(1, open.indexOf(c.id) + 1)}
        bedrijf={namensVoor((c as { bedrijf?: string | null }).bedrijf ?? (kaart.data as { merk?: string | null } | null)?.merk)}
        klant={{ naam: c.signer_name ?? klantNaam, op: c.signed_at ?? null, manueel: c.ondertekening_wijze === 'manueel', enkelOns: isEnkelOns(c) }}
      />
    </div>
  )
}
