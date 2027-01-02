import { NextRequest, NextResponse } from 'next/server'
import { AGENDA_COOKIE, exchangeCode } from '@/lib/sales/google-calendar'
import { getOrCreateSalesOrg } from '@/lib/sales/service'
import { SIGNATURES } from '@/lib/sales/signatures'
import { listPipelines } from '@/lib/sales/pipelines'
import { listClickupMembers } from '@/lib/clickup'
import { baseUrl } from '@/lib/email'
import { requireAdmin, createAdminSupabaseClient } from '@/lib/supabase/server'
import { waitUntil } from '@vercel/functions'
import { SHEET_STATE, SHEET_COOKIE, sheetCodeOmruilen } from '@/lib/leads/google-sheets-server'
import { laadBron, leesBron } from '@/lib/leads/meta-leads-server'
import { GMAIL_COOKIE, GMAIL_STATE, gmailCodeOmruilen } from '@/lib/aankoopfacturen/gmail'
import { bewaarGmail } from '@/lib/aankoopfacturen/server'

export const dynamic = 'force-dynamic'

/**
 * Terugkeer van een Google-blad met leads (state "sheet:<blad>:<code>", 8 dec 2026).
 * Zelfde terugkeerroute als de agenda's, want die staat ingesteld bij Google.
 * De code in het cookie bewijst dat de koppeling in de app begon.
 */
async function bladTerug(req: NextRequest, state: string): Promise<NextResponse> {
  const terug = (msg: string) => {
    const r = NextResponse.redirect(`${baseUrl()}/admin/opdrachten?leads=${msg}`)
    r.cookies.delete(SHEET_COOKIE)
    return r
  }
  try {
    if (!(await requireAdmin())) return NextResponse.redirect(`${baseUrl()}/login`)
    const [, bronId = '', nonce = ''] = state.split(':')
    const cookie = req.cookies.get(SHEET_COOKIE)?.value ?? ''
    if (!bronId || !nonce || cookie !== `${bronId}:${nonce}`) return terug('mislukt')
    if (req.nextUrl.searchParams.get('error')) return terug('geweigerd')
    const code = req.nextUrl.searchParams.get('code') ?? ''
    if (!code) return terug('mislukt')
    const admin = createAdminSupabaseClient()
    const bron = await laadBron(admin, bronId)
    if (!bron) return terug('mislukt')
    const tokens = await sheetCodeOmruilen(code)
    const { error } = await admin.from('lead_bronnen').update({
      ...tokens, refresh_token: tokens.refresh_token ?? bron.refresh_token,
      gekoppeld_op: new Date().toISOString(), laatste_fout: null, updated_at: new Date().toISOString(),
    }).eq('id', bronId)
    if (error) return terug('mislukt')
    // Meteen een eerste keer lezen, na het antwoord: de gebruiker wacht er niet op.
    waitUntil((async () => {
      const vers = await laadBron(admin, bronId)
      if (vers?.refresh_token) await leesBron(admin, vers)
    })().catch(() => null))
    return terug('gekoppeld')
  } catch {
    return terug('mislukt')
  }
}

/**
 * Terugkeer van de Gmail-koppeling voor aankoopfacturen (state "gmail:<code>",
 * 10 dec 2026). Enkel zaakvoerders; de code in het cookie bewijst dat de
 * koppeling in de app begon. De tokens worden versleuteld bewaard.
 */
