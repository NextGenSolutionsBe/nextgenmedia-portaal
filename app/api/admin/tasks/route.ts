import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { magKlantZien, vastVoor } from '@/lib/bedrijven/afscherming-server'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'crypto'
import { nietTeLezen } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

const BUCKET = 'contracts'
const PRIORITIES = ['laag', 'normaal', 'hoog']
const STATUSES = ['open', 'in_progress', 'done', 'cancelled']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Wie aan één bedrijf vastzit: enkel taken van zijn klanten. Leest de klant van de taak zelf, nooit uit het verzoek. */
async function magTaak(admin: ReturnType<typeof createAdminSupabaseClient>, userId: string, id: string): Promise<boolean> {
  if (!(await vastVoor(userId))) return true
  const { data, error } = await admin.from('client_tasks').select('client_id').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return !!data && magKlantZien(userId, data.client_id)
}

// GET ?client_id= — taken van een klant (admin), incl. bijlage-URL
export async function GET(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const clientId = req.nextUrl.searchParams.get('client_id')
    if (!clientId || !UUID.test(clientId)) return NextResponse.json({ error: 'client_id vereist' }, { status: 400 })
    if (!(await magKlantZien(actor.id, clientId))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()
    const { data, error } = await admin.from('client_tasks').select('*').eq('client_id', clientId).order('created_at', { ascending: false })
    if (error) throw new Error(error.message)
    const tasks = await Promise.all((data ?? []).map(async (t: { attachment_path: string | null } & Record<string, unknown>) => {
      let attachmentUrl: string | null = null
      if (t.attachment_path) {
        const { data: s } = await admin.storage.from(BUCKET).createSignedUrl(t.attachment_path, 60 * 60)
        attachmentUrl = s?.signedUrl ?? null
      }
      return { ...t, attachmentUrl }
    }))
    return NextResponse.json({ tasks })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST (multipart) — taak aanmaken
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const fd = await req.formData()
    const client_id = String(fd.get('client_id') ?? '')
    const title = (fd.get('title') as string)?.trim()
    if (!client_id || !title) return NextResponse.json({ error: 'client_id en titel zijn verplicht' }, { status: 400 })
    // client_id komt in het opslagpad van de bijlage: enkel een echte klant, vóór er iets opgeladen wordt.
    if (!UUID.test(client_id)) return NextResponse.json({ error: 'Ongeldige klant' }, { status: 400 })
    if (!(await magKlantZien(actor.id, client_id))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })

    const priority = PRIORITIES.includes(fd.get('priority') as string) ? (fd.get('priority') as string) : 'normaal'
    const status = STATUSES.includes(fd.get('status') as string) ? (fd.get('status') as string) : 'open'
    const deadline = (fd.get('deadline') as string) || null
    const description = (fd.get('description') as string)?.trim() || null

    const admin = createAdminSupabaseClient()
    const { data: klant, error: klantFout } = await admin.from('clients').select('id').eq('id', client_id).maybeSingle()
    nietTeLezen(klantFout)
    if (!klant) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    let attachmentPath: string | null = null
    let attachmentName: string | null = null
    const file = fd.get('attachment') as File | null
    if (file && file.size > 0) {
      const ext = (file.name.split('.').pop() ?? 'pdf').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'pdf'
      const path = `client-tasks/${client_id}/${randomUUID()}.${ext}`
      const { error: upErr } = await admin.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type || 'application/octet-stream', upsert: false })
      if (upErr) return NextResponse.json({ error: 'De bijlage kon niet opgeladen worden. Er is niets bewaard: probeer opnieuw.' }, { status: 400 })
      attachmentPath = path; attachmentName = file.name.slice(0, 200)
    }

    const { data, error } = await admin.from('client_tasks').insert({
      client_id, title: title.slice(0, 200), description, deadline, priority, status,
      attachment_path: attachmentPath, attachment_name: attachmentName, created_by: actor.id,
    }).select('id').single()
    if (error) {
      if (attachmentPath) { try { await admin.storage.from(BUCKET).remove([attachmentPath]) } catch { /* wees-bestand */ } }
      throw new Error(error.message)
    }
    try { revalidatePath(`/admin/clients/${client_id}`); revalidatePath('/admin') } catch { }
    return NextResponse.json({ id: data.id })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH { id, ... } — taak aanpassen. JSON, of multipart wanneer de bijlage
