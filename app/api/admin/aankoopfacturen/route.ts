import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { RONDE_KNOP_MS, isEntiteit, isEntiteitFilter, isRitme, isStatus } from '@/lib/aankoopfacturen/model'
import { isBtwRegime } from '@/lib/aankoopfacturen/beroepskosten'
import {
  AankoopFout, bewaarPortaal, haalFacturenOp, laadAankoopFacturen, laadOvergeslagen, ontkoppelGmail, pdfLink, stuurNaarClearfacts, uploadLink, verbergPortaal,
  verwerkOpgeladen, zetClearfacts, zetEntiteit, zetKostSoort, zetNagekeken, zetRegime, zetStatus,
} from '@/lib/aankoopfacturen/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID = /^[0-9a-f-]{36}$/i

/**
 * Aankoopfacturen (enkel zaakvoerders). GET = de lijst per status, met
 * ?bestand=<id> een korte link naar de pdf (&download=1 = downloaden), of met
 * ?overgeslagen=1 de pdf's die gelezen en overgeslagen werden (30 dagen).
 * POST = afvinken / terugzetten / geen factuur / nagekeken, bedrijf of soort kiezen, opladen,
 * portalen, btw-regime, Gmail ontkoppelen, "Nu ophalen" uit de mail, een factuur
 * naar Clearfacts mailen en de Clearfacts-instellingen.
 */
