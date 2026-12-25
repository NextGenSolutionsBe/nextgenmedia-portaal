import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { googleConfigured } from '@/lib/sales/google-calendar'
import { bronnenOverzicht, laadBron, leesBron } from '@/lib/leads/meta-leads-server'
import { sheetIdUit, gidUit } from '@/lib/leads/meta-sheet'
import { zoneNaarIso } from '@/lib/meetings/model'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Leads uit Google-bladen (Meta-leadformulieren) naar de Pipeline. Enkel
 * zaakvoerders. GET = de bladen met hun stand (nooit een token). POST:
 *   { actie: 'nieuw', link, naam?, bedrijf?, vanaf? }
 *   { actie: 'wijzig', id, naam?, bedrijf?, vanaf?, actief? }
 *   { actie: 'lees', id }   → nu lezen
 */
export async function GET() {
  try {
    if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    return NextResponse.json({ bronnen: await bronnenOverzicht(admin), googleKlaar: googleConfigured() })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'leadbronnen') }, { status: 400 })
  }
}

const bedrijfVan = (v: unknown) => (v === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia')
/** Vanaf middernacht Belgische tijd, ook in de zomer. */
const datumVan = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? zoneNaarIso(v, '00:00') : null)

export async function POST(req: NextRequest) {
  try {
    const user = await requireAdmin()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const admin = createAdminSupabaseClient()

    if (b.actie === 'nieuw') {
      const sheetId = sheetIdUit(String(b.link ?? ''))
      if (!sheetId) return NextResponse.json({ error: 'Plak de link van het Google-blad.' }, { status: 400 })
      const vanaf = datumVan(b.vanaf) ?? new Date(Date.now() - 7 * 86_400_000).toISOString()
      const { data, error } = await admin.from('lead_bronnen').insert({
        naam: String(b.naam ?? '').trim().slice(0, 120) || 'Meta-leads',
        sheet_id: sheetId, tab_gid: gidUit(String(b.link ?? '')), bedrijf: bedrijfVan(b.bedrijf), vanaf, aangemaakt_door: user.id,
      }).select('id').single()
      if (error) {
        if (/duplicate|unique/i.test(error.message)) return NextResponse.json({ error: 'Dit blad staat er al.' }, { status: 409 })
        throw new Error(error.message)
      }
      return NextResponse.json({ ok: true, id: (data as { id: string }).id })
    }

    const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : ''
    if (!id) return NextResponse.json({ error: 'Onbekend blad.' }, { status: 400 })

    if (b.actie === 'wijzig') {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
      if (typeof b.naam === 'string' && b.naam.trim()) patch.naam = b.naam.trim().slice(0, 120)
      if (b.bedrijf !== undefined) patch.bedrijf = bedrijfVan(b.bedrijf)
      if (b.vanaf !== undefined) patch.vanaf = datumVan(b.vanaf)
      if (typeof b.actief === 'boolean') patch.actief = b.actief
      const { error } = await admin.from('lead_bronnen').update(patch).eq('id', id)
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true })
    }

    if (b.actie === 'lees') {
      const bron = await laadBron(admin, id)
      if (!bron) return NextResponse.json({ error: 'Onbekend blad.' }, { status: 404 })
      if (!bron.refresh_token) return NextResponse.json({ error: 'Koppel het blad eerst met Google.' }, { status: 409 })
      const uitkomst = await leesBron(admin, bron, { deadline: Date.now() + 45_000 })
      return NextResponse.json({ ok: !uitkomst.fout, uitkomst })
    }

    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'leadbronnen') }, { status: 400 })
  }
}
