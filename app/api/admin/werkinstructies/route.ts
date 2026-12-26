import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { logAudit, requestMeta } from '@/lib/audit'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { laadSjablonen } from '@/lib/team/rollen-server'
import { controleerInstructie, nieuweVersieNodig, geldtVoor, leesbaarVoor, type Werkinstructie } from '@/lib/team/werkinstructies'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
// soort (fase 7): 'afspraken' = de vaste pagina met gedragsafspraken en rolverdeling.
const VELDEN_OUD = 'id, titel, inhoud, bedrijf, dienst_slug, rol_sjabloon, versie, gearchiveerd_op, gewijzigd_door, updated_at, soort'
// Versie 3, fase 4: een concept is enkel zichtbaar voor wie beheert, tot een zaakvoerder het publiceert.
const VELDEN = `${VELDEN_OUD}, concept, gepubliceerd_op, gepubliceerd_door`
const UUID = /^[0-9a-f-]{36}$/i
const INTUSSEN = 'Iemand anders paste deze instructie intussen aan. Herlaad en probeer opnieuw.'

/** Wie mag werkinstructies schrijven? Een hoofdbeheerder of een beheerder met Informatief. */
const magBeheren = (p: { isAdmin: boolean; rol: string }) => p.isAdmin || p.rol === 'beheerder'

/** Bedrijven en rolsjabloon van wie kijkt: daaraan zie je welke instructies voor hem gelden. */
async function lezerVan(admin: ReturnType<typeof createAdminSupabaseClient>, p: { isAdmin: boolean; userId: string }) {
  if (p.isAdmin) return { isAdmin: true, bedrijven: [], sjabloon: null }
  const [vast, sj] = await Promise.all([
    vastVoor(p.userId), // kan het niet gelezen worden, dan een fout en nooit "alle bedrijven"
    admin.from('staff_members').select('rol_sjabloon').eq('auth_user_id', p.userId).maybeSingle(),
  ])
  return { isAdmin: false, bedrijven: vast ? [vast] : [], sjabloon: (rijOfFout(sj) as { rol_sjabloon: string | null } | null)?.rol_sjabloon ?? null }
}

/** Kent de databank de kolommen van een concept nog niet? Bij een andere fout nooit zonder die kolommen lezen: dan lijkt een concept gepubliceerd. */
const zonderConcept = (fout: { message?: string } | null) => /\b(concept|gepubliceerd_)/i.test(fout?.message ?? '')

/** Eén instructie; vóór de migratie zonder de kolommen van een concept. */
async function leesInstructie(admin: ReturnType<typeof createAdminSupabaseClient>, id: string): Promise<Werkinstructie | null> {
  let r = await admin.from('werkinstructies').select(VELDEN).eq('id', id).maybeSingle() as { data: unknown; error: { message: string } | null }
  if (zonderConcept(r.error)) r = await admin.from('werkinstructies').select(VELDEN_OUD).eq('id', id).maybeSingle()
  if (r.error) throw new Error(r.error.message)
  return (r.data as Werkinstructie | null) ?? null
}

/**
 * GET — de werkinstructies die voor jou gelden (beheerders zien alles), met wat je al las.
 * ?archief=1 toont ook de gearchiveerde. ?versies=<id> geeft de eerdere versies van één instructie.
 */
