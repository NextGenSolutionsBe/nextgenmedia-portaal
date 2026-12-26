export const dynamic = 'force-dynamic'

import { getSessionUser, createAdminSupabaseClient, trySignedUrl } from '@/lib/supabase/server'
import { ShoppingCart, Clock, Archive } from 'lucide-react'
import { aankoopRegels, type AankoopRegels } from '@/lib/aankopen/goedkeuring-server'
import { laadAankoopActor, rechtenVoor } from '@/lib/aankopen/rechten'
import { leesBedrijfFilter } from '@/lib/bedrijven/weergave'
import { pastBijFilter } from '@/lib/bedrijven/model'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { lijstOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { PurchaseForm } from './purchase-form'
import { FoundersSetup } from './founders-setup'
import { PurchaseCard, type Purchase, type Approval, type Certificaat, type Wijziging, type Rechten } from './purchase-card'

export default async function PurchasesPage() {
  const user = await getSessionUser()
  const currentEmail = user?.email ?? ''

  const admin = createAdminSupabaseClient()
  const [aankopen, akkoorden, bewijzen, wijzigingen, actor] = await Promise.all([
    admin.from('purchases').select('*').order('created_at', { ascending: false }),
    admin.from('purchase_approvals').select('*'),
    admin.from('purchase_certificates').select('purchase_id, version, certificate_no, file_name, status, generated_at').order('version', { ascending: false }),
    admin.from('purchase_edits').select('id, purchase_id, version, actie, actor_email, oud, nieuw, opmerking, created_at').order('created_at', { ascending: false }).limit(500),
    laadAankoopActor(),
  ])
  stopBijLeesfout(aankopen, akkoorden, bewijzen, wijzigingen)
  const aRows = akkoorden.data
  const alle = (aankopen.data ?? []) as Purchase[]
  // Klantnaam bij aankopen die aan een klant hangen (fase 7).
  const klantIds = [...new Set(alle.map((p) => p.client_id).filter((x): x is string => !!x))]
  if (klantIds.length) {
    const kl = await lijstOfFout<{ id: string; company_name: string }>(admin.from('clients').select('id, company_name').in('id', klantIds))
    const naam = new Map(kl.map((k) => [k.id, k.company_name]))
    for (const p of alle) if (p.client_id) p.klant_naam = naam.get(p.client_id) ?? null
  }
  // De weergave Alles / Media / Solutions (versie 3): enkel wat bij het gekozen bedrijf hoort.
  // Wie aan één bedrijf vastzit: enkel wat zeker van dat bedrijf is, en wat hij zelf aanvroeg.
  const [weergave, vast] = await Promise.all([leesBedrijfFilter(user?.id), vastVoor(user?.id)])
  const vanMij = (p: Purchase) => p.requester_user_id === user?.id || (!!currentEmail && (p.requester_email ?? '').toLowerCase() === currentEmail.toLowerCase())
  const opBedrijf = alle.filter((p) => { const b = (p as Purchase & { bedrijf?: string | null }).bedrijf ?? null; return vast ? b === vast || vanMij(p) : pastBijFilter(weergave, b) })
  // Verwijderde aanvragen horen niet in het actieve overzicht en tellen nergens mee.
  const purchases = opBedrijf.filter((p) => !p.deleted_at)
  const verwijderd = opBedrijf.filter((p) => !!p.deleted_at)
  const approvalsByPurchase: Record<string, Approval[]> = {}
  for (const a of (aRows ?? []) as (Approval & { purchase_id: string })[]) (approvalsByPurchase[a.purchase_id] ??= []).push(a)
  const certByPurchase: Record<string, Certificaat[]> = {}
  for (const c of (bewijzen.data ?? []) as (Certificaat & { purchase_id: string })[]) (certByPurchase[c.purchase_id] ??= []).push(c)
  const editsByPurchase: Record<string, Wijziging[]> = {}
  for (const e of (wijzigingen.data ?? []) as (Wijziging & { purchase_id: string })[]) (editsByPurchase[e.purchase_id] ??= []).push(e)
  const rechtenVan = (p: Purchase): Rechten | undefined => (actor ? rechtenVoor(actor, p as never) : undefined)
  const magArchief = !!actor && (actor.isAdmin || actor.isFounder)

  // Signed URLs voor bijlagen
  const urls: Record<string, string | null> = {}
  await Promise.all(alle.filter(p => p.attachment_path).map(async p => { urls[p.id] = await trySignedUrl(admin, 'contracts', p.attachment_path) }))

  // Wie goedkeurt (versie 3, fase 4): per aanvrager uit Werking en zijn dossier. Eén keer per aanvrager.
  const aanvragers = [...new Map(alle.map((p) => [`${p.requester_user_id ?? ''}|${(p.requester_email ?? '').toLowerCase()}`, { userId: p.requester_user_id ?? null, email: p.requester_email ?? null }])).entries()]
  const [ikRegels, ...perAanvrager] = await Promise.all([
    aankoopRegels(admin, { userId: user?.id ?? null, email: currentEmail }),
    ...aanvragers.map(([, a]) => aankoopRegels(admin, a)),
  ])
  const regelsMap = new Map<string, AankoopRegels>(aanvragers.map(([k], i) => [k, perAanvrager[i]]))
  const regelsVan = (p: Purchase) => regelsMap.get(`${p.requester_user_id ?? ''}|${(p.requester_email ?? '').toLowerCase()}`) ?? ikRegels
  const me = currentEmail.toLowerCase()
  const needsMe = purchases.filter(p => p.status === 'pending'
    && regelsVan(p).goedkeurders.includes(me)
    && !(approvalsByPurchase[p.id] ?? []).some(a => a.approver_email.toLowerCase() === me))

  const render = (list: Purchase[], archief = false) => list.map(p => (
    <PurchaseCard key={p.id} purchase={p} approvals={approvalsByPurchase[p.id] ?? []} currentEmail={currentEmail} attachmentUrl={urls[p.id] ?? null}
      rechten={rechtenVan(p)} certificaten={certByPurchase[p.id] ?? []} wijzigingen={editsByPurchase[p.id] ?? []} archief={archief}
      goedkeurders={regelsVan(p).goedkeurders} regels={{ drempel: regelsVan(p).drempel, altijd: !regelsVan(p).isZaakvoerder }} />
  ))
  const euroNl = (n: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n)

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold">Aankopen</h1>
          <p className="text-sm text-gray-500 mt-0.5">{ikRegels.isZaakvoerder ? `Boven ${euroNl(ikRegels.drempel)} (incl. btw) keuren de andere zaakvoerders goed. Een aankoop van een medewerker keurt altijd zijn vennoot goed.` : 'Elke aankoop vraag je eerst: de vennoot die je verlof goedkeurt, keurt ze goed.'}</p>
        </div>
        <PurchaseForm regels={{ drempel: ikRegels.drempel, altijd: !ikRegels.isZaakvoerder }} />
      </div>

      <FoundersSetup />

      {needsMe.length > 0 && (
        <div>
          <h2 className="font-semibold mb-3 flex items-center gap-2"><Clock className="h-4 w-4 text-amber-500" />Vereist jouw goedkeuring <span className="status-badge bg-amber-100 text-amber-700 text-xs">{needsMe.length}</span></h2>
          <div className="space-y-3">{render(needsMe)}</div>
        </div>
      )}

      <div>
        <h2 className="font-semibold mb-3 flex items-center gap-2"><ShoppingCart className="h-4 w-4 text-gray-400" />Alle aanvragen</h2>
        {purchases.length === 0 ? (
          <div className="card-base text-center py-10 text-gray-400"><ShoppingCart className="h-8 w-8 mx-auto mb-3 opacity-30" /><p className="text-sm">Nog geen aankoopaanvragen</p></div>
        ) : (
          <div className="space-y-3">{render(purchases)}</div>
        )}
      </div>

      {/* Archief: verwijderde aanvragen blijven raadpleegbaar (en herstelbaar) voor admins en zaakvoerders. */}
      {magArchief && verwijderd.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer font-semibold flex items-center gap-2 text-gray-600 list-none">
            <Archive className="h-4 w-4 text-gray-400" />Verwijderde aanvragen <span className="status-badge bg-gray-100 text-gray-600 text-xs">{verwijderd.length}</span>
            <span className="text-xs font-normal text-gray-400 group-open:hidden">· tonen</span>
          </summary>
          <p className="text-xs text-gray-500 mt-1 mb-3">Uit het actieve overzicht en de tellers; geschiedenis, goedkeuringen en bewijsdocumenten blijven bewaard. Definitief verwijderen bestaat niet.</p>
          <div className="space-y-3">{render(verwijderd, true)}</div>
        </details>
      )}
    </div>
  )
}
