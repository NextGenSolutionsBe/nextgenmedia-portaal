import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { controleerZone, zoneKolommen } from '@/lib/contracten/tegenhandtekening'
import { klantZone } from '@/lib/contracten/klant-zone'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { canonicalStatus } from '@/lib/contract-status'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const body = await req.json()
    // Ook de zone voor onze eigen handtekening (NextGenMedia tekent na de klant).
    let ons = body.ons ? zoneKolommen(controleerZone(body.ons)) : {}

    const admin = createAdminSupabaseClient()
    const contract = rijOfFout(await admin.from('contracts').select('status').eq('id', id).maybeSingle())
    if (canonicalStatus(contract?.status) === 'getekend') return NextResponse.json({ error: 'Dit contract is al getekend. De velden en handtekeningzones kunnen niet meer veranderen.' }, { status: 409 })
    // Enkel de zone die meekomt; de andere blijft zoals ze staat.
    const basis = 'sig_page' in body ? klantZone(body) : {}
    // Onze plaats die niemand versleepte (de standaardplaats) vult enkel een lege plaats, nooit een die er intussen staat.
    if (body.ons?.standaard === true) {
      const { error } = await admin.from('contracts').update(ons).eq('id', id).is('ons_sig_page', null)
      if (error && !/ons_sig/.test(error.message)) throw new Error(error.message)
      ons = {}
    }
    if (!Object.keys({ ...basis, ...ons }).length) return NextResponse.json({ ok: true })
    let { error } = await admin.from('contracts').update({ ...basis, ...ons }).eq('id', id)
    // Vóór de migratie: zonder de kolommen voor onze handtekening.
    if (error && /ons_sig/.test(error.message)) ({ error } = await admin.from('contracts').update(basis).eq('id', id))

    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
