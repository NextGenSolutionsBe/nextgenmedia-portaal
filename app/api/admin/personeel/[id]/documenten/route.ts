import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { eisPersoneel, magGevoelig, audit, ruimNieuwOp, BUCKET } from '@/lib/personeel/server'
import { isDocumentMap, mapLabel } from '@/lib/personeel/model'
import { tekst, dagOf, isUuid, veiligeBestandsnaam, MAX_DOCUMENT_BYTES } from '@/lib/personeel/invoer'
import { padOnder } from '@/lib/veilig-pad'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Identiteitsdocumenten en payrollgegevens zijn gevoelig: enkel voor bevoegde admins. */
const GEVOELIG = ['identiteit', 'payroll']

async function magMap(map: string, persoon: Parameters<typeof magGevoelig>[0]) {
  return !GEVOELIG.includes(map) || (await magGevoelig(persoon))
}

const TE_GROOT = 'Maximaal 20 MB per document.'
/** Enkel wat stap 1 zelf uitdeelt: <medewerker>/<map>/<uuid>-<naam>. */
const eigenPad = (pad: unknown, id: string, map: string): pad is string =>
  padOnder(pad, `${id}/${map}/`) && /^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,160}$/i.test(pad.slice(`${id}/${map}/`.length))

/**
 * POST — uploaden of vervangen, in twee stappen: het bestand gaat rechtstreeks naar de
 * opslag, want Vercel weigert alles boven 4,5 MB.
 *  1. { link: true, naam, grootte, map, vervang? } → uploadlink
 *  2. { pad, naam, mime, map, vervalt_op?, verplicht?, vervang? } → bewaren
 * Vervangen houdt dezelfde rij (en dus de geschiedenis) in de map waar ze nu staat, het oude
 * bestand wordt verwijderd. Wie het document toevoegde of aanpaste, wordt bewaard.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const vervang = String(b.vervang ?? '')
    const g = await eisPersoneel(vervang ? 'aanpassen' : 'toevoegen'); if (!g.ok) return g.response
    const map = String(b.map ?? 'overig')
    if (!isDocumentMap(map)) return NextResponse.json({ error: 'Onbekende documentmap.' }, { status: 400 })
    if (!(await magMap(map, g.persoon))) return NextResponse.json({ error: 'Deze map is enkel voor bevoegde admins.' }, { status: 403 })
    const { data: p, error: pFout } = await g.admin.from('personeel').select('id').eq('id', id).maybeSingle()
    nietTeLezen(pFout)
    if (!p) return NextResponse.json({ error: 'Medewerker niet gevonden' }, { status: 404 })

    // Eerst nakijken wat er vervangen wordt, dan pas opladen: een geweigerde vraag laat zo geen los bestand achter.
    let oud: Record<string, unknown> | null = null
    if (vervang) {
      if (!isUuid(vervang)) return NextResponse.json({ error: 'Ongeldig document' }, { status: 400 })
      oud = rijOfFout(await g.admin.from('personeel_documenten').select('*').eq('id', vervang).eq('personeel_id', id).maybeSingle())
      if (!oud) return NextResponse.json({ error: 'Document niet gevonden' }, { status: 404 })
      if (!(await magMap(String(oud.map), g.persoon))) return NextResponse.json({ error: 'Deze map is enkel voor bevoegde admins.' }, { status: 403 })
    }

    if (b.link === true) {
      const g2 = Number(b.grootte)
      if (!Number.isFinite(g2) || g2 <= 0) return NextResponse.json({ error: 'Kies een bestand.' }, { status: 400 })
      if (g2 > MAX_DOCUMENT_BYTES) return NextResponse.json({ error: TE_GROOT }, { status: 413 })
      const nieuw = `${id}/${map}/${crypto.randomUUID()}-${veiligeBestandsnaam(String(b.naam ?? 'document'))}`
      const { data: l, error: lFout } = await g.admin.storage.from(BUCKET).createSignedUploadUrl(nieuw)
      if (lFout || !l?.token) throw new Error(lFout?.message ?? 'Uploadlink maken mislukt')
      return NextResponse.json({ pad: nieuw, token: l.token, bucket: BUCKET })
    }

    const pad = b.pad
    if (!eigenPad(pad, id, map)) return NextResponse.json({ error: 'Ongeldig bestand' }, { status: 400 })
    // Hoort dit bestand al bij een document, dan is het geen nieuwe upload (en mag het hieronder nooit opgeruimd worden).
    const { data: al, error: alFout } = await g.admin.from('personeel_documenten').select('id').eq('pad', pad).limit(1)
    if (alFout) throw new Error(alFout.message)
    if (al?.length) return NextResponse.json({ error: 'Dit bestand is al bewaard.' }, { status: 409 })
    const { data: blob, error: dl } = await g.admin.storage.from(BUCKET).download(pad)
    if (dl || !blob) return NextResponse.json({ error: 'Het bestand is niet opgeladen. Probeer opnieuw.' }, { status: 400 })
    if (blob.size === 0 || blob.size > MAX_DOCUMENT_BYTES) {
      await g.admin.storage.from(BUCKET).remove([pad])
      return NextResponse.json({ error: blob.size ? TE_GROOT : 'Dit bestand is leeg.' }, { status: 400 })
    }
    const file = { name: String(b.naam ?? '').trim() || 'document', type: typeof b.mime === 'string' ? b.mime.slice(0, 120) : '', size: blob.size }
    const vervaltOp = dagOf(b.vervalt_op), verplicht = b.verplicht === true

    if (vervang && oud) {
      const { data: rij, error } = await g.admin.from('personeel_documenten').update({ naam: file.name.slice(0, 200), pad, mime: file.type || null, grootte: file.size, vervalt_op: vervaltOp ?? oud.vervalt_op, gewijzigd_door: g.persoon.email, updated_at: new Date().toISOString() }).eq('id', vervang).eq('personeel_id', id).select('id').maybeSingle()
      if (error || !rij) {
        await ruimNieuwOp(g.admin, 'personeel_documenten', 'pad', vervang, pad)
        throw new Error(error?.message ?? 'Vervangen mislukt. Probeer het opnieuw.')
      }
      await g.admin.storage.from(BUCKET).remove([String(oud.pad)])
      await audit(g.admin, { personeel_id: id, entiteit: 'document', entiteit_id: vervang, actie: 'document_vervangen', oud: { naam: oud.naam, map: oud.map }, nieuw: { naam: file.name, map: oud.map }, actor_email: g.persoon.email, actor_id: g.persoon.userId })
      return NextResponse.json({ ok: true, id: vervang })
    }

    const { data, error } = await g.admin.from('personeel_documenten').insert({
      personeel_id: id, map, naam: file.name.slice(0, 200), pad, mime: file.type || null, grootte: file.size, vervalt_op: vervaltOp, verplicht,
      toegevoegd_door: g.persoon.email, gewijzigd_door: g.persoon.email,
    }).select('id').single()
    if (error) { await g.admin.storage.from(BUCKET).remove([pad]); throw new Error(error.message) }
    await audit(g.admin, { personeel_id: id, entiteit: 'document', entiteit_id: data.id, actie: 'document_toegevoegd', nieuw: { naam: file.name, map: mapLabel(map), vervalt_op: vervaltOp }, actor_email: g.persoon.email, actor_id: g.persoon.userId })
    return NextResponse.json({ ok: true, id: data.id })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** PATCH { doc, naam?, map?, vervalt_op?, verplicht? } — gegevens van een document aanpassen. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const g = await eisPersoneel('aanpassen'); if (!g.ok) return g.response
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    if (!isUuid(id) || !isUuid(b.doc)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const { data: oud, error: oudFout } = await g.admin.from('personeel_documenten').select('*').eq('id', b.doc).eq('personeel_id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud) return NextResponse.json({ error: 'Document niet gevonden' }, { status: 404 })
    const patch: Record<string, unknown> = { gewijzigd_door: g.persoon.email, updated_at: new Date().toISOString() }
    if ('naam' in b) patch.naam = tekst(b.naam, 200) ?? oud.naam
    if ('map' in b) { if (!isDocumentMap(b.map)) return NextResponse.json({ error: 'Onbekende map.' }, { status: 400 }); patch.map = b.map }
    if ('vervalt_op' in b) patch.vervalt_op = dagOf(b.vervalt_op)
    if ('verplicht' in b) patch.verplicht = b.verplicht === true
    for (const m of [String(oud.map), String(patch.map ?? oud.map)]) if (!(await magMap(m, g.persoon))) return NextResponse.json({ error: 'Deze map is enkel voor bevoegde admins.' }, { status: 403 })
    const { error: updErr } = await g.admin.from('personeel_documenten').update(patch).eq('id', oud.id)
    if (updErr) throw new Error(updErr.message)
    await audit(g.admin, { personeel_id: id, entiteit: 'document', entiteit_id: oud.id, actie: 'document_gewijzigd', oud: { naam: oud.naam, map: oud.map, vervalt_op: oud.vervalt_op, verplicht: oud.verplicht }, nieuw: patch, actor_email: g.persoon.email, actor_id: g.persoon.userId })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** DELETE ?doc=<id> — document en bestand verwijderen (volgens het recht "verwijderen"). */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const doc = req.nextUrl.searchParams.get('doc')
    if (!isUuid(id) || !isUuid(doc)) return NextResponse.json({ error: 'Ongeldig id' }, { status: 400 })
    const g = await eisPersoneel('verwijderen'); if (!g.ok) return g.response
    const { data: oud, error: oudFout } = await g.admin.from('personeel_documenten').select('*').eq('id', doc).eq('personeel_id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud) return NextResponse.json({ error: 'Document niet gevonden' }, { status: 404 })
    if (!(await magMap(String(oud.map), g.persoon))) return NextResponse.json({ error: 'Deze map is enkel voor bevoegde admins.' }, { status: 403 })
    const { error } = await g.admin.from('personeel_documenten').delete().eq('id', doc)
    if (error) throw new Error(error.message)
    await g.admin.storage.from(BUCKET).remove([String(oud.pad)])
    await audit(g.admin, { personeel_id: id, entiteit: 'document', entiteit_id: doc, actie: 'document_verwijderd', oud: { naam: oud.naam, map: oud.map }, actor_email: g.persoon.email, actor_id: g.persoon.userId })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
