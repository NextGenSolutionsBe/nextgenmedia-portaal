import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient, insertResilient , isActiveStaff } from '@/lib/supabase/server'
import { onsZoneVan, zoneKolommen } from '@/lib/contracten/tegenhandtekening'
import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { logContractEvent } from '@/lib/contract-audit'
import { typeVanContract } from '@/lib/contracten/types'
import { kaartVoorContract } from '@/lib/opdrachten-contracten'
import { leesPipelineKeuze } from '@/lib/opdrachten-keuze'
import { controleerPipelineKeuze } from '@/lib/opdrachten-keuze-server'
import { idOf } from '@/lib/contracten/koppeling'
import { controleerKoppeling } from '@/lib/contracten/koppeling-server'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { nietTeLezen } from '@/lib/leesfout'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

export const maxDuration = 60

// POST — maak een nieuw contract op basis van een template.
// Neemt over: originele PDF, detected_fields, handtekeningzone, template_id.
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const admin = createAdminSupabaseClient()
    const b = await req.json()
    const templateId = b.template_id as string
    const client_id = (b.client_id as string) || null
    const service_slug = (b.service_slug as string) || null
    // Voor welk bedrijf (verbeterplan fase 1): verplicht, tenzij de dienst het al zegt.
    // Wie aan één bedrijf vastzit, maakt altijd een contract van dat bedrijf (anders verdwijnt het meteen uit zijn lijst).
    const bedrijf = (await vastVoor(user.id)) ?? (['nextgenmedia', 'nextgensolutions', 'algemeen'].includes(String(b.bedrijf ?? '')) ? String(b.bedrijf) : null)
    const signer_name = (b.signer_name as string)?.trim() || null
    const signer_email = (b.signer_email as string)?.trim() || null
    const expires_at = (b.expires_at as string) || null
    // Looptijd (bv. het voorstel van het verlengingsgesprek): enkel geldige datums, tot na van.
    const isDag = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    const looptijd = isDag(b.start_date) && isDag(b.end_date) && b.end_date >= b.start_date ? { start_date: b.start_date, end_date: b.end_date } : {}
    const title = (b.title as string)?.trim()
    // Elk contract heeft een type; niets meegegeven → 'Niet toegewezen'.
    const contract_type = typeVanContract(b.contract_type)

    if (!templateId) return NextResponse.json({ error: 'Template is verplicht' }, { status: 400 })
    if (!bedrijf && !service_slug) return NextResponse.json({ error: 'Kies voor welk bedrijf dit contract is: NextGenMedia of NextGenSolutions.' }, { status: 400 })
    // Pipeline (21 dec 2026): nieuwe of bestaande kaart, altijd met een klant met bedrijfsnaam, btw-nummer en adres.
    const pipelineKeuze = leesPipelineKeuze(b.pipeline_soort, b.opdracht_id)
    if (pipelineKeuze) {
      const fout = await controleerPipelineKeuze(admin, pipelineKeuze, { clientId: client_id, voor: 'contract' })
      if (fout) return NextResponse.json({ error: fout, code: 'pipeline' }, { status: 422 })
    }
    const opdrachtId = idOf(b.opdracht_id), dealId = idOf(b.ngs_deal_id)
    const koppelFout = await controleerKoppeling(admin, user.id, { clientId: client_id, opdrachtId, dealId })
    if (koppelFout) return NextResponse.json({ error: koppelFout.error, ...(koppelFout.code ? { code: koppelFout.code } : {}) }, { status: koppelFout.status })

    const { data: tpl, error: tplFout } = await admin.from('contract_templates').select('*').eq('id', templateId).maybeSingle()
    nietTeLezen(tplFout)
    if (!tpl) return NextResponse.json({ error: 'Template niet gevonden' }, { status: 404 })
    if (!tpl.pdf_path) return NextResponse.json({ error: 'Template heeft geen PDF' }, { status: 400 })

    const finalTitle = title || tpl.name || 'Contract'
    const accessToken = randomUUID()

    const { data: contract, error: contractErr } = await insertResilient(
      admin,
      'contracts',
      {
        client_id,
        title: finalTitle,
        contract_type,
        created_by: user.id,
        template_id: templateId,
        service_slug,
        bedrijf,
        // Solutions: audit, implementatie of anders (30 nov 2026); bepaalt de kaart op Projecten.
        ...(bedrijf === 'nextgensolutions' && ['audit', 'implementatie', 'anders'].includes(String(b.ngs_soort ?? '')) ? { ngs_soort: String(b.ngs_soort) } : {}),
        ...(dealId ? { ngs_deal_id: dealId } : {}),
        status: 'draft',
        signer_name,
        signer_email,
        expires_at,
        ...looptijd,
        detected_fields: Array.isArray(tpl.detected_fields) ? tpl.detected_fields : [],
        sig_page: tpl.sig_page ?? 1,
        sig_x_pct: tpl.sig_x_pct ?? 5,
        sig_y_pct: tpl.sig_y_pct ?? 25,
        sig_width: tpl.sig_width ?? 200,
        sig_height: tpl.sig_height ?? 60,
        // Zone voor onze handtekening: die van de template, anders gespiegeld naast de klant.
        ...zoneKolommen(onsZoneVan(tpl)),
        access_token: accessToken,
      },
      { required: ['title', 'access_token'] },
    )
    if (contractErr || !contract) throw new Error(contractErr?.message ?? 'Aanmaken mislukt')
    const contractId = contract.id as string

    // Kopieer de template-PDF naar het contractpad (origineel blijft ongewijzigd).
    const { data: file, error: dlErr } = await admin.storage.from('contracts').download(tpl.pdf_path)
    if (dlErr || !file) {
      await admin.from('contracts').delete().eq('id', contractId)
      throw new Error('Template-PDF kon niet gekopieerd worden')
    }
    const pdfPath = `${client_id || 'algemeen'}/${contractId}.pdf`
    const { error: upErr } = await admin.storage
      .from('contracts')
      .upload(pdfPath, Buffer.from(await file.arrayBuffer()), { contentType: 'application/pdf', upsert: true })
    if (upErr) {
      await admin.from('contracts').delete().eq('id', contractId)
      throw new Error(`PDF kopiëren mislukt: ${upErr.message}`)
    }
    const { error: padErr } = await admin.from('contracts').update({ pdf_path: pdfPath }).eq('id', contractId)
    if (padErr) {
      await admin.from('contracts').delete().eq('id', contractId)
      throw new Error('De PDF kon niet bij het contract bewaard worden. Er is niets aangemaakt, probeer het opnieuw.')
    }

    await logContractEvent(admin, contractId, 'created_from_template', {
      actor: user.email ?? user.id, meta: { template_id: templateId, template_name: tpl.name },
    })

    try {
      revalidatePath('/admin/contracts')
      if (client_id) revalidatePath(`/admin/clients/${client_id}`)
      revalidatePath('/portal/contracts')
    } catch { }

    // Projecten: een contract opmaken zet meteen een kaart in "Contract verstuurd".
    if (dealId) {
      // Voorstel voor een deal van NextGenSolutions: een regel in de tijdlijn van de deal.
      await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst: `Voorstel opgemaakt: ${finalTitle}`, soort: 'systeem', door: user.email ?? null }).then(() => null, () => null)
    }
    // Mislukt dat, dan één nieuwe poging: het vangnet maakt later wel een kaart, maar kent de gekozen kaart en persoon niet.
    const kaart = () => kaartVoorContract(admin, contractId, { opdrachtId, verantwoordelijke: typeof b.verantwoordelijke === 'string' ? b.verantwoordelijke : null, nieuweKaart: pipelineKeuze?.soort === 'nieuw' })
    await kaart().catch(async () => { await new Promise((r) => setTimeout(r, 1500)); return kaart() }).catch((e) => console.warn('[contracts] kaart voor contract:', e instanceof Error ? e.message : e))
    return NextResponse.json({ id: contractId })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