export async function GET(req: NextRequest) {
  try {
    const p = await magIk('info', 'bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    const beheer = magBeheren(p)
    const versiesVan = sp.get('versies')
    if (versiesVan) {
      if (!UUID.test(versiesVan)) return NextResponse.json({ error: 'Onbekende instructie' }, { status: 400 })
      if (!beheer) {
        const [i, ik] = await Promise.all([leesInstructie(admin, versiesVan), lezerVan(admin, p)])
        if (!i || !leesbaarVoor(i, ik)) return NextResponse.json({ error: 'Deze instructie bestaat niet (meer).' }, { status: 404 })
      }
      const versies = await lijstOfFout(admin.from('werkinstructie_versies').select('versie, titel, inhoud, opgeslagen_door, created_at').eq('instructie_id', versiesVan).order('versie', { ascending: false }))
      return NextResponse.json({ versies })
    }
    const ik = await lezerVan(admin, p)

    // Een concept (versie 3, fase 4) zien enkel wie beheert, ook als het als concept gearchiveerd staat.
    const lees = async (velden: string, metConcept: boolean) => {
      let q = admin.from('werkinstructies').select(velden).order('titel', { ascending: true })
      if (beheer && sp.get('archief') === '1') return q
      if (beheer && metConcept) return q.or('gearchiveerd_op.is.null,concept.eq.true')
      q = q.is('gearchiveerd_op', null)
      return metConcept ? q.eq('concept', false) : q
    }
    const instructies = (async () => {
      const r = await lees(VELDEN, true)
      return zonderConcept(r.error) ? lees(VELDEN_OUD, false) : r
    })()
    const [{ data: rijen, error }, mijn, { data: diensten, error: dienstenFout }, sjablonen] = await Promise.all([
      instructies,
      admin.from('werkinstructie_gelezen').select('instructie_id, versie').eq('auth_user_id', p.userId),
      admin.from('diensten_catalogus').select('slug, naam, bedrijf').eq('actief', true).order('volgorde', { ascending: true }),
      laadSjablonen(admin, true),
    ])
    // "Nog niet beschikbaar" is enkel een tabel die er nog niet is; een hapering is een fout, dan kan je opnieuw proberen.
    stopBijLeesfout({ error }, mijn, { error: dienstenFout })
    if (error) return NextResponse.json({ instructies: [], gelezen: {}, magBeheren: beheer, diensten: [], sjablonen: [], fout: 'Werkinstructies zijn nog niet beschikbaar.' })
    const lijst = ((rijen ?? []) as unknown as Werkinstructie[]).filter((i) => beheer || (!i.concept && geldtVoor(i, ik)))
    const gelezen: Record<string, number[]> = {}
    const inLijst = new Set(lijst.map((i) => i.id))
    for (const g of (mijn.data ?? []) as { instructie_id: string; versie: number }[]) if (inLijst.has(g.instructie_id)) (gelezen[g.instructie_id] ??= []).push(g.versie)

    // Voor beheerders: wie de huidige versie las.
    let lezers: Record<string, { naam: string; op: string }[]> = {}
    if (beheer && lijst.length) {
      const alle = await lijstOfFout<{ instructie_id: string; versie: number; naam: string | null; gelezen_op: string }>(admin.from('werkinstructie_gelezen').select('instructie_id, versie, naam, gelezen_op').in('instructie_id', lijst.map((i) => i.id)))
      const versie = new Map(lijst.map((i) => [i.id, i.versie]))
      lezers = {}
      for (const r of alle) {
        if (versie.get(r.instructie_id) !== r.versie) continue
        ;(lezers[r.instructie_id] ??= []).push({ naam: r.naam ?? 'Iemand', op: r.gelezen_op })
      }
    }
    return NextResponse.json({
      instructies: lijst, gelezen, lezers, magBeheren: beheer, magPubliceren: p.isAdmin,
      diensten: (diensten ?? []) as { slug: string; naam: string; bedrijf: string | null }[],
      sjablonen: sjablonen.map((s) => ({ key: s.key, naam: s.naam })),
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** POST — { actie: 'gelezen' | 'nieuw' | 'wijzig' | 'publiceer' | 'archiveer' | 'terugzetten', ... }. Verwijderen bestaat niet. */
export async function POST(req: NextRequest) {
  try {
    const p = await magIk('info', 'bekijken')
    if (!p) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Ongeldige gegevens.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const naam = p.naam ?? p.email
    const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null

    if (b.actie === 'gelezen') {
      if (!id) return NextResponse.json({ error: 'Onbekende instructie' }, { status: 400 })
      const [i, ik] = await Promise.all([leesInstructie(admin, id), lezerVan(admin, p)])
      if (!i || i.gearchiveerd_op || (!magBeheren(p) && !geldtVoor(i, ik))) return NextResponse.json({ error: 'Deze instructie bestaat niet (meer).' }, { status: 404 })
      // Een concept bevestigt niemand: pas na het publiceren.
      if (i.concept) return NextResponse.json({ error: 'Dit is nog een concept. Je leest het zodra het gepubliceerd is.' }, { status: 409 })
      const versie = i.versie
      const { error } = await admin.from('werkinstructie_gelezen').upsert({ instructie_id: id, versie, auth_user_id: p.userId, naam, gelezen_op: new Date().toISOString() }, { onConflict: 'instructie_id,versie,auth_user_id', ignoreDuplicates: true })
      if (error) throw new Error(error.message)
      return NextResponse.json({ ok: true, versie })
    }

    // De middleware vraagt voor deze route enkel 'bekijken' (voor Gelezen): schrijven vraagt hier nog altijd 'toevoegen'.
    if (!magBeheren(p) || !(await magIk('info', 'toevoegen'))) return NextResponse.json({ error: 'Enkel een beheerder kan werkinstructies schrijven.' }, { status: 403 })
    const meta = requestMeta(req)
    const log = (action: string, entityId: string, summary: string) => logAudit({ action, entityType: 'werkinstructie', entityId, summary, actorUserId: p.userId, actorEmail: p.email, actorRole: p.isAdmin ? 'admin' : 'staff', ip: meta.ip, userAgent: meta.userAgent })

    if (b.actie === 'nieuw') {
      const c = controleerInstructie(b)
      if (!c.ok) return NextResponse.json({ error: c.fout }, { status: 400 })
      let { data, error } = await admin.from('werkinstructies').insert({ ...c.invoer, versie: 1, gemaakt_door: naam, gewijzigd_door: naam, ...(b.concept === true ? { concept: true } : {}) }).select('id').single()
      if (error && /concept/.test(error.message)) ({ data, error } = await admin.from('werkinstructies').insert({ ...c.invoer, versie: 1, gemaakt_door: naam, gewijzigd_door: naam }).select('id').single())
      if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
      const nieuwId = (data as { id: string }).id
      await admin.from('werkinstructie_versies').insert({ instructie_id: nieuwId, versie: 1, titel: c.invoer.titel, inhoud: c.invoer.inhoud, opgeslagen_door: naam })
      await log('werkinstructie.nieuw', nieuwId, `Werkinstructie toegevoegd: ${c.invoer.titel}`)
      return NextResponse.json({ ok: true, id: nieuwId })
    }
    if (!id) return NextResponse.json({ error: 'Onbekende instructie' }, { status: 400 })
    const { data: oud, error: oudFout } = await admin.from('werkinstructies').select(VELDEN).eq('id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud) return NextResponse.json({ error: 'Deze instructie bestaat niet (meer).' }, { status: 404 })
    const o = oud as Werkinstructie

    if (b.actie === 'wijzig') {
      // Enkel wat je aanpaste komt mee; de rest (bv. een label van een collega) blijft zoals het nu bewaard staat.
      const c = controleerInstructie({ ...o, ...b })
      if (!c.ok) return NextResponse.json({ error: c.fout }, { status: 400 })
      // Twee mensen tegelijk: wie op een oudere versie bewaart, krijgt een melding.
      if (typeof b.versie === 'number' && b.versie !== o.versie) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
      const nieuw = nieuweVersieNodig(o, c.invoer)
      const versie = nieuw ? o.versie + 1 : o.versie
      const { data: bewaard, error } = await admin.from('werkinstructies').update({ ...c.invoer, versie, gewijzigd_door: naam, updated_at: new Date().toISOString() }).eq('id', id).eq('versie', o.versie).select('id')
      if (error) throw new Error(error.message)
      // Bewaarde iemand net voor ons, dan is er niets aangepast: dat zeggen in plaats van "bewaard".
      if (!bewaard?.length) return NextResponse.json({ error: INTUSSEN }, { status: 409 })
      if (nieuw) {
        const { error: versieFout } = await admin.from('werkinstructie_versies').insert({ instructie_id: id, versie, titel: c.invoer.titel, inhoud: c.invoer.inhoud, opgeslagen_door: naam })
        if (versieFout) console.error('[werkinstructies] versie bewaren mislukt', versieFout.message)
      }
      await log('werkinstructie.gewijzigd', id, `Werkinstructie ${nieuw ? `naar versie ${versie}` : 'labels aangepast'}: ${c.invoer.titel}`)
      return NextResponse.json({ ok: true, versie, nieuweVersie: nieuw })
    }
    // Publiceren (versie 3, fase 4): enkel een zaakvoerder. Pas dan vraagt de app iedereen te lezen of te bevestigen.
    if (b.actie === 'publiceer') {
      if (!p.isAdmin) return NextResponse.json({ error: 'Een zaakvoerder publiceert.' }, { status: 403 })
      const rij = rijOfFout(await admin.from('werkinstructies').select('concept').eq('id', id).maybeSingle())
      if (!(rij as { concept?: boolean } | null)?.concept) return NextResponse.json({ ok: true, al: true })
      const { error } = await admin.from('werkinstructies').update({ concept: false, gearchiveerd_op: null, gepubliceerd_op: new Date().toISOString(), gepubliceerd_door: naam, gewijzigd_door: naam }).eq('id', id).eq('concept', true)
      if (error) throw new Error(error.message)
      await log('werkinstructie.gepubliceerd', id, `Werkinstructie gepubliceerd: ${o.titel}`)
      return NextResponse.json({ ok: true })
    }
    if (b.actie === 'archiveer' || b.actie === 'terugzetten') {
      // Een concept archiveren = het is geen concept meer, gewoon gearchiveerd.
      const { error } = await admin.from('werkinstructies').update({ gearchiveerd_op: b.actie === 'archiveer' ? new Date().toISOString() : null, gewijzigd_door: naam, ...(b.actie === 'archiveer' && (o as Werkinstructie & { concept?: boolean }).concept ? { concept: false } : {}) }).eq('id', id)
      if (error) throw new Error(error.message)
      await log(`werkinstructie.${b.actie}`, id, `Werkinstructie ${b.actie === 'archiveer' ? 'gearchiveerd' : 'teruggezet'}: ${o.titel}`)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