export async function GET(req: NextRequest) {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  const sp = req.nextUrl.searchParams
  try {
    const bestand = sp.get('bestand')
    if (bestand) {
      if (!UUID.test(bestand)) return NextResponse.json({ error: 'Onbekende factuur' }, { status: 400 })
      const link = await pdfLink(admin, bestand, sp.get('download') === '1')
      if (!link) return NextResponse.json({ error: 'Pdf niet gevonden' }, { status: 404 })
      return NextResponse.redirect(link, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (sp.get('overgeslagen') === '1') {
      return NextResponse.json({ overgeslagen: await laadOvergeslagen(admin) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const status = sp.get('status') ?? 'te_verwerken'
    const entiteit = sp.get('entiteit') ?? 'alle'
    if (!isStatus(status) || !isEntiteitFilter(entiteit)) return NextResponse.json({ error: 'Onbekende status' }, { status: 400 })
    return NextResponse.json(await laadAankoopFacturen(admin, { status, entiteit, zoek: sp.get('zoek') }), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof AankoopFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const ik = await requireAdmin()
  if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  const b = await req.json().catch(() => ({})) as Record<string, unknown>
  const door = (ik.user_metadata?.first_name as string | undefined) || ik.email || null
  /** Mag deze factuur nu vanzelf naar Clearfacts (bedrijf gekozen, net opgeladen)? Na het antwoord, stil bij een fout. */
  const misschienClearfacts = (fid: string) => waitUntil(stuurNaarClearfacts(admin, fid, { door: 'de app', auto: true }).catch(() => null))
  const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
  const log = async (action: string, entityId: string | null, summary: string) => {
    const meta = requestMeta(req)
    await logAudit({ action: `aankoopfacturen.${action}`, entityType: 'aankoop_facturen', entityId, summary: summary.slice(0, 300), actorUserId: ik.id, actorEmail: ik.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent })
  }
  try {
    if (b.actie === 'ophalen') {
      const rondes = await haalFacturenOp(admin, RONDE_KNOP_MS)
      return NextResponse.json({ ok: true, rondes: rondes.map((r) => ({ mailbox: r.mailbox, nieuw: r.nieuw, fout: r.fout, klaar: r.klaar, overgeslagen: r.overgeslagen ?? null })) })
    }
    if (b.actie === 'status') {
      if (!id || !isStatus(b.status)) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const rij = await zetStatus(admin, id, b.status, door)
      if (!rij) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
      await log(b.status, id, `${rij.leverancier ?? rij.bestandsnaam}${rij.factuurnummer ? ` ${rij.factuurnummer}` : ''}: ${b.status}`)
      return NextResponse.json({ ok: true, factuur: rij })
    }
    if (b.actie === 'entiteit') {
      if (!id || !(b.entiteit === null || isEntiteit(b.entiteit))) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const rij = await zetEntiteit(admin, id, b.entiteit)
      if (!rij) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
      await log('entiteit', id, `${rij.leverancier ?? rij.bestandsnaam}: ${b.entiteit ?? 'nog te kiezen'}`)
      if (b.entiteit) misschienClearfacts(id)
      return NextResponse.json({ ok: true, factuur: rij })
    }
    if (b.actie === 'nagekeken') {
      if (!id) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const rij = await zetNagekeken(admin, id)
      if (!rij) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
      await log('nagekeken', id, `${rij.leverancier ?? rij.bestandsnaam}: nagekeken, is een factuur`)
      return NextResponse.json({ ok: true, factuur: rij })
    }
    if (b.actie === 'soort') {
      if (!id || typeof b.soort !== 'string') return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const rij = await zetKostSoort(admin, id, b.soort)
      if (!rij) return NextResponse.json({ error: 'Factuur niet gevonden' }, { status: 404 })
      return NextResponse.json({ ok: true, factuur: rij })
    }
    if (b.actie === 'regime') {
      if (!isEntiteit(b.entiteit) || !isBtwRegime(b.regime)) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const regimes = await zetRegime(admin, b.entiteit, b.regime, ik.email ?? null)
      await log('regime', null, `${b.entiteit}: ${b.regime}`)
      return NextResponse.json({ ok: true, regimes })
    }
    if (b.actie === 'upload-link') {
      return NextResponse.json(await uploadLink(admin, String(b.naam ?? ''), Number(b.grootte)))
    }
    if (b.actie === 'opgeladen') {
      const uit = await verwerkOpgeladen(admin, String(b.pad ?? ''), String(b.naam ?? 'factuur.pdf').slice(0, 200), door)
      if (uit.factuur) {
        await log('opgeladen', uit.factuur.id, `${uit.factuur.leverancier ?? uit.factuur.bestandsnaam} opgeladen`)
        misschienClearfacts(uit.factuur.id)
      }
      return NextResponse.json({ ok: true, ...uit })
    }
    if (b.actie === 'portaal') {
      const ritme = b.ritme ?? 'maand'
      const ent = b.entiteit ?? null
      if (!isRitme(ritme) || !(ent === null || isEntiteit(ent))) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      await bewaarPortaal(admin, { id, naam: String(b.naam ?? ''), link: typeof b.link === 'string' ? b.link : null, ritme, entiteit: ent })
      return NextResponse.json({ ok: true })
    }
    if (b.actie === 'portaal-weg') {
      if (!id) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      await verbergPortaal(admin, id)
      return NextResponse.json({ ok: true })
    }
    if (b.actie === 'clearfacts') {
      if (!id) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const r = await stuurNaarClearfacts(admin, id, { door: door ?? 'iemand', auto: false })
      if (r.factuur) await log('clearfacts', id, `${r.factuur.leverancier ?? r.factuur.bestandsnaam}: ${r.ok ? 'doorgemaild naar Clearfacts' : `mislukt: ${r.fout ?? ''}`}`)
      if (!r.ok) return NextResponse.json({ error: r.fout ?? 'Doorsturen mislukt', factuur: r.factuur ?? null }, { status: 409 })
      return NextResponse.json({ ok: true, factuur: r.factuur })
    }
    if (b.actie === 'clearfacts-instelling') {
      if (!isEntiteit(b.entiteit)) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      const clearfacts = await zetClearfacts(admin, b.entiteit, {
        adres: b.adres === undefined ? undefined : (typeof b.adres === 'string' ? b.adres : null),
        aan: typeof b.aan === 'boolean' ? b.aan : undefined,
        belgisch: typeof b.belgisch === 'boolean' ? b.belgisch : undefined,
      }, ik.email ?? null)
      const c = clearfacts[b.entiteit]
      await log('clearfacts_instelling', null, `${b.entiteit}: ${c.adres ?? 'geen adres'}, ${c.aan ? 'automatisch aan' : 'automatisch uit'}${c.belgisch ? ', ook Belgische leveranciers' : ''}`)
      return NextResponse.json({ ok: true, clearfacts })
    }
    if (b.actie === 'gmail-ontkoppel') {
      const adres = String(b.adres ?? '').trim().toLowerCase()
      if (!adres.includes('@')) return NextResponse.json({ error: 'Onvolledige vraag' }, { status: 400 })
      await ontkoppelGmail(admin, adres)
      await log('gmail_ontkoppeld', null, adres)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie' }, { status: 400 })
  } catch (e) {
    if (e instanceof AankoopFout) return NextResponse.json({ error: e.message }, { status: 400 })
    return NextResponse.json({ error: safeMessage(e) }, { status: 500 })
  }
}