async function gmailTerug(req: NextRequest, state: string): Promise<NextResponse> {
  const terug = (msg: string) => {
    const r = NextResponse.redirect(`${baseUrl()}/admin/aankoopfacturen?gmail=${msg}`)
    r.cookies.delete(GMAIL_COOKIE)
    return r
  }
  try {
    const ik = await requireAdmin()
    if (!ik) return NextResponse.redirect(`${baseUrl()}/login`)
    const [, nonce = ''] = state.split(':')
    if (!nonce || req.cookies.get(GMAIL_COOKIE)?.value !== nonce) return terug('mislukt')
    if (req.nextUrl.searchParams.get('error')) return terug('geweigerd')
    const code = req.nextUrl.searchParams.get('code') ?? ''
    if (!code) return terug('mislukt')
    const tokens = await gmailCodeOmruilen(code)
    if (!tokens.account_email) return terug('mislukt')
    await bewaarGmail(createAdminSupabaseClient(), { ...tokens, account_email: tokens.account_email }, ik.email ?? null)
    return terug('gekoppeld')
  } catch {
    return terug('mislukt')
  }
}

// Terugkeer vanaf Google. We sturen altijd terug naar de kalender met een
// duidelijke melding — nooit een kale JSON-fout in het gezicht van de gebruiker.
export async function GET(req: NextRequest) {
  const back = (msg: string, client?: string) => {
    const r = NextResponse.redirect(`${baseUrl()}/admin/sales/appointments?${new URLSearchParams({ ...(client ? { client } : {}), cal: msg })}`)
    r.cookies.delete(AGENDA_COOKIE)
    return r
  }

  const ruweState = req.nextUrl.searchParams.get('state') ?? ''
  if (ruweState.startsWith(`${SHEET_STATE}:`)) return bladTerug(req, ruweState)
  if (ruweState.startsWith(`${GMAIL_STATE}:`)) return gmailTerug(req, ruweState)

  try {
    if (!(await requireAdmin())) return NextResponse.redirect(`${baseUrl()}/login`)
    const sp = req.nextUrl.searchParams
    const state = sp.get('state') ?? ''
    const [salesClientId = '', nonce = '', rawName = '', rawSig = '', rawMerk = '', rawClickup = ''] = state.split(':')
    // De code in het cookie bewijst dat de koppeling in deze browser begon: anders kon een
    // toegestuurde link een vreemde Google-agenda aan onze verkoop hangen.
    if (!nonce || req.cookies.get(AGENDA_COOKIE)?.value !== nonce) return back('mislukt')
    if (salesClientId !== (await getOrCreateSalesOrg()).id) return back('mislukt')
    const name = decodeURIComponent(rawName || '')

    // Handtekening: enkel een sleutel uit onze eigen lijst telt. Zo kan er via
    // de state nooit een vreemde afbeelding in onze mails belanden.
    const sig = SIGNATURES.find((s) => s.key === decodeURIComponent(rawSig || ''))
    const signature = sig
      ? { signature_image_url: sig.url, signature_phone: sig.phone, signature_email: sig.email }
      : undefined
    if (sp.get('error')) return back('geweigerd', salesClientId)
    const code = sp.get('code') ?? ''
    if (!code) return back('mislukt', salesClientId)

    // Merk: enkel een pipeline die echt van ons is — de state komt van buiten
    // terug, dus we nemen niets zomaar over.
    const pipelines = await listPipelines()
    const merkId = pipelines.find((p) => p.id === decodeURIComponent(rawMerk || ''))?.id ?? null

    // ClickUp-persoon: zelfde wantrouwen. Eerst de vorm (een positief geheel
    // getal), daarna tegen de echte ledenlijst. Alleen als ClickUp geen leden
    // KAN geven (geen sleutel of storing) laten we de vormcheck volstaan —
    // anders zou een ClickUp-storing het koppelen blokkeren.
    let clickupId: number | null = null
    const ruwId = Number(decodeURIComponent(rawClickup || ''))
    if (Number.isInteger(ruwId) && ruwId > 0) {
      const leden = await listClickupMembers()
      clickupId = leden.length === 0 || leden.some((m) => m.id === ruwId) ? ruwId : null
    }

    await exchangeCode(salesClientId, code, name, signature, {
      pipelineId: merkId, clickupAssigneeId: clickupId,
    })
    return back('gekoppeld', salesClientId)
  } catch {
    return back('mislukt')
  }
}
