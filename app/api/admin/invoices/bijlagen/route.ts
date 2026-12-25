import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { safeMessage } from '@/lib/api-error'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { veiligeBestandsnaam } from '@/lib/personeel/invoer'
import { peppolMime } from '@/lib/facturen/peppol'
import { padOnder } from '@/lib/veilig-pad'
import { nietTeLezen } from '@/lib/leesfout'

export const dynamic = 'force-dynamic'

/**
 * Bijlagen bij een facturatie-item (bestelbon, bewijs van een extra kost …).
 * Privé opslag; openen gaat via een kortlevende ondertekende link.
 *  GET ?invoice_id=  → lijst · GET ?id= → openen (redirect) · POST (in twee stappen, zie daar) · DELETE ?id=
 */

const BUCKET = 'documenten'
const MAX_BYTES = 15 * 1024 * 1024
const UUID = /^[0-9a-f-]{36}$/i

export async function GET(req: NextRequest) {
  try {
    const ik = await requireStaff()
    if (!ik) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const id = req.nextUrl.searchParams.get('id')
    if (id) {
      if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige bijlage' }, { status: 400 })
      const { data, error: leesFout } = await admin.from('invoice_bijlagen').select('pad, naam, invoice_id').eq('id', id).maybeSingle()
      nietTeLezen(leesFout)
      if (!data || !(await magRijZien(ik.id, 'invoices', data.invoice_id))) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 404 })
      const { data: url, error } = await admin.storage.from(BUCKET).createSignedUrl(String(data.pad), 300, { download: String(data.naam) })
      if (error || !url) throw new Error(error?.message ?? 'Openen mislukt')
      return NextResponse.redirect(url.signedUrl)
    }
    const inv = req.nextUrl.searchParams.get('invoice_id') ?? ''
    if (!UUID.test(inv)) return NextResponse.json({ error: 'Ongeldig item' }, { status: 400 })
    if (!(await magRijZien(ik.id, 'invoices', inv))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const { data } = await admin.from('invoice_bijlagen').select('id, naam, grootte, mime, created_by, created_at').eq('invoice_id', inv).order('created_at')
    return NextResponse.json({ bijlagen: data ?? [] })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

/** Enkel wat stap 1 zelf uitdeelt: verkoopfacturen/bijlagen/<item>/<uuid>-<naam>. Die map van de (gedeelde) bucket is enkel van deze app. */
const mapVan = (inv: string) => `verkoopfacturen/bijlagen/${inv}/`
const eigenPad = (pad: unknown, inv: string): pad is string => padOnder(pad, mapVan(inv)) && /^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,160}$/i.test(pad.slice(mapVan(inv).length))
const TE_GROOT = 'Maximaal 15 MB per bijlage.'
const RIJ = 'id, naam, grootte, mime, created_by, created_at'

/**
 * Een bijlage toevoegen, in twee stappen: het bestand gaat rechtstreeks naar de opslag, want Vercel weigert alles boven 4,5 MB.
 *  1. { link: true, invoice_id, naam, grootte } → uploadlink (en het type, want de browser kent dat van een csv of ods niet altijd)
 *  2. { invoice_id, pad, naam, mime } → bewaren. Nog eens met hetzelfde pad geeft dezelfde bijlage, nooit een tweede.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const inv = String(b.invoice_id ?? '')
    if (!UUID.test(inv)) return NextResponse.json({ error: 'Ongeldig item' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: factuur, error: factuurFout } = await admin.from('invoices').select('id').eq('id', inv).maybeSingle()
    nietTeLezen(factuurFout)
    if (!factuur || !(await magRijZien(actor.id, 'invoices', inv))) return NextResponse.json({ error: 'Item niet gevonden' }, { status: 404 })
    const naam = String(b.naam ?? '').trim().slice(0, 200) || 'bijlage'

    if (b.link === true) {
      const grootte = Number(b.grootte)
      if (!Number.isFinite(grootte) || grootte <= 0) return NextResponse.json({ error: 'Kies een bestand.' }, { status: 400 })
      if (grootte > MAX_BYTES) return NextResponse.json({ error: TE_GROOT }, { status: 413 })
      const nieuw = `${mapVan(inv)}${randomUUID()}-${veiligeBestandsnaam(naam)}`
      const { data: l, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(nieuw)
      if (error || !l?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
      return NextResponse.json({ pad: nieuw, token: l.token, bucket: BUCKET, mime: peppolMime(naam) })
    }

    const pad = b.pad
    if (!eigenPad(pad, inv)) return NextResponse.json({ error: 'Ongeldig bestand' }, { status: 400 })
    const { data: al, error: alFout } = await admin.from('invoice_bijlagen').select(RIJ).eq('pad', pad).limit(1)
    if (alFout) throw new Error(alFout.message)
    if (al?.length) return NextResponse.json({ bijlage: al[0] })
    const { data: blob, error: dl } = await admin.storage.from(BUCKET).download(pad)
    if (dl || !blob) return NextResponse.json({ error: 'Het bestand is niet opgeladen. Probeer opnieuw.' }, { status: 400 })
    if (blob.size === 0 || blob.size > MAX_BYTES) {
      await admin.storage.from(BUCKET).remove([pad])
      return NextResponse.json({ error: blob.size ? TE_GROOT : 'Dit bestand is leeg.' }, { status: 400 })
    }
    // De browser geeft voor een csv of ods soms niets of een ander type mee: het type volgt de extensie.
    const mime = peppolMime(naam) ?? (typeof b.mime === 'string' && b.mime ? b.mime.slice(0, 120) : null)
    const { data, error } = await admin.from('invoice_bijlagen').insert({ invoice_id: inv, naam, pad, grootte: blob.size, mime, created_by: actor.email ?? null }).select(RIJ).single()
    if (error) { await admin.storage.from(BUCKET).remove([pad]); throw new Error(error.message) }
    try { await admin.from('invoice_wijzigingen').insert({ invoice_id: inv, actie: 'aangepast', veld: 'bijlage', oud: null, nieuw: data.naam, actor_email: actor.email ?? null }) } catch { /* */ }
    return NextResponse.json({ bijlage: data })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!UUID.test(id)) return NextResponse.json({ error: 'Ongeldige bijlage' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: oud, error: oudFout } = await admin.from('invoice_bijlagen').select('invoice_id, pad, naam').eq('id', id).maybeSingle()
    nietTeLezen(oudFout)
    if (!oud || !(await magRijZien(actor.id, 'invoices', oud.invoice_id))) return NextResponse.json({ error: 'Bijlage niet gevonden' }, { status: 404 })
    const { error } = await admin.from('invoice_bijlagen').delete().eq('id', id)
    if (error) throw new Error(error.message)
    await admin.storage.from(BUCKET).remove([String(oud.pad)])
    try { await admin.from('invoice_wijzigingen').insert({ invoice_id: oud.invoice_id, actie: 'aangepast', veld: 'bijlage', oud: oud.naam, nieuw: null, reden: 'Bijlage verwijderd', actor_email: actor.email ?? null }) } catch { /* */ }
    const meta = requestMeta(req)
    await logAudit({ action: 'invoice.bijlage_verwijderd', entityType: 'invoice', entityId: String(oud.invoice_id), summary: `Bijlage "${oud.naam}" verwijderd`, actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'staff', ip: meta.ip, userAgent: meta.userAgent })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