// vervangen wordt (veld `attachment`). `remove_attachment` = bijlage wissen.
export async function PATCH(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    let b: Record<string, any>
    let file: File | null = null
    if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const fd = await req.formData()
      b = {}
      for (const k of ['id', 'title', 'description', 'deadline', 'priority', 'status', 'client_id', 'remove_attachment']) {
        const v = fd.get(k)
        if (typeof v === 'string') b[k] = v
      }
      const f = fd.get('attachment')
      if (f && typeof f !== 'string' && f.size > 0) file = f
    } else {
      b = await req.json()
    }
    if (!b.id || !UUID.test(String(b.id))) return NextResponse.json({ error: 'id vereist' }, { status: 400 })
    const patch: Record<string, unknown> = {}
    if (b.title !== undefined) {
      const t = String(b.title).trim()
      if (!t) return NextResponse.json({ error: 'Titel is verplicht' }, { status: 400 })
      patch.title = t.slice(0, 200)
    }
    if (b.description !== undefined) patch.description = b.description || null
    if (b.deadline !== undefined) patch.deadline = b.deadline || null
    if (b.priority !== undefined && PRIORITIES.includes(b.priority)) patch.priority = b.priority
    if (b.status !== undefined && STATUSES.includes(b.status)) {
      patch.status = b.status
      if (b.status === 'done') patch.completed_at = new Date().toISOString()
    }
    const removeAttachment = b.remove_attachment === true || b.remove_attachment === 'true' || b.remove_attachment === '1'
    if (Object.keys(patch).length === 0 && !file && !removeAttachment) return NextResponse.json({ error: 'Geen wijzigingen' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (!(await magTaak(admin, actor.id, String(b.id)))) return NextResponse.json({ error: 'Taak niet gevonden' }, { status: 404 })

    // Bijlage vervangen of wissen: oude file pas opruimen na een geslaagde update.
    let oudPad: string | null = null
    if (file || removeAttachment) {
      const { data: cur, error: curErr } = await admin.from('client_tasks').select('client_id, attachment_path').eq('id', b.id).maybeSingle()
      if (curErr) throw new Error(curErr.message)
      if (!cur) return NextResponse.json({ error: 'Taak niet gevonden' }, { status: 404 })
      oudPad = cur.attachment_path ?? null
      if (file) {
        const ext = (file.name.split('.').pop() ?? 'pdf').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'pdf'
        const path = `client-tasks/${cur.client_id}/${randomUUID()}.${ext}`
        const { error: upErr } = await admin.storage.from(BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type || 'application/octet-stream', upsert: false })
        if (upErr) throw new Error(`Bijlage uploaden mislukt: ${upErr.message}`)
        patch.attachment_path = path
        patch.attachment_name = file.name.slice(0, 200)
      } else {
        patch.attachment_path = null
        patch.attachment_name = null
      }
    }

    const { error } = await admin.from('client_tasks').update(patch).eq('id', b.id)
    if (error) {
      if (file && typeof patch.attachment_path === 'string') { try { await admin.storage.from(BUCKET).remove([patch.attachment_path]) } catch { } }
      throw new Error(error.message)
    }
    if (oudPad && oudPad !== patch.attachment_path) { try { await admin.storage.from(BUCKET).remove([oudPad]) } catch { } }
    try { revalidatePath('/admin'); if (b.client_id) revalidatePath(`/admin/clients/${b.client_id}`) } catch { }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE ?id=
export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id')
    if (!id || !UUID.test(id)) return NextResponse.json({ error: 'id vereist' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    if (!(await magTaak(admin, actor.id, id))) return NextResponse.json({ error: 'Taak niet gevonden' }, { status: 404 })
    const { data: task, error: taakFout } = await admin.from('client_tasks').select('attachment_path').eq('id', id).maybeSingle()
    nietTeLezen(taakFout) // nog niets weggehaald
    const { error } = await admin.from('client_tasks').delete().eq('id', id)
    if (error) throw new Error(error.message)
    // De bijlage pas als de taak weg is: lukt het weghalen niet, dan staat ze er nog met haar bestand.
    if (task?.attachment_path) { try { await admin.storage.from(BUCKET).remove([task.attachment_path]) } catch { } }
    try { revalidatePath('/admin') } catch { }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
