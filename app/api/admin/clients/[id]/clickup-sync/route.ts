import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { andersBedrijfFout, magKlantZien } from '@/lib/bedrijven/afscherming-server'
import { MEDIA } from '@/lib/bedrijven/model'
import { logAudit, requestMeta } from '@/lib/audit'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'
import {
  clickupConfigured,
  findOrCreateClientList,
  fetchListTasks,
  findTaskByNameAndDate,
  createTask,
  updateTask,
  deleteTask,
  buildTaskTitle,
  channelOptionId,
  captionOptionId,
  statusFor,
  plannedDateMs,
  syncHash,
  isTaskGone,
  isNotFound,
  lijstToegang,
  contentToewijzing,
  type CuTask,
} from '@/lib/clickup'
import { nietTeLezen } from '@/lib/leesfout'

// Sync kan even duren (gethrottelde ClickUp-calls) — ruimere limiet.
export const maxDuration = 60

/** Vandaag in Brussel (JJJJ-MM-DD). */
const vandaagBE = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
/** Is de geplande datum van dit item al voorbij? Dan wordt het niet meer naar ClickUp gesynct. */
const isVerstreken = (plannedDate: string | null | undefined, vandaag: string) => !!plannedDate && String(plannedDate).slice(0, 10) < vandaag

type ContentItem = {
  id: string
  title: string
  content_type: string
  platform: string | null
  platforms: string[] | null
  caption: string | null
  status: string
  planned_date: string
  clickup_task_id: string | null
  clickup_sync_hash: string | null
}

