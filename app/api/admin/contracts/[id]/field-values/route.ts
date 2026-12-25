import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { canonicalStatus } from '@/lib/contract-status'
import type { ContractField } from '@/lib/contract-field'
import { saneerVelden, zelfdeVelden } from '@/lib/contracten/ons-velden'
import { logContractEvent } from '@/lib/contract-audit'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

// PATCH /api/admin/contracts/[id]/field-values — admin bewaart de (gecontroleerde)
// velddefinities (detected_fields). AI is hulpmiddel; de mens beslist.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const b = await req.json()
    if (!Array.isArray(b.detected_fields)) return NextResponse.json({ error: 'detected_fields vereist' }, { status: 400 })

    // Saneren: enkel geldige velden bewaren; wie invult (klant of ons) blijft mee.
    const fields: ContractField[] = saneerVelden(b.detected_fields)

    const admin = createAdminSupabaseClient()
    const contract = rijOfFout(await admin.from('contracts').select('status, detected_fields').eq('id', id).maybeSingle())
    if (canonicalStatus(contract?.status) === 'getekend') return NextResponse.json({ error: 'Dit contract is al getekend. De velden en handtekeningzones kunnen niet meer veranderen.' }, { status: 409 })
    // Veranderde iemand de velden sinds dit scherm ze toonde (of zocht de AI ze net), dan blijven die staan.
    if (b.gezien !== undefined && !zelfdeVelden(contract?.detected_fields, b.gezien)) return NextResponse.json({ error: 'Dit werd intussen aangepast. Herlaad de pagina.' }, { status: 409 })
    const { error } = await admin.from('contracts').update({ detected_fields: fields }).eq('id', id)
    if (error) throw new Error(error.message)
    await logContractEvent(admin, id, 'fields_edited', { actor: user.email ?? user.id, meta: { fields: fields.length } })
    return NextResponse.json({ ok: true, fields })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
