import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { leesInstellingenStrikt, bewaarInstelling } from '@/lib/instellingen/laden'
import { eisBeheer } from '@/lib/instellingen/api'
import { vergeetInstellingenCache } from '@/lib/instellingen/edge'
import { leesWerking } from '@/lib/werking/instellingen'
import { opNieuwste } from '@/lib/op-nieuwste'
import { INSTELLINGEN_SLEUTELS, MODULES, type InstellingenSleutel, type AlleInstellingen, type RechtenInstellingen } from '@/lib/instellingen/model'
import { valideerOrganisatie, valideerFacturatie, valideerDocumenten, valideerModules, valideerRechten, valideerVerkoop, redenNietVoorBeheerder, verschillen, uittreksel } from '@/lib/instellingen/valideer'

export const dynamic = 'force-dynamic'

const NIET_GELEZEN = () => NextResponse.json({ error: 'De instellingen konden niet gelezen worden. Probeer het zo opnieuw.' }, { status: 503 })

const LABEL: Record<InstellingenSleutel, string> = {
  organisatie: 'Bedrijfsgegevens', modules: 'Tabbladen en modules', rechten: 'Gebruikersrechten', facturatie: 'Facturatie-instellingen', documenten: 'Documenten en branding', verkoop: 'Verkoop', werking: 'Werking',
}

// GET — alle instellingen + context voor de pagina.
export async function GET() {
  try {
    const g = await eisBeheer(); if (!g.ok) return g.response
    const inst = await leesInstellingenStrikt()
    if (!inst) return NIET_GELEZEN()
    const admin = createAdminSupabaseClient()
    const { data: rijen } = await admin.from('app_settings').select('key, updated_at, updated_by_email')
    return NextResponse.json({
      instellingen: inst,
      modules: MODULES,
      persoon: { rol: g.persoon.rol, isAdmin: g.persoon.isAdmin, email: g.persoon.email },
      bijgewerkt: Object.fromEntries(((rijen ?? []) as { key: string; updated_at: string; updated_by_email: string | null }[]).map((r) => [r.key, { op: r.updated_at, door: r.updated_by_email }])),
      omgeving: { clickupLijstEnv: null, clickupAssigneeEnv: null },
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PUT — één sleutel opslaan (één upsert = atomisch), met validatie en logboek.
export async function PUT(req: NextRequest) {
  try {
    const g = await eisBeheer(); if (!g.ok) return g.response
    const b = (await req.json().catch(() => null)) as { sleutel?: string; waarde?: unknown; gezien?: unknown; bevestigingen?: unknown } | null
    const sleutel = b?.sleutel as InstellingenSleutel
    if (!b || !INSTELLINGEN_SLEUTELS.includes(sleutel)) return NextResponse.json({ error: 'Onbekende instelling.' }, { status: 400 })
    const bevestigingen = Array.isArray(b.bevestigingen) ? b.bevestigingen.filter((x): x is string => typeof x === 'string') : []
    // Nooit bewaren op basis van de beginwaarden: na een leesfout zou dat het logo, de modules … wissen.
    const huidig = await leesInstellingenStrikt()
    if (!huidig) return NIET_GELEZEN()
    // Het scherm stuurt het hele onderdeel: enkel wat daarin veranderde tegenover wat het toonde, komt op wat er nu staat.
    const waarde = opNieuwste(b.waarde, b.gezien, huidig[sleutel])
    // Zonder bekijken geen enkele actie: wat iemand introk, komt niet half terug door wat een ander er intussen bij zette.
    if (sleutel === 'rechten' && b.gezien) for (const perModule of Object.values(waarde as RechtenInstellingen)) for (const k of Object.keys(perModule)) if (!perModule[k].includes('bekijken')) perModule[k] = []

    let nieuw: AlleInstellingen[InstellingenSleutel]
    let extra: Record<string, unknown> = {}
    switch (sleutel) {
      case 'organisatie': { const v = valideerOrganisatie(waarde); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 }); nieuw = v.waarde; break }
      case 'modules': { const v = valideerModules(waarde, huidig.modules, bevestigingen); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 }); nieuw = v.waarde; break }
      case 'rechten': { const v = valideerRechten(waarde); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 }); nieuw = v.waarde; break }
      case 'verkoop': { const v = valideerVerkoop(waarde); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 }); nieuw = v.waarde; break }
      case 'documenten': { const v = valideerDocumenten(waarde, huidig.documenten); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 }); nieuw = v.waarde; break }
      case 'werking': {
        // Bedragen, termijnen en eigenaars van de nieuwe werking: enkel de zaakvoerders.
        if (!g.persoon.isAdmin) return NextResponse.json({ error: 'Enkel de zaakvoerders passen de werking aan.' }, { status: 403 })
        const w = leesWerking(waarde)
        // Het vaste blok van het weekoverleg zet de app zelf (Ritme → Vast moment instellen).
        nieuw = { ...w, weekoverleg: { ...w.weekoverleg, reeks_id: huidig.werking.weekoverleg.reeks_id } }
        break
      }
      case 'facturatie': {
        const v = valideerFacturatie(waarde); if (!v.ok) return NextResponse.json({ error: v.fout }, { status: 400 })
        // Facturen gaan niet meer naar ClickUp; de oude lijstvelden blijven bewaard maar sturen niets meer aan.
        const w = { ...v.waarde, clickup_sync_aan: false, clickup_lijst_pad: huidig.facturatie.clickup_lijst_pad }
        nieuw = w
        break
      }
      default: return NextResponse.json({ error: 'Onbekende instelling.' }, { status: 400 })
    }

    // Een beheerder werkt binnen zijn eigen modules en rechten, vergeleken met wat er echt bewaard staat.
    if (!g.persoon.isAdmin) {
      const reden = redenNietVoorBeheerder(g.persoon, huidig, sleutel, nieuw)
      if (reden) return NextResponse.json({ error: reden }, { status: 403 })
    }

    const admin = createAdminSupabaseClient()
    const { oud } = await bewaarInstelling(admin, sleutel, nieuw, g.persoon.email)
    vergeetInstellingenCache()
    const velden = verschillen(huidig[sleutel], nieuw)
    const meta = requestMeta(req)
    await logAudit({
      action: `instellingen.${sleutel}`, entityType: 'instellingen', entityId: sleutel,
      summary: `Instellingen · ${LABEL[sleutel]} opgeslagen${velden.length ? ` (${velden.slice(0, 8).join(', ')}${velden.length > 8 ? ', …' : ''})` : ' (geen wijzigingen)'}`,
      actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: g.persoon.rol,
      metadata: { velden, oud: uittreksel(oud ?? huidig[sleutel], velden), nieuw: uittreksel(nieuw, velden), bevestigingen, ...extra },
      ip: meta.ip, userAgent: meta.userAgent,
    })
    try { revalidatePath('/admin', 'layout') } catch { /* best-effort */ }
    return NextResponse.json({ ok: true, instellingen: { ...huidig, [sleutel]: nieuw } })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