// GET — status van de sync voor deze klant
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    const anders = await andersBedrijfFout(actor.id, MEDIA)
    if (anders) return anders
    if (!(await magKlantZien(actor.id, id))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()

    const { data: client } = await admin
      .from('clients')
      .select('id, clickup_sync_enabled, clickup_list_id')
      .eq('id', id)
      .maybeSingle()
    if (!client) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })

    let syncedCount = 0
    try {
      const { count } = await admin
        .from('social_content_items')
        .select('id', { count: 'exact', head: true })
        .eq('client_id', id)
        .not('clickup_task_id', 'is', null)
      syncedCount = count ?? 0
    } catch { /* kolom mogelijk nog niet gemigreerd */ }

    // Bestaat de gekoppelde lijst nog? 'weg' = bij de volgende sync wordt de
    // klantstructuur opnieuw opgezocht (bestaande folder/lijst hergebruikt).
    let lijst: 'ok' | 'weg' | 'fout' | null = null
    if (client.clickup_list_id && clickupConfigured()) lijst = await lijstToegang(client.clickup_list_id)

    return NextResponse.json({
      configured: clickupConfigured(),
      enabled: Boolean(client.clickup_sync_enabled),
      linked: Boolean(client.clickup_list_id),
      listId: client.clickup_list_id ?? null,
      lijst,
      syncedCount,
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH — sync aan/uit zetten voor deze klant
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const { id } = await params
    const anders = await andersBedrijfFout(actor.id, MEDIA)
    if (anders) return anders
    if (!(await magKlantZien(actor.id, id))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const { enabled } = await req.json()
    const admin = createAdminSupabaseClient()

    const { data: client, error: clientFout } = await admin.from('clients').select('id, company_name').eq('id', id).maybeSingle()
    nietTeLezen(clientFout)
    if (!client) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })

    const { error } = await admin
      .from('clients')
      .update({ clickup_sync_enabled: Boolean(enabled) })
      .eq('id', id)
    if (error) throw new Error(error.message)

    const meta = requestMeta(req)
    await logAudit({
      action: 'client.clickup_sync.toggle',
      entityType: 'client',
      entityId: id,
      summary: `ClickUp-sync ${enabled ? 'ingeschakeld' : 'uitgeschakeld'} voor ${client.company_name}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      metadata: { enabled: Boolean(enabled) }, ip: meta.ip, userAgent: meta.userAgent,
    })

    return NextResponse.json({ ok: true, enabled: Boolean(enabled) })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST — voer de sync uit (app → ClickUp) voor alle contentitems van deze klant
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!clickupConfigured()) {
      return NextResponse.json({ error: 'CLICKUP_API_KEY is niet ingesteld op de server' }, { status: 400 })
    }

    const { id } = await params
    const anders = await andersBedrijfFout(actor.id, MEDIA)
    if (anders) return anders
    if (!(await magKlantZien(actor.id, id))) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    const admin = createAdminSupabaseClient()

    const { data: client } = await admin
      .from('clients')
      .select('id, company_name, clickup_sync_enabled, clickup_folder_id, clickup_list_id')
      .eq('id', id)
      .maybeSingle()
    if (!client) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 })
    if (!client.clickup_sync_enabled) {
      return NextResponse.json({ error: 'ClickUp-sync staat uit voor deze klant' }, { status: 400 })
    }

    // Resolve (of maak) de klant-lijst in ClickUp; sla id's op zodat we niet
    // telkens opnieuw zoeken.
    let listId = client.clickup_list_id as string | null
    let lijstHersteld = false
    if (listId) {
      // Bestaat de opgeslagen lijst nog? Een lijst kan in ClickUp verwijderd of
      // naar een andere werkruimte verhuisd zijn; dan liepen álle items vast op
      // een onbereikbare lijst. Nu zoeken we de klantstructuur opnieuw op
      // (bestaande folder + CONTENTKALENDER-lijst worden hergebruikt).
      const toegang = await lijstToegang(listId)
      if (toegang === 'fout') {
        return NextResponse.json({ error: 'ClickUp is momenteel niet bereikbaar. Probeer het straks opnieuw; er is niets gewijzigd.' }, { status: 502 })
      }
      if (toegang === 'weg') { listId = null; lijstHersteld = true }
    }
    if (!listId) {
      const ref = await findOrCreateClientList(client.company_name)
      listId = ref.listId
      try {
        await admin.from('clients')
          .update({ clickup_folder_id: ref.folderId, clickup_list_id: ref.listId })
          .eq('id', id)
      } catch { /* niet fataal */ }
    }

    // Bestaande taken één keer ophalen → index voor adoptie (duplicate prevention)
    let existingTasks: CuTask[] = []
    try { existingTasks = await fetchListTasks(listId) } catch { existingTasks = [] }

    // Register van taken die de app zelf aanmaakte of adopteerde. Enkel díe
    // mogen bij de reconciliatie verwijderd worden; taken die het team
    // rechtstreeks in ClickUp zette (of via de kalender-skill) blijven staan.
    const register = new Set<string>()
    try {
      const { data: reg } = await admin.from('clickup_taak_register').select('task_id').eq('client_id', id)
      for (const r of (reg ?? []) as { task_id: string }[]) register.add(r.task_id)
    } catch { /* tabel ontbreekt → niets verwijderen (veilige kant) */ }
    const registreer = async (taskId: string, itemId: string) => {
      register.add(taskId)
      try { await admin.from('clickup_taak_register').upsert({ task_id: taskId, client_id: id, item_id: itemId, bron: 'content' }, { onConflict: 'task_id' }) } catch { /* best-effort */ }
    }

    const { data: itemsRaw } = await admin
      .from('social_content_items')
      .select('id, title, content_type, platform, platforms, caption, status, planned_date, clickup_task_id, clickup_sync_hash')
      .eq('client_id', id)
      .order('planned_date', { ascending: true })
    const items = (itemsRaw ?? []) as ContentItem[]

    const summary = { total: items.length, created: 0, updated: 0, skipped: 0, failed: 0, fieldLimited: 0, deleted: 0, verstreken: 0, lijstHersteld }
    const vandaag = vandaagBE()
    const errors: Array<{ id: string; title: string; error: string }> = []

    // Tijdsbudget per call zodat de serverless-functie nooit time-out: items die
    // API-werk vergen (create/update) kosten tijd; bereiken we het budget, dan
    // stoppen we en geeft de client aan dat er nog werk is ('done: false'). Reeds
    // verwerkte items zijn gecommit en worden bij de volgende call instant
    // overgeslagen → de sync is hervatbaar en volledig veilig.
    const startedAt = Date.now()
    const TIME_BUDGET_MS = 8000
    // Contentkalender-taken: altijd Chiara toegewezen, Marco en Bram eraf.
    const toewijzing = await contentToewijzing()
    let done = true

    // Eén ClickUp-taak mag nooit door twee items gedeeld worden. We houden bij
    // welke task-id's deze run al 'geclaimd' zijn; botst een opgeslagen of
    // geadopteerd id daarmee, dan maken we een NIEUWE taak. Dit heelt ook
    // bestaande dubbele koppelingen (terugkerende content met dezelfde titel).
    const claimed = new Set<string>()

    // Per item: veilig falen, de rest stopt niet.
    for (const item of items) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) { done = false; break }
      // Datum al voorbij: niets meer aanmaken of bijwerken in ClickUp. Een bestaande
      // taak blijft wel "geclaimd", zodat de opkuis hieronder ze nooit als wees verwijdert.
      if (isVerstreken(item.planned_date, vandaag)) {
        if (item.clickup_task_id) claimed.add(item.clickup_task_id)
        summary.verstreken++
        continue
      }
      try {
        const platforms = Array.isArray(item.platforms) && item.platforms.length > 0
          ? item.platforms
          : item.platform ? [item.platform] : []

        const name = buildTaskTitle({ content_type: item.content_type, title: item.title, platforms })
        const captionOpt = captionOptionId(item.caption)
        const channelOpt = channelOptionId(platforms)
        const dateMs = plannedDateMs(item.planned_date)
        const status = statusFor(item.status)
        const hash = syncHash({ name, captionOpt, channelOpt, dateMs, status, toegewezen: toewijzing.sleutel })
        const fields = { name, status, dateMs, captionOpt, channelOpt, toewijzen: toewijzing.toewijzen, weghalen: toewijzing.weghalen }

        // (Her)adopteren op naam + datum, nooit een al door een ander item
        // geclaimde taak.
        const tryAdopt = (): string | null => {
          const a = findTaskByNameAndDate(existingTasks, name, dateMs)
          return a && !claimed.has(a.id) ? a.id : null
        }

        let taskId: string | null = item.clickup_task_id
        // Reparatie: gedeeld task-id met een eerder verwerkt item → loskoppelen.
        if (taskId && claimed.has(taskId)) taskId = null
        if (!taskId) taskId = tryAdopt()

        // Niets gewijzigd én reeds bekend → skip (geen onnodige API-calls)
        if (taskId && item.clickup_task_id === taskId && item.clickup_sync_hash === hash) {
          claimed.add(taskId)
          if (!register.has(taskId)) await registreer(taskId, item.id)
          summary.skipped++
          continue
        }

        let created = false
        if (taskId) {
          try {
            const res = await updateTask(taskId, fields)
            if (res.fieldsBlocked > 0) summary.fieldLimited++
          } catch (e) {
            if (!isTaskGone(e)) throw e
            // Taak is in ClickUp verwijderd → opnieuw adopteren of aanmaken.
            const re = tryAdopt()
            if (re) {
              taskId = re
              const res = await updateTask(taskId, fields)
              if (res.fieldsBlocked > 0) summary.fieldLimited++
            } else {
              taskId = null
            }
          }
        }

        if (!taskId) {
          try {
            const res = await createTask(listId, fields)
            taskId = res.id
            if (res.fieldsBlocked > 0) summary.fieldLimited++
          } catch (e) {
            if (!isNotFound(e)) throw e
            // Lijst lijkt verwijderd → structuur opnieuw opbouwen en hermaken.
            const ref = await findOrCreateClientList(client.company_name)
            listId = ref.listId
            try { await admin.from('clients').update({ clickup_folder_id: ref.folderId, clickup_list_id: ref.listId }).eq('id', id) } catch { }
            const res = await createTask(listId, fields)
            taskId = res.id
            if (res.fieldsBlocked > 0) summary.fieldLimited++
          }
          created = true
        }

        if (created) summary.created++
        else summary.updated++
        claimed.add(taskId)
        await registreer(taskId, item.id)

        // Per item committen → sync is hervatbaar als hij halverwege stopt
        await admin
          .from('social_content_items')
          .update({
            clickup_task_id: taskId,
            clickup_sync_hash: hash,
            clickup_synced_at: new Date().toISOString(),
          })
          .eq('id', item.id)
      } catch (e) {
        summary.failed++
        errors.push({ id: item.id, title: item.title, error: e instanceof Error ? e.message : 'Fout' })
      }
    }

    // ── Reconciliatie: spiegel de verwijderingen ─────────────────────────────
    // Enkel wanneer ALLE items in deze run verwerkt zijn (done): dan bevat
    // `claimed` élk task-id dat nog een app-item heeft. Taken in de lijst die
    // daar niet in zitten, horen bij content die in de app verwijderd is →
    // verwijderen. Taken met dezelfde naam+datum zijn eerder al geadopteerd,
    // dus enkel echte wezen sneuvelen. Loopt cleanup uit het tijdsbudget, dan
    // done=false → de client roept opnieuw en we maken het af (convergeert).
    // Enkel taken die de app zelf kent (register) én waar geen item meer bij hoort.
    // Onbekende taken — handmatig aangemaakt in ClickUp — worden nooit geraakt.
    if (done && items.length > 0) {
      // Een taak met de naam en datum van een verstreken item blijft ook altijd staan.
      const beschermd = new Set<string>()
      for (const i of items) {
        if (!isVerstreken(i.planned_date, vandaag)) continue
        const pl = Array.isArray(i.platforms) && i.platforms.length > 0 ? i.platforms : i.platform ? [i.platform] : []
        const t = findTaskByNameAndDate(existingTasks, buildTaskTitle({ content_type: i.content_type, title: i.title, platforms: pl }), plannedDateMs(i.planned_date))
        if (t) beschermd.add(t.id)
      }
      const orphans = existingTasks.filter((t) => !claimed.has(t.id) && register.has(t.id) && !beschermd.has(t.id))
      const CLEANUP_BUDGET_MS = 14000
      for (const t of orphans) {
        if (Date.now() - startedAt > CLEANUP_BUDGET_MS) { done = false; break }
        try {
          const ok = await deleteTask(t.id)
          if (ok) {
            summary.deleted++
            try { await admin.from('clickup_taak_register').delete().eq('task_id', t.id) } catch { /* best-effort */ }
          } else summary.failed++
        } catch { summary.failed++ }
      }
    }

    const meta = requestMeta(req)
    await logAudit({
      action: 'client.clickup_sync.run',
      entityType: 'client',
      entityId: id,
      summary: `ClickUp-sync ${client.company_name}: ${summary.created} nieuw, ${summary.updated} bijgewerkt, ${summary.skipped} ongewijzigd, ${summary.verstreken} verstreken (niet gesynct), ${summary.deleted} verwijderd, ${summary.failed} mislukt${lijstHersteld ? ` (lijst opnieuw gekoppeld: ${listId})` : ''}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      metadata: { ...summary }, ip: meta.ip, userAgent: meta.userAgent,
    })

    return NextResponse.json({ ok: true, done, summary, errors: errors.slice(0, 25) })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
