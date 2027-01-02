import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { nietTeLezen, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/** Aantal rijen dat naar dit contract verwijst; 0 als de tabel of kolom (nog) niet bestaat. Niet te tellen is een fout: wie verwijdert, moet weten wat eraan hangt. */
async function tel(admin: ReturnType<typeof createAdminSupabaseClient>, tabel: string, contractId: string): Promise<number> {
  const { count, error } = await admin.from(tabel).select('id', { count: 'exact', head: true }).eq('contract_id', contractId)
  stopBijLeesfout({ error })
  return count ?? 0
}

/**
 * GET — wat er gebeurt als dit contract verwijderd wordt: titel, klant en het
 * aantal gekoppelde facturen (die blijven bestaan als losse facturen).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireStaff()
    if (!user) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: c, error: cFout } = await admin.from('contracts').select('id, title, status, client_id').eq('id', id).maybeSingle()
    nietTeLezen(cFout)
    if (!c) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    const [klant, facturen, recurring, opdrachten, vesting, archief] = await Promise.all([
      c.client_id ? admin.from('clients').select('company_name').eq('id', c.client_id).maybeSingle().then((r) => r.data?.company_name ?? null) : Promise.resolve(null),
      tel(admin, 'invoices', id),
      tel(admin, 'recurring_invoices', id),
      tel(admin, 'opdrachten', id),
      tel(admin, 'vesting_contracten', id),
      tel(admin, 'contract_archief', id),
    ])
    return NextResponse.json({ titel: c.title, klant, status: c.status, facturen, recurring, opdrachten, vesting, archief })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
