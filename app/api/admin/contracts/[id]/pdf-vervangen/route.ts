import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { PDFDocument } from 'pdf-lib'
import { createClient, createAdminSupabaseClient, isActiveStaff } from '@/lib/supabase/server'
import { magRijZien } from '@/lib/bedrijven/afscherming-server'
import { safeMessage } from '@/lib/api-error'
import { stopBijLeesfout } from '@/lib/leesfout'
import { canonicalStatus } from '@/lib/contract-status'
import { logContractEvent } from '@/lib/contract-audit'
import { isOpgeladenPad, haalOpgeladenPdf, ruimOpgeladenOp, PDF_BEVEILIGD } from '@/lib/contracten/pdf-opgeladen-server'
import { lijnAnalyseUit } from '@/lib/contracten/velden-uitlijnen-server'
import type { VeldIn, ZoneIn } from '@/lib/contracten/velden-uitlijnen'
import { isVeldenKeuze, nieuwPdfPad, veldenPassen, vervangRegel, waaromNietVervangen } from '@/lib/contracten/pdf-vervangen'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST { pdf_pad, velden: 'behouden' | 'opnieuw' } — de pdf van een contract vervangen
 * (30 nov 2026), zolang de klant niet tekende. De nieuwe pdf komt op een eigen pad, de
 * oude blijft staan. Tekenlink, klant, facturen en projectkaart blijven hetzelfde; de
 * klant ziet via dezelfde link meteen de nieuwe versie (er vertrekt geen mail).
 * Velden behouden = dezelfde velden en handtekeningzone, opnieuw op de lijnen van de
 * nieuwe pdf gezet; opnieuw = alles opnieuw laten zoeken (VeldenZoeken op de pagina).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (!(await magRijZien(user.id, 'contracts', id))) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })

    const b = (await req.json().catch(() => ({}))) as { pdf_pad?: unknown; velden?: unknown }
    if (!isOpgeladenPad(b.pdf_pad)) return NextResponse.json({ error: 'Kies eerst de nieuwe PDF.' }, { status: 400 })
    const keuze = isVeldenKeuze(b.velden) ? b.velden : 'behouden'

    const admin = createAdminSupabaseClient()
    const [{ data: contract, error: contractFout }, { count, error: tekenFout }] = await Promise.all([
      admin.from('contracts').select('*').eq('id', id).maybeSingle(),
      admin.from('contract_signatures').select('id', { count: 'exact', head: true }).eq('contract_id', id),
    ])
    stopBijLeesfout({ error: contractFout }, { error: tekenFout }) // een telling die mislukt, is geen "nog niet getekend"
    if (!contract) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 404 })
    const blok = waaromNietVervangen({ status: canonicalStatus(contract.status), handtekeningen: count ?? 0, tegengetekend: !!contract.tegengetekend_op })
    if (blok) return NextResponse.json({ error: blok }, { status: 409 })

    const bytes = await haalOpgeladenPdf(admin, b.pdf_pad)
    let paginas = 0
    let beveiligd = false
    try { const doc = await PDFDocument.load(bytes, { ignoreEncryption: true }); paginas = doc.getPageCount(); beveiligd = doc.isEncrypted } catch { /* hieronder */ }
    if (!paginas) return NextResponse.json({ error: 'Deze PDF kunnen we niet openen. Sla hem opnieuw op als PDF en probeer nog eens.' }, { status: 400 })
    // Tekenen enkel wij, dan mag de pdf beveiligd zijn; via de tekenlink kan er dan geen handtekening op.
    if (beveiligd && contract.enkel_ons !== true) return NextResponse.json({ error: PDF_BEVEILIGD }, { status: 400 })

    // De nieuwe versie op een eigen pad: de vorige pdf blijft bewaard.
    const nieuwPad = nieuwPdfPad(contract.client_id, id, new Date())
    const { error: upErr } = await admin.storage.from('contracts').upload(nieuwPad, Buffer.from(bytes), { contentType: 'application/pdf', upsert: false })
    if (upErr) throw new Error(`PDF opslaan mislukt: ${upErr.message}`)

    const velden = (Array.isArray(contract.detected_fields) ? contract.detected_fields : []) as VeldIn[]
    const zone: ZoneIn | null = contract.sig_page ? { page: Number(contract.sig_page), x: Number(contract.sig_x_pct ?? 5), y: Number(contract.sig_y_pct ?? 25), width: Number(contract.sig_width ?? 200), height: Number(contract.sig_height ?? 60) } : null
    const passen = veldenPassen(velden, [contract.sig_page, contract.ons_sig_page], paginas)
    const terugval = keuze === 'behouden' && !passen
    const patch: Record<string, unknown> = { pdf_path: nieuwPad, updated_at: new Date().toISOString() }
    let aantal = 0
    if (keuze === 'behouden' && passen) {
      // Dezelfde velden, opnieuw op de lijnen en in de kaders van de nieuwe pdf.
      const r = await lijnAnalyseUit(bytes, { fields: velden, signature: zone })
      patch.detected_fields = r.fields
      aantal = r.fields.length
      if (r.signature) Object.assign(patch, { sig_page: r.signature.page, sig_x_pct: Math.max(0, Math.min(95, r.signature.x)), sig_y_pct: Math.max(0, Math.min(95, r.signature.y)), sig_width: r.signature.width, sig_height: r.signature.height })
    } else {
      // Opnieuw zoeken: velden leeg en de zones terug op de beginstand, VeldenZoeken doet de rest.
      Object.assign(patch, { detected_fields: [], sig_page: 1, sig_x_pct: 5, sig_y_pct: 25, sig_width: 200, sig_height: 60, ons_sig_page: null, ons_sig_x_pct: null, ons_sig_y_pct: null, ons_sig_width: null, ons_sig_height: null })
    }

    // Veerkrachtig: ontbrekende kolommen vallen weg (vóór een migratie).
    // Voorwaardelijk: tekende de klant (of wij) intussen de vorige pdf, dan verandert er niets meer aan het contract.
    const p: Record<string, unknown> = { ...patch }
    for (let i = 0; i < 14; i++) {
      const { data: gelukt, error } = await admin.from('contracts').update(p).eq('id', id).not('status', 'in', '(signed,getekend)').is('tegengetekend_op', null).select('id')
      if (!error && !(gelukt ?? []).length) {
        await admin.storage.from('contracts').remove([nieuwPad]).catch(() => null)
        return NextResponse.json({ error: 'Dit contract werd net getekend. Een getekend contract vervang je niet; maak een nieuw contract.' }, { status: 409 })
      }
      if (!error) break
      const col = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
      if (col && col in p && col !== 'pdf_path') { delete p[col]; continue }
      await admin.storage.from('contracts').remove([nieuwPad]).catch(() => null)
      throw new Error(error.message)
    }
    await ruimOpgeladenOp(admin, b.pdf_pad)

    const regel = vervangRegel(keuze, aantal, terugval)
    await logContractEvent(admin, id, 'pdf_vervangen', { actor: user.email ?? user.id, meta: { oud: contract.pdf_path ?? null, nieuw: nieuwPad, velden: terugval ? 'opnieuw' : keuze, paginas, regel } })
    try { revalidatePath(`/admin/contracts/${id}`); revalidatePath('/admin/contracts') } catch { /* niet erg */ }
    return NextResponse.json({ ok: true, velden: terugval ? 'opnieuw' : keuze, terugval, aantal, regel })
  } catch (e) {
    return NextResponse.json({ error: safeMessage(e, 'PDF vervangen mislukt') }, { status: 400 })
  }
}
