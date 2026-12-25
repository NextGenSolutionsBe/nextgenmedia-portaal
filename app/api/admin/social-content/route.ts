import { safeMessage } from '@/lib/api-error'
import { normaliseerKanalen } from '@/lib/social-platforms'
import { NextRequest, NextResponse } from 'next/server'
import { logContentActiviteit } from '@/lib/content/kalender-beheer-server'
import { createClient, createAdminSupabaseClient , isActiveStaff } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { clickupConfigured, deleteTask } from '@/lib/clickup'
import { contentMaandenControle } from '@/lib/team/nakijken-server'
import { naContentWijziging } from '@/lib/content/agenda-sync-server'
import { haalTerugVoorVerwijderen } from '@/lib/content/metricool-plannen-server'
import { alleRijen } from '@/lib/alle-rijen'
import { rijOfFout } from '@/lib/leesfout'
import { intussenGewijzigd, INTUSSEN_GEWIJZIGD } from '@/lib/content/item-verschil'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

// Bulk-verwijderen kan meerdere (gethrottelde) ClickUp-calls vergen.
export const maxDuration = 60

async function currentEmail(): Promise<string | null> {
  try { const supabase = await createClient(); const { data: { user } } = await supabase.auth.getUser(); return user?.email ?? null } catch { return null }
}

/** Wat het scherm bij een post mag aanpassen. De status loopt via de statusknop, al de rest zet enkel de server. */
const VELDEN = new Set(['title', 'content_type', 'planned_date', 'planned_time', 'caption', 'script', 'media_notes'])
/** Een interne notitie zoals ze bewaard wordt: leeg of enkel spaties = geen notitie. */
const notitieTekst = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.slice(0, 20000) : null)

async function assertAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Niet ingelogd')
  const { data } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
  if (data?.role !== 'admin' && !(await isActiveStaff(user.id))) throw new Error('Geen toegang')
  return user
}

