import { safeMessage } from '@/lib/api-error'
import { waitUntil } from '@vercel/functions'
import { planNaOndertekening } from '@/lib/facturatie/contract-plan-server'
import { MAX_UPLOAD_MB, fileTooBig } from '@/lib/upload'
import { haalOpgeladenPdf, isOpgeladenPad, ruimOpgeladenOp, waaromNietTeTekenen } from '@/lib/contracten/pdf-opgeladen-server'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient, insertResilient , isActiveStaff } from '@/lib/supabase/server'
import { randomUUID } from 'crypto'
import { revalidatePath } from 'next/cache'
import { logContractEvent } from '@/lib/contract-audit'
import { naOndertekening } from '@/lib/contract-archief'
import { typeVanContract } from '@/lib/contracten/types'
import { kaartVoorContract } from '@/lib/opdrachten-contracten'
import { leesPipelineKeuze } from '@/lib/opdrachten-keuze'
import { controleerPipelineKeuze } from '@/lib/opdrachten-keuze-server'
import { idOf } from '@/lib/contracten/koppeling'
import { controleerKoppeling } from '@/lib/contracten/koppeling-server'
import { vastVoor } from '@/lib/bedrijven/afscherming-server'
import { dagBrussel } from '@/lib/personeel/tijd'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'
// Na het tekenen plant de app de facturen (pdf lezen) via waitUntil.
export const maxDuration = 120

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const admin = createAdminSupabaseClient()
    const formData = await req.formData()
    const pdf = formData.get('pdf') as File | null
    // Of rechtstreeks opgeladen in de opslag (tot 10 MB, lib/contracten/pdf-opladen.ts).
    const pdfPad = isOpgeladenPad(formData.get('pdf_pad')) ? String(formData.get('pdf_pad')) : null
    const client_id = formData.get('client_id') as string
    const title = formData.get('title') as string
    // Elk contract heeft een type; niets gekozen → 'Niet toegewezen'.
    const contract_type = typeVanContract(formData.get('contract_type'))
    const duration_type = (formData.get('duration_type') as string | null) || null
    const service_slug = formData.get('service_slug') as string | null
    // Voor welk bedrijf (verbeterplan fase 1). Zonder dienst is het verplicht; met een dienst volgt het eruit.
    const bedrijfIn = String(formData.get('bedrijf') ?? '')
    // Wie aan één bedrijf vastzit, maakt altijd een contract van dat bedrijf (anders verdwijnt het meteen uit zijn lijst).
    const bedrijf = (await vastVoor(user.id)) ?? (['nextgenmedia', 'nextgensolutions', 'algemeen'].includes(bedrijfIn) ? bedrijfIn : null)
    const signer_name = formData.get('signer_name') as string | null
    const signer_email = formData.get('signer_email') as string | null

    // "Already signed" path — for existing clients whose contract is signed offline
    const alreadySigned = formData.get('already_signed') === 'true'
    // Contract van de klant of een andere partij (3 dec 2026): enkel wij tekenen in de app, geen tekenlink.
    const enkelOns = formData.get('enkel_ons') === 'true'
    const signedAt = formData.get('signed_at') as string | null
    const startMonth = formData.get('start_month') as string | null   // YYYY-MM
    const durationMonths = formData.get('duration_months') as string | null

    // client_id is OPTIONEEL: een contract mag zonder klant bestaan (publieke
    // tekenlink / intern). Enkel een PDF en titel zijn verplicht.
    if ((!pdf && !pdfPad) || !title) {
      return NextResponse.json({ error: 'PDF en titel zijn verplicht' }, { status: 400 })
    }
    if (!bedrijf && !service_slug) {
      return NextResponse.json({ error: 'Kies voor welk bedrijf dit contract is: NextGenMedia of NextGenSolutions.' }, { status: 400 })
    }
    const opdrachtId = idOf(formData.get('opdracht_id'))
    const koppelFout = await controleerKoppeling(admin, user.id, { clientId: client_id || null, opdrachtId })
    if (koppelFout) return NextResponse.json({ error: koppelFout.error, ...(koppelFout.code ? { code: koppelFout.code } : {}) }, { status: koppelFout.status })
    // Zelfde grens als het formulier (lib/upload.ts) — maar hier afgedwongen,
    // want een browsercontrole is te omzeilen. Boven ~4,5 MB zou Vercel het
    // verzoek sowieso kaal weigeren; zo blijft de melding altijd de onze.
    // Pipeline (21 dec 2026): nieuwe of bestaande kaart, altijd met een klant met bedrijfsnaam, btw-nummer en adres.
    const pipelineKeuze = leesPipelineKeuze(formData.get('pipeline_soort'), formData.get('opdracht_id'))
    if (pipelineKeuze) {
      const fout = await controleerPipelineKeuze(admin, pipelineKeuze, { clientId: client_id || null, voor: 'contract' })
      if (fout) return NextResponse.json({ error: fout, code: 'pipeline' }, { status: 422 })
    }
    if (pdf && fileTooBig(pdf)) {
      return NextResponse.json({ error: `PDF te groot — max ${MAX_UPLOAD_MB} MB. Comprimeer het bestand (bv. "Opslaan als PDF met verkleind formaat") en probeer opnieuw.` }, { status: 413 })
    }

    // De pdf zelf: uit het formulier (klein) of uit de opslag (rechtstreeks opgeladen, tot 10 MB).
    const pdfBytes = pdfPad ? await haalOpgeladenPdf(admin, pdfPad) : new Uint8Array(await pdf!.arrayBuffer())
    // Tekent de klant via de link of tekenen wij nog, dan moet er een handtekening op de pdf kunnen: nu zeggen, niet pas bij het tekenen.
    if (!alreadySigned || enkelOns) {
      const nietTekenbaar = await waaromNietTeTekenen(pdfBytes)
      if (nietTekenbaar) return NextResponse.json({ error: nietTekenbaar }, { status: 400 })
    }

    // Aantal maanden afleiden uit het contractduur-type (eenmalig/onbepaald = geen einddatum).
    const PRESET_MONTHS: Record<string, number> = { maandelijks: 1, '3m': 3, '6m': 6, '12m': 12 }
    const months = duration_type === 'aangepast'
      ? parseInt(durationMonths ?? '0', 10)
      : (PRESET_MONTHS[duration_type ?? ''] ?? 0)

    // Derive start/end dates. Eenmalig/onbepaalde duur → geen verplichte looptijd.
    let startDate: string | null = null
    let endDate: string | null = null
    if (duration_type !== 'eenmalig' && startMonth) {
      startDate = `${startMonth.slice(0, 7)}-01`
      if (months > 0) {
        const d = new Date(startDate + 'T00:00:00Z')
        d.setUTCMonth(d.getUTCMonth() + months)
        endDate = d.toISOString().slice(0, 10)
      }
    }

    // Create contract record first to get the ID.
    // insertResilient drops any column the live schema lacks (e.g. start_date /
    // end_date on older contracts tables) and retries.
    const accessToken = randomUUID()
    const { data: contract, error: contractErr } = await insertResilient(
      admin,
      'contracts',
      {
        client_id: client_id || null,
        title,
        contract_type,
        duration_type,
        created_by: user.id,
        service_slug: service_slug || null,
        bedrijf,
        // Solutions: audit, implementatie of anders (30 nov 2026); bepaalt de kaart op Projecten.
        ...(bedrijf === 'nextgensolutions' && ['audit', 'implementatie', 'anders'].includes(String(formData.get('ngs_soort') ?? '')) ? { ngs_soort: String(formData.get('ngs_soort')) } : {}),
        status: alreadySigned ? 'signed' : 'draft',
        signer_name: signer_name || null,
        signer_email: signer_email || null,
        signed_at: alreadySigned ? (signedAt || dagBrussel(new Date())) : null,
        start_date: startDate,
        end_date: endDate,
        access_token: accessToken,
        ...(enkelOns ? { enkel_ons: true } : {}),
      },
      { required: ['client_id', 'title', 'access_token', ...(enkelOns ? ['enkel_ons'] : [])] },
    )

    if (contractErr || !contract) throw new Error(contractErr?.message ?? 'Aanmaken mislukt')
    const contractId = contract.id as string

    // Upload PDF
    const pdfPath = `${client_id || 'algemeen'}/${contractId}.pdf`
    const { error: uploadErr } = await admin.storage
      .from('contracts')
      .upload(pdfPath, Buffer.from(pdfBytes), {
        contentType: 'application/pdf',
        upsert: true,
      })

    if (uploadErr) {
      // Clean up contract if upload fails
      await admin.from('contracts').delete().eq('id', contractId)
      throw new Error(`PDF upload mislukt: ${uploadErr.message}`)
    }

    // Zonder het pad van haar pdf bestaat het contract maar half: dan ook opruimen, het opgeladen bestand blijft staan voor een nieuwe poging.
    const { error: padErr } = await admin.from('contracts').update({ pdf_path: pdfPath }).eq('id', contractId)
    if (padErr) {
      await admin.from('contracts').delete().eq('id', contractId)
      throw new Error('De PDF kon niet bij het contract bewaard worden. Er is niets aangemaakt, probeer het opnieuw.')
    }
    if (pdfPad) await ruimOpgeladenOp(admin, pdfPad)

    // For an already-signed upload, the uploaded PDF IS the signed document, so
    // store it as signed_pdf_path too (client + admin can download it directly).
    if (alreadySigned) {
      // Separate update so a missing signed_pdf_path column doesn't block pdf_path.
      try { await admin.from('contracts').update({ signed_pdf_path: pdfPath }).eq('id', contractId) } catch { }
      // Ook een opgeladen getekend contract gaat het archief in, met melding.
      await naOndertekening(admin, contractId, 'upload_getekend', null, user.email ?? null)
      waitUntil(planNaOndertekening(admin, contractId, user.email ?? null))
    }

    await logContractEvent(admin, contractId, 'uploaded', { actor: user.email ?? user.id, meta: { title, ...(enkelOns ? { enkel_ons: true } : {}) } })

    // Invalidate caches so new contract appears in lists immediately
    try {
      revalidatePath('/admin/contracts')
      revalidatePath(`/admin/clients/${client_id}`)
      revalidatePath('/portal/contracts')
      revalidatePath('/portal')
    } catch { }

    // Projecten: een contract opmaken zet meteen een kaart in "Contract verstuurd".
    // Mislukt dat, dan één nieuwe poging: het vangnet maakt later wel een kaart, maar kent de gekozen kaart en persoon niet.
    const kaart = () => kaartVoorContract(admin, contractId, { opdrachtId, verantwoordelijke: String(formData.get('verantwoordelijke') ?? '') || null, nieuweKaart: pipelineKeuze?.soort === 'nieuw' })
    await kaart().catch(async () => { await new Promise((r) => setTimeout(r, 1500)); return kaart() }).catch((e) => console.warn('[contracts] kaart voor contract:', e instanceof Error ? e.message : e))
    return NextResponse.json({ id: contractId })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
