import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient, isActiveStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { planRonde, conceptenVoor, koppelEnPlan } from '@/lib/content/metricool-plannen-server'
import { rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f-]{36}$/i

async function team() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
  return data?.role === 'admin' || (await isActiveStaff(user.id)) ? user : null
}

/** GET ?item= — stand in Metricool en de concepten rond die dag (om er zelf één te kiezen). */
export async function GET(req: NextRequest) {
  if (!(await team())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const item = req.nextUrl.searchParams.get('item') ?? ''
  if (!UUID.test(item)) return NextResponse.json({ error: 'Ongeldige post' }, { status: 400 })
  try {
    const admin = createAdminSupabaseClient()
    const [r, concepten] = await Promise.all([
      admin.from('social_content_items').select('metricool_status, metricool_fout, metricool_uuid, metricool_gepland_voor').eq('id', item).maybeSingle(),
      conceptenVoor(admin, item).catch(() => []),
    ])
    return NextResponse.json({ stand: rijOfFout(r) ?? null, concepten })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'metricool') }, { status: 500 }) }
}

/** POST { actie: 'plan', item } of { actie: 'koppel', item, uuid } — nu inplannen, of eerst zelf het concept kiezen. */
export async function POST(req: NextRequest) {
  if (!(await team())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const b = (await req.json().catch(() => ({}))) as { actie?: string; item?: string; uuid?: string }
  if (!UUID.test(b.item ?? '')) return NextResponse.json({ error: 'Ongeldige post' }, { status: 400 })
  try {
    const admin = createAdminSupabaseClient()
    const r = b.actie === 'koppel' && typeof b.uuid === 'string' && /^-?\d{1,25}$/.test(b.uuid)
      ? await koppelEnPlan(admin, b.item!, b.uuid)
      : await planRonde(admin, { itemIds: [b.item!] })
    const { data: stand } = await admin.from('social_content_items').select('status, metricool_status, metricool_fout, metricool_gepland_voor').eq('id', b.item).maybeSingle()
    return NextResponse.json({ ok: true, ...r, stand })
  } catch (e) { return NextResponse.json({ error: safeMessage(e, 'metricool') }, { status: 500 }) }
}
