import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { minutenUit } from '@/lib/website-onderhoud'
import { padOnder } from '@/lib/veilig-pad'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

const ALLOWED_STATUSES = ['new', 'in_progress', 'rejected', 'done', 'archived']
const STORAGE_BUCKET = 'contracts'

function invalidateWebdesignCaches() {
  try {
    revalidatePath('/admin/services/website')
    revalidatePath('/portal/website')
  } catch { }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const { id, status, admin_notes, besteed } = await req.json()
    if (!id) return NextResponse.json({ error: 'id vereist' }, { status: 400 })
    if (status && !ALLOWED_STATUSES.includes(status)) {
      return NextResponse.json({ error: `Ongeldige status: ${status}` }, { status: 400 })
    }

    const patch: Record<string, unknown> = {}
    if (status !== undefined) patch.status = status
    if (admin_notes !== undefined) patch.admin_notes = String(admin_notes ?? '').trim().slice(0, 4000) || null
    // Website-onderhoud met uren (werking versie 3, fase 6b): afronden = de bestede tijd invullen.
    // Die telt in de maand van het afronden; heropenen haalt de aanvraag uit die maand.
    if (status === 'done') {
      const min = minutenUit(besteed)
      if (min === null) return NextResponse.json({ error: 'Vul de bestede tijd in (bv. 45 of 1u30).' }, { status: 400 })
      patch.besteed_minuten = min
      patch.afgerond_op = new Date().toISOString()
    } else if (status === 'new' || status === 'in_progress') {
      patch.afgerond_op = null
    }
    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'Geen wijzigingen' }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()
    // Veerkrachtig: vóór de migratie (zonder besteed_minuten of afgerond_op) gewoon de status.
    for (let i = 0; i < 3; i++) {
      const { error } = await admin.from('webdesign_change_requests').update(patch).eq('id', id)
      if (!error) break
      const kol = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
      if (kol && kol in patch) { delete patch[kol]; continue }
      throw new Error(error.message)
    }

    invalidateWebdesignCaches()
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE — permanently remove a request and its uploaded images.
// Combines delete + image_paths retrieval into a single round-trip via `.delete().select()`.
export async function DELETE(req: NextRequest) {
  try {
    if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const id = req.nextUrl.searchParams.get('id')
    if (!id) return NextResponse.json({ error: 'id vereist' }, { status: 400 })

    const admin = createAdminSupabaseClient()

    // Single round-trip: delete row AND return its image_paths so we can clean storage.
    // select('*') so this still works when the image_paths column doesn't exist yet.
    const { data: deleted, error } = await admin
      .from('webdesign_change_requests')
      .delete()
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) throw new Error(error.message)

    // Enkel de afbeeldingen van deze aanvraag: in deze bucket staan ook alle contracten.
    const paths = (Array.isArray(deleted?.image_paths) ? deleted.image_paths : []).filter((p: unknown): p is string => padOnder(p, `webdesign/${deleted?.client_id}/`))
    if (paths.length > 0) {
      try { await admin.storage.from(STORAGE_BUCKET).remove(paths) } catch { }
    }

    invalidateWebdesignCaches()
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
