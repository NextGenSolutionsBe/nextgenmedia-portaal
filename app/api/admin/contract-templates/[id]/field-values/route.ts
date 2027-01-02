import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import type { ContractField } from '@/lib/contract-field'
import { saneerVelden, zelfdeVelden } from '@/lib/contracten/ons-velden'
import { rijOfFout } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

// PATCH — admin bewaart de (gecontroleerde) velddefinities van een template.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const b = await req.json()
    if (!Array.isArray(b.detected_fields)) return NextResponse.json({ error: 'detected_fields vereist' }, { status: 400 })

    // Saneren: enkel geldige velden bewaren; wie invult (klant of ons) blijft mee.
    const fields: ContractField[] = saneerVelden(b.detected_fields)

    const admin = createAdminSupabaseClient()
    // Veranderde iemand de velden sinds dit scherm ze toonde, dan blijven die staan.
    if (b.gezien !== undefined) {
      const nu = rijOfFout(await admin.from('contract_templates').select('detected_fields').eq('id', id).maybeSingle())
      if (!zelfdeVelden(nu?.detected_fields, b.gezien)) return NextResponse.json({ error: 'Dit werd intussen aangepast. Herlaad de pagina.' }, { status: 409 })
    }
    const { error } = await admin.from('contract_templates').update({ detected_fields: fields }).eq('id', id)
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true, fields })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