export async function GET(req: NextRequest) {
  try {
    await assertAdmin()
    const admin = createAdminSupabaseClient()
    const clientId = req.nextUrl.searchParams.get('clientId')
    const items = await alleRijen<Record<string, unknown>>((van, tot) => {
      let q = admin.from('social_content_items').select('*')
      if (clientId) q = q.eq('client_id', clientId)
      return q.order('planned_date', { ascending: true }).order('id').range(van, tot)
    })
    // Interne notities staan in een aparte tabel (nooit zichtbaar voor de klant). Niet te lezen is een fout, geen lege notitie: anders schrijf je over wat er stond.
    const notities = new Map<string, string | null>()
    const ids = items.map((i) => String(i.id))
    for (let i = 0; i < ids.length; i += 200) {
      const n = rijOfFout(await admin.from('social_content_interne_notities').select('item_id, notitie').in('item_id', ids.slice(i, i + 200)))
      for (const r of (n ?? []) as { item_id: string; notitie: string | null }[]) notities.set(r.item_id, r.notitie)
    }
    return NextResponse.json({ items: items.map((i) => ({ ...i, interne_notitie: notities.get(String(i.id)) ?? null })) })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function POST(req: NextRequest) {
  try {
    await assertAdmin()
    const admin = createAdminSupabaseClient()
    const body = await req.json()
    const { clientId, title, platforms, platform, content_type, planned_date, caption, script, media_notes, status } = body

    // Zonder geldige klant-koppeling NIET opslaan — voorkomt "wees-items" die
    // daarna nergens getoond worden (leek op verdwenen content).
    if (!clientId || typeof clientId !== 'string') {
      return NextResponse.json({ error: 'Geen klant geselecteerd — kies eerst een klant.' }, { status: 400 })
    }

    // Support both `platforms` (array) and legacy `platform` (string).
    // Normaliseren gebeurt hier, op de server: wat er ook binnenkomt — een oud
    // scherm, de ClickUp-sync, een script — 'instagram' en 'facebook' worden
    // één 'meta'. Zo staat er nooit meer een dubbele regel in de kalender.
    const resolvedPlatforms: string[] = normaliseerKanalen(
      Array.isArray(platforms) && platforms.length > 0 ? platforms : platform,
    )
    const primaryPlatform: string = resolvedPlatforms[0] ?? ''

    // Meteen naar de klant, goedgekeurd of ingepland: de eerste keren nakijken geldt ook hier (versie 3, fase 4).
    if (['ready_for_review', 'approved', 'scheduled'].includes(status) && typeof planned_date === 'string') {
      const user = await assertAdmin()
      const controle = await contentMaandenControle(admin, user.id, clientId, [planned_date.slice(0, 7)])
      if (controle) return NextResponse.json(controle.body, { status: controle.status })
    }

    const { data: row, error } = await admin
      .from('social_content_items')
      .insert({
        client_id: clientId,
        title, platform: primaryPlatform, platforms: resolvedPlatforms,
        content_type, planned_date,
        caption: caption || null,
        script: script || null,
        media_notes: media_notes || null,
        status: status || 'draft',
      })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    await logContentActiviteit(admin, { item_id: row.id, client_id: clientId, door: (await currentEmail()) ?? null, rol: 'nextgenmedia', actie: 'aangemaakt', details: { titel: title, datum: planned_date } })
    naContentWijziging(admin, clientId)
    return NextResponse.json({ id: row.id })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await assertAdmin()
    const admin = createAdminSupabaseClient()
    const body = await req.json()
    const { id, platforms: rawPlatforms, platform: rawPlatform, interne_notitie, gezien, ingepland, ingepland_op: _c, ingepland_door: _d, klant_gewijzigd_op: _a, klant_gewijzigd_door: _b, ...rest } = body
    void _a; void _b; void _c; void _d
    if (rest.status !== undefined) return NextResponse.json({ error: 'Wijzig de status via de statusknop.' }, { status: 400 })
    // Knop Ingepland: een vinkje los van de status (verandert niets aan goedkeuring, Metricool of de agenda).
    if (typeof ingepland === 'boolean') {
      const nu = new Date().toISOString()
      const { data: rij, error } = await admin.from('social_content_items')
        .update({ ingepland_op: ingepland ? nu : null, ingepland_door: ingepland ? (user.email ?? null) : null })
        .eq('id', id).select('id, client_id, ingepland_op, ingepland_door').maybeSingle()
      if (error) throw new Error(/ingepland/.test(error.message) ? 'De databank is nog niet bijgewerkt.' : error.message)
      if (!rij) return NextResponse.json({ error: 'Item niet gevonden.' }, { status: 404 })
      await logContentActiviteit(admin, { item_id: rij.id, client_id: rij.client_id, door: user.email ?? null, rol: 'nextgenmedia', actie: ingepland ? 'als ingepland aangeduid' : 'ingepland ongedaan gemaakt', details: null })
      return NextResponse.json({ ok: true, item: { ingepland_op: rij.ingepland_op, ingepland_door: rij.ingepland_door } })
    }
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined && VELDEN.has(k)) clean[k] = v === '' ? null : v
    }
    // Sync platforms array + primary platform
    if (rawPlatforms !== undefined || rawPlatform !== undefined) {
      const resolvedPlatforms: string[] = normaliseerKanalen(
        Array.isArray(rawPlatforms) && rawPlatforms.length > 0 ? rawPlatforms : rawPlatform,
      )
      clean.platforms = resolvedPlatforms
      clean.platform = resolvedPlatforms[0] ?? null
    }
    // Vanuit het bewerkpaneel: paste de klant of een collega intussen hetzelfde veld aan, dan niets overschrijven.
    if (gezien && Object.keys(clean).length) {
      const { data: nu, error: leesFout } = await admin.from('social_content_items').select('title, content_type, planned_date, planned_time, caption, script, media_notes, platform, platforms').eq('id', id).maybeSingle()
      if (leesFout) throw new Error(leesFout.message)
      if (nu && intussenGewijzigd(nu, gezien, clean).length) return NextResponse.json({ error: INTUSSEN_GEWIJZIGD }, { status: 409 })
    }
    const tekst = notitieTekst(interne_notitie)
    // De interne notitie staat in een andere tabel: ook daar nooit over een notitie heen die het scherm niet toonde.
    if (interne_notitie !== undefined && gezien && typeof gezien === 'object' && 'interne_notitie' in gezien) {
      const { data: nu, error: leesFout } = await admin.from('social_content_interne_notities').select('notitie').eq('item_id', id).maybeSingle()
      if (leesFout) throw new Error(leesFout.message)
      if (intussenGewijzigd({ interne_notitie: nu?.notitie }, { interne_notitie: notitieTekst(gezien.interne_notitie) }, { interne_notitie: tekst }).length) return NextResponse.json({ error: INTUSSEN_GEWIJZIGD }, { status: 409 })
    }
    // Interne notitie → aparte tabel, nooit op het item zelf (de klant kan zijn items lezen).
    if (interne_notitie !== undefined) {
      const { error: ne } = await admin.from('social_content_interne_notities').upsert({ item_id: id, notitie: tekst, gewijzigd_door: user.email ?? null, updated_at: new Date().toISOString() }, { onConflict: 'item_id' })
      if (ne) throw new Error(ne.message)
    }
    if (Object.keys(clean).length) {
      const { data: rij, error } = await admin.from('social_content_items').update(clean).eq('id', id).select('id, client_id').maybeSingle()
      if (error) throw new Error(error.message)
      if (!rij) return NextResponse.json({ error: 'Item niet gevonden.' }, { status: 404 })
      const velden = Object.keys(clean).filter((k) => k !== 'platform')
      await logContentActiviteit(admin, { item_id: rij.id, client_id: rij.client_id, door: user.email ?? null, rol: 'nextgenmedia', actie: velden.every((v) => v === 'planned_date' || v === 'planned_time') ? 'verplaatst' : 'aangepast', details: { velden } })
      naContentWijziging(admin, rij.client_id)
    } else if (interne_notitie !== undefined) {
      // Enkel de interne notitie: geen klantzichtbare activiteit.
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await assertAdmin()
    const admin = createAdminSupabaseClient()

    // Twee modi:
    //  - enkel: ?id=<uuid>
    //  - bulk:  body { ids: ["uuid", ...] }
    const singleId = req.nextUrl.searchParams.get('id')

    let bodyIds: string[] | null = null
    let vanKlant: string | null = null
    try {
      const body = await req.json().catch(() => null)
      if (body && Array.isArray(body.ids) && body.ids.length > 0) {
        bodyIds = body.ids.filter((v: unknown): v is string => typeof v === 'string')
        vanKlant = typeof body.clientId === 'string' && body.clientId ? body.clientId : null
      }
    } catch { /* geen body — enkel-delete via query param */ }

    let gevraagd = bodyIds && bodyIds.length > 0 ? bodyIds : singleId ? [singleId] : []
    // Zegt het scherm van welke klant, dan gaat er nooit iets van een andere klant mee weg.
    if (gevraagd.length && vanKlant) {
      const { data, error: leesFout } = await admin.from('social_content_items').select('id').eq('client_id', vanKlant).in('id', gevraagd)
      if (leesFout) throw new Error(leesFout.message)
      gevraagd = ((data ?? []) as { id: string }[]).map((r) => r.id)
    }
    if (gevraagd.length === 0) return NextResponse.json({ error: 'Geen ID(s)' }, { status: 400 })

    // Staat er iets ingepland in Metricool, dan eerst terug naar concept: anders verschijnt het toch.
    // Wat niet terug kon, blijft staan; de rest gaat weg.
    const nogIngepland = await haalTerugVoorVerwijderen(admin, gevraagd)
    const targetIds = gevraagd.filter((id) => !nogIngepland.includes(id))
    const nietWeg = (verwijderd: number) => NextResponse.json({
      error: `${nogIngepland.length === 1 ? 'Een post staat' : `${nogIngepland.length} posts staan`} nog ingepland in Metricool en terugzetten naar concept lukte niet. ${verwijderd ? `Die ${nogIngepland.length === 1 ? 'is' : 'zijn'} niet verwijderd, de ${verwijderd === 1 ? 'andere post' : `andere ${verwijderd} posts`} wel.` : 'Er is niets verwijderd.'} Probeer het zo opnieuw, of zet ze eerst in Metricool terug naar concept.`,
      niet_verwijderd: nogIngepland,
    }, { status: 409 })
    if (!targetIds.length) return nietWeg(0)

    // Spiegelt de contentkalender: als een item hier verwijderd wordt, verwijderen
    // we ook de gekoppelde ClickUp-taak. Best-effort per taak — een mislukte
    // ClickUp-delete mag de app-verwijdering nooit blokkeren.
    let clickupDeleted = 0
    let clickupFailed = 0
    if (clickupConfigured()) {
      try {
        const { data: rows } = await admin
          .from('social_content_items')
          .select('clickup_task_id')
          .in('id', targetIds)
        const taskIds = (rows ?? [])
          .map((r) => r.clickup_task_id as string | null)
          .filter((v): v is string => !!v)
        for (const t of taskIds) {
          const ok = await deleteTask(t)
          if (ok) { clickupDeleted++; try { await admin.from('clickup_taak_register').delete().eq('task_id', t) } catch { /* best-effort */ } }
          else clickupFailed++
        }
      } catch { /* kolom mogelijk niet gemigreerd — negeren, app-delete gaat door */ }
    }

    const { error } = await admin.from('social_content_items').delete().in('id', targetIds)
    if (error) throw new Error(error.message)

    try {
      revalidatePath('/admin/services/social-media')
      revalidatePath('/portal/social-media')
    } catch { }

    if (nogIngepland.length) return nietWeg(targetIds.length)
    return NextResponse.json({ ok: true, deleted: targetIds.length, clickupDeleted, clickupFailed })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
