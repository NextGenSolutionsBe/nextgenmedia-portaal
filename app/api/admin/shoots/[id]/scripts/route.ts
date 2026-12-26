import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { ShootFout, vinkScript } from '@/lib/shoots/server'

export const dynamic = 'force-dynamic'

/** POST { script_id, opgenomen } — een script afvinken als opgenomen of terug open (recht shoots/aanpassen). Geeft alle opnames terug. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ik = await magIk('shoots', 'aanpassen')
  if (!ik) return NextResponse.json({ error: 'Je kan shoots niet aanpassen.' }, { status: 403 })
  const { id } = await params
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  try {
    const door = (ik.naam?.trim() || ik.email.split('@')[0] || '').split(/\s+/)[0]
    const opnames = await vinkScript(createAdminSupabaseClient(), id, b.script_id, b.opgenomen === true, door)
    return NextResponse.json({ ok: true, opnames })
  } catch (e) {
    return e instanceof ShootFout ? NextResponse.json({ error: e.message }, { status: e.status }) : NextResponse.json({ error: safeMessage(e, 'shoots.scripts') }, { status: 500 })
  }
}
