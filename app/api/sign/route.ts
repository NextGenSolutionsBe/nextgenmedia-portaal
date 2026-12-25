import { safeMessage } from '@/lib/api-error'
import { rijOfFout } from '@/lib/leesfout'
import { isOnsVeld } from '@/lib/contracten/ons-velden'
import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { revalidatePath } from 'next/cache'
import { logContractEvent } from '@/lib/contract-audit'
import { isNietDoorgegaan } from '@/lib/contract-status'
import { resolvePortalSession, canAccessContract } from '@/lib/portal-auth'
import { FIELD_FONT_PT, baselineFromTopPct } from '@/lib/contract-render'
import { rechtop } from '@/lib/pdf-rechtop'
import { naOndertekening } from '@/lib/contract-archief'
import { controleerAkkoord, akkoordDetails, PRIVACY_VERSIE, eigenVoorwaardenVoor, zelfdeVersie } from '@/lib/voorwaarden'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { baseUrl } from '@/lib/email'
import { waitUntil } from '@vercel/functions'
import { planNaOndertekening } from '@/lib/facturatie/contract-plan-server'
import { maakTegentekenTaak } from '@/lib/contracten/tegenhandtekening-server'
import { leesHandtekening } from '@/lib/contracten/tegenhandtekening'
import { isBeveiligdePdf } from '@/lib/contracten/pdf-opgeladen-server'
import { documentVersie, eenRegel, klantWaarden, ondertekenaarVan, tekstVoorFont } from '@/lib/contracten/tekenlink'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { dagBrussel } from '@/lib/personeel/tijd'

export const maxDuration = 120

// Tekenen wijzigt een contract enkel zolang het nog open staat: niet als iemand het net tekende, annuleerde of verving.
const NIET_MEER_TE_TEKENEN = '(signed,getekend,cancelled,canceled,geannuleerd,declined,niet_geaccepteerd,replaced,vervangen)'

async function postMetAkkoord(req: NextRequest) {
  try {
    const {
      token,
      contract_id,
      signer_name: ingevuldeNaam,   // enkel gebruikt als wij de naam zelf niet kennen
      signer_email: ingevuldeEmail, // idem
      signer_phone,
      signer_address,
      signer_vat,
      signature_data_url,
      field_values, // optioneel: { [label]: waarde } voor AI-gedetecteerde velden
      akkoord_voorwaarden, // verplicht: algemene voorwaarden (ook voor toekomstige opdrachten)
      akkoord_privacy,     // verplicht: privacyverklaring
      voorwaarden_versie,  // de versie van de eigen voorwaarden die de ondertekenaar zag (leeg = die van NextGenMedia)
      document_versie,     // de pdf die de ondertekenaar zag (ontbreekt bij pagina's van vóór deze controle)
    } = await req.json()

    if (!token || !contract_id) {
      return NextResponse.json({ error: 'Verplichte velden ontbreken' }, { status: 400 })
    }

    const admin = createAdminSupabaseClient()

    // Verify token and contract status
    // Use select('*') so sign works even before field-detection migration has run
    // Lukt het lezen niet, dan "probeer het opnieuw" en geen "niet gevonden": de link klopt dan gewoon.
    const contract = rijOfFout(await admin
      .from('contracts')
      .select('*')
      .eq('id', contract_id)
      .eq('access_token', token)
      .maybeSingle())

    if (!contract) return NextResponse.json({ error: 'Contract niet gevonden' }, { status: 404 })
    if (contract.status === 'signed' || contract.status === 'getekend') return NextResponse.json({ error: 'Contract is al ondertekend' }, { status: 400 })
    if (isNietDoorgegaan(contract.status)) return NextResponse.json({ error: 'Dit contract is niet meer geldig. Neem contact op met NextGenMedia.' }, { status: 400 })
    // Contract van de klant of een andere partij: enkel wij tekenen in de app, nooit via deze link.
    if (contract.enkel_ons === true) return NextResponse.json({ error: 'Dit contract wordt niet via deze link ondertekend. Neem contact op met NextGenMedia.' }, { status: 409 })

    // Subaccount-bescherming: een ingelogde portaalgebruiker van DEZELFDE klant
    // mag enkel tekenen met contracts.sign. Externe ontvangers (geen sessie of
    // andere klant) gebruiken de publieke tekenlink en worden niet geblokkeerd.
    const portalSession = await resolvePortalSession()
    if (portalSession && contract.client_id === portalSession.clientId && !canAccessContract(portalSession, contract, 'sign')) {
      return NextResponse.json({ error: 'Je hebt geen toestemming om dit contract te ondertekenen.' }, { status: 403 })
    }
    // Vervaldatum: verlopen tekenlink mag niet meer ondertekend worden.
    if (contract.expires_at && String(contract.expires_at).slice(0, 10) < dagBrussel(new Date())) {
      // Bewust niet stil: deze update faalde eerder op een te enge
      // CHECK-constraint. Het antwoord aan de ondertekenaar blijft hetzelfde.
      // Voorwaardelijk: tekende of annuleerde iemand het net, dan blijft dat staan.
      const { error: expErr } = await admin.from('contracts').update({ status: 'expired' }).eq('id', contract_id).eq('status', contract.status)
      if (expErr) console.error('[sign] status → expired mislukt:', expErr.message)
      return NextResponse.json({ error: 'Deze tekenlink is verlopen.' }, { status: 410 })
    }

    // Algemene voorwaarden en privacyverklaring: zonder beide vinkjes wordt er niets getekend.
    const akkoord = controleerAkkoord({ akkoord_voorwaarden, akkoord_privacy })
    if (!akkoord.ok) return NextResponse.json({ error: akkoord.fout }, { status: 400 })
    // Eigen voorwaarden (Instellingen → Werking → Juridische teksten): de ondertekenaar moet de versie gezien hebben die nu geldt.
    const kentTekenaar = !!eenRegel(contract.signer_name) && !!eenRegel(contract.signer_email)
    const [juridisch, klantRij] = await Promise.all([
      leesInstellingen().then((i) => i.werking.juridisch).catch(() => null),
      !kentTekenaar && contract.client_id
        ? admin.from('clients').select('company_name, contact_name, email').eq('id', contract.client_id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    const klant = rijOfFout(klantRij) // niet te lezen = niet tekenen: anders telt wat er ingevuld werd in plaats van de naam die we kennen
    const eigenVoorwaarden = juridisch ? eigenVoorwaardenVoor((contract as { bedrijf?: string | null }).bedrijf, juridisch) : null
    if (!zelfdeVersie(eigenVoorwaarden, voorwaarden_versie)) return NextResponse.json({ error: 'De algemene voorwaarden werden net aangepast. Herlaad de pagina en lees ze opnieuw.' }, { status: 409 })
    // De pdf kan vervangen zijn terwijl de tekenpagina open stond: nooit tekenen op een document dat niemand las.
    if (typeof document_versie === 'string' && document_versie !== documentVersie(contract.pdf_path)) return NextResponse.json({ error: 'Het contract werd aangepast. Herlaad de pagina en lees het opnieuw.' }, { status: 409 })

    // Zonder document valt er niets te tekenen.
    if (!contract.pdf_path) return NextResponse.json({ error: 'Het document ontbreekt. Neem contact op met NextGenMedia.' }, { status: 409 })

    // Wat het formulier afdwingt, controleert de server ook: wie tekent, de verplichte velden en de handtekening.
    const tekenaar = ondertekenaarVan(contract, klant, { naam: ingevuldeNaam, email: ingevuldeEmail })
    if (!tekenaar.ok) return NextResponse.json({ error: tekenaar.fout }, { status: 400 })
    const { naam: signer_name, email: signer_email } = tekenaar
    const ingevuld = klantWaarden(contract.detected_fields, field_values)
    if (!ingevuld.ok) return NextResponse.json({ error: ingevuld.fout }, { status: 400 })
    const hand = leesHandtekening(signature_data_url)
    if (!hand.ok) return NextResponse.json({ error: hand.fout }, { status: 400 })

    const signedAt = new Date().toISOString()
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      ?? req.headers.get('x-real-ip')
      ?? null
    const userAgent = req.headers.get('user-agent') ?? null

    let signedPdfPath: string | null = null

    // ── Stamp signature onto PDF ──────────────────────────────────────────────
    if (contract.pdf_path && hand?.ok) {
      try {
        // 1. Download original PDF from Supabase Storage
        const { data: fileData, error: dlErr } = await admin.storage
          .from('contracts')
          .download(contract.pdf_path)
        if (dlErr || !fileData) throw new Error(`pdf niet gevonden: ${dlErr?.message ?? contract.pdf_path}`)

        const pdfBytes = await fileData.arrayBuffer()
        const pdfDoc = await PDFDocument.load(pdfBytes)
        const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica)
        const pages = pdfDoc.getPages()

        // ── 1b. Stamp AI-gedetecteerde invulvelden op hun positie ──────────────
        const fields = Array.isArray(contract.detected_fields) ? contract.detected_fields : []
        const values: Record<string, unknown> = ingevuld.waarden
        for (const f of fields as Array<Record<string, unknown>>) {
          // Onze velden (wie = 'ons') vullen wij in bij het tegentekenen, nooit de klant.
          if (String(f.type) === 'signature' || isOnsVeld(f)) continue
          const raw = values[String(f.label)]
          if (raw === undefined || raw === null || String(raw) === '') continue
          const text = String(f.type) === 'checkbox' ? (raw ? 'X' : '') : String(raw)
          if (!text) continue
          const pIdx = Math.max(0, Math.min(pages.length - 1, (Number(f.page_number) || 1) - 1))
          const fp = rechtop(pages[pIdx])
          const { width: fw, height: fh } = fp.getSize()
          // Exact dezelfde positionering als de editor (geen benadering): x vanaf
          // links, baseline afgeleid van de top-positie via de echte paginahoogte.
          const fx = (Number(f.x) || 0) / 100 * fw
          const fy = baselineFromTopPct(Number(f.y) || 0, fh)
          fp.drawText(tekstVoorFont(helvetica, text).slice(0, 200), { x: fx, y: fy, size: FIELD_FONT_PT, font: helvetica, color: rgb(0.1, 0.1, 0.1) })
        }

        // 2. Embed the signature PNG image
        const sigBuffer = Buffer.from(hand.base64, 'base64')
        const sigImage = await pdfDoc.embedPng(sigBuffer)

        // 3. Determine target page (1-indexed, default to last page)
        const sigPageIdx = Math.max(0, Math.min(pages.length - 1, (contract.sig_page ?? pages.length) - 1))
        const page = rechtop(pages[sigPageIdx])
        const { width: pageW, height: pageH } = page.getSize()

        // 4. Convert percentage positions → PDF points (PDF origin = bottom-left)
        const xPct = contract.sig_x_pct ?? 5
        const yPct = contract.sig_y_pct ?? 25
        const sigW = contract.sig_width ?? 200
        const sigH = contract.sig_height ?? 60

        const pdfX = (xPct / 100) * pageW
        // PDF y-axis is inverted: y=0 is bottom; we position from top
        const pdfY = pageH - (yPct / 100) * pageH - sigH

        // 5. Draw signature image
        page.drawImage(sigImage, { x: pdfX, y: pdfY, width: sigW, height: sigH })

        // 6. Add text annotation below signature
        // De Belgische dag, zoals op het certificaat: wie om half één 's nachts tekent, tekent die dag en niet de dag ervoor.
        const signedDate = new Date(signedAt).toLocaleDateString('nl-BE', {
          day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels',
        })
        const annotText = `Ondertekend door ${signer_name} · ${signedDate}${ip ? ` · IP: ${ip}` : ''}`
        page.drawText(tekstVoorFont(helvetica, annotText), {
          x: pdfX,
          y: pdfY - 12,
          size: 7,
          font: helvetica,
          color: rgb(0.4, 0.4, 0.4),
          maxWidth: sigW + 100,
        })

        // 7. Save signed PDF
        const signedPdfBytes = await pdfDoc.save()
        // Eigen bestandsnaam per poging: tekenen er twee tegelijk, dan overschrijft de tweede nooit het bestand van de eerste.
        const signedPath = `signed/${contract_id}-${Date.now()}-${randomUUID().slice(0, 8)}.pdf`
        const { error: upErr } = await admin.storage
          .from('contracts')
          .upload(signedPath, Buffer.from(signedPdfBytes), {
            contentType: 'application/pdf',
            upsert: false,
          })
        if (upErr) throw new Error(`bewaren mislukt: ${upErr.message}`)
        signedPdfPath = signedPath
      } catch (pdfErr) {
        // De handtekening staat nergens anders: zonder getekende pdf is er niets getekend.
        console.error(`[sign] PDF stamping error (contract ${contract_id}):`, pdfErr)
        // Opnieuw proberen helpt niet bij een beveiligde pdf.
        if (isBeveiligdePdf(pdfErr)) return NextResponse.json({ error: 'Op deze PDF kan geen handtekening geplaatst worden. Er is nog niets ondertekend. Neem contact op met NextGenMedia.' }, { status: 409 })
        return NextResponse.json({ error: 'Uw handtekening kon niet op het contract geplaatst worden. Er is nog niets ondertekend. Probeer opnieuw of neem contact op met NextGenMedia.' }, { status: 500 })
      }
    }

    // ── Update contract — CRITICAL OPERATION ──────────────────────────────────
    // Voorwaardelijk en als eerste: tekenen er twee tegelijk (twee tabbladen), dan
    // telt er één en laat de andere niets na. Ook niet als de pdf net vervangen werd.
    const getekend = { status: 'signed', signer_name, signer_email, signed_at: signedAt }
    const zetGetekend = (rij: Record<string, unknown>) => {
      const q = admin.from('contracts').update(rij).eq('id', contract_id).not('status', 'in', NIET_MEER_TE_TEKENEN)
      return (contract.pdf_path ? q.eq('pdf_path', contract.pdf_path) : q).select('id')
    }
    let { data: gelukt, error: updateErr } = await zetGetekend({ ...getekend, ...(signedPdfPath ? { signed_pdf_path: signedPdfPath } : {}) })
    // Fallback: if signed_pdf_path column is missing, retry the critical fields only
    if (updateErr && signedPdfPath && /signed_pdf_path|could not find|column/i.test(updateErr.message)) {
      ({ data: gelukt, error: updateErr } = await zetGetekend(getekend))
    }
    // Viel enkel het antwoord weg, dan staat deze poging er toch (te herkennen aan haar eigen pdf) en gaat alles gewoon
    // verder: anders krijgt het contract nooit zijn bewijs. Staat ze er nog niet: even wachten en nog één keer kijken.
    for (let keer = 0; updateErr && signedPdfPath && keer < 2; keer++) {
      if (keer) await new Promise((r) => setTimeout(r, 1500))
      const { data: eigen } = await admin.from('contracts').select('id').eq('id', contract_id).eq('status', 'signed').eq('signed_pdf_path', signedPdfPath)
      if (eigen?.length) { gelukt = eigen; updateErr = null }
    }
    if (updateErr) {
      // Het bestand blijft staan: bij een weggevallen antwoord kan de databank het toch bewaard hebben.
      console.error('[sign] CRITICAL: contract status update failed:', updateErr.message)
      throw new Error(`Ondertekenen is niet gelukt: ${updateErr.message}`)
    }
    if (!(gelukt ?? []).length) {
      if (signedPdfPath) await admin.storage.from('contracts').remove([signedPdfPath]).catch(() => null)
      return NextResponse.json({ error: 'Dit contract werd net ondertekend of aangepast. Herlaad de pagina.' }, { status: 409 })
    }

    // ── Insert signature record — best effort ─────────────────────────────────
    // Met het akkoord op de algemene voorwaarden en de privacyverklaring (tekst,
    // link, versie, tijdstip) als bewijs. Vóór de migratie: zonder die kolommen.
    let bewijs: Record<string, unknown> | null = null
    try {
      const sigRij = {
        contract_id,
        signer_name,
        signer_email,
        signer_phone: eenRegel(signer_phone) || null,
        signer_address: eenRegel(signer_address) || null,
        signer_vat: eenRegel(signer_vat) || null,
        signature_url: null, // no longer stored separately; embedded in PDF
        signed_at: signedAt,
        ip_address: ip,
        user_agent: userAgent,
      }
      const akkoord = { voorwaarden_akkoord_op: signedAt, privacy_akkoord_op: signedAt, akkoord_details: akkoordDetails(signedAt, baseUrl(), eigenVoorwaarden) }
      let { error: sigErr } = await admin.from('contract_signatures').insert({ ...sigRij, ...akkoord })
      if (sigErr && /voorwaarden_akkoord_op|privacy_akkoord_op|akkoord_details|could not find|column/i.test(sigErr.message)) {
        ({ error: sigErr } = await admin.from('contract_signatures').insert(sigRij))
      }
      // Het contract staat al op getekend: het bewijs hoort er altijd bij, desnoods zonder de contactgegevens uit
      // het formulier. Enkel als er zeker nog geen rij staat (een weggevallen antwoord kan toch bewaard zijn).
      const alsnog = async () => {
        const { data: staatEr, error } = await admin.from('contract_signatures').select('id').eq('contract_id', contract_id).eq('signed_at', signedAt)
        if (error || staatEr?.length) return error
        return (await admin.from('contract_signatures').insert({ ...sigRij, signer_phone: null, signer_address: null, signer_vat: null, ...akkoord })).error
      }
      if (sigErr) sigErr = await alsnog()
      // Antwoordt de databank nog niet: even wachten en nog één keer. Lukt het dan nog niet, dan gaat het bewijs mee in de tijdlijn.
      if (sigErr) {
        await new Promise((r) => setTimeout(r, 1500))
        sigErr = await alsnog()
      }
      if (sigErr) {
        console.error('[sign] handtekeningrij niet bewaard:', sigErr.message)
        bewijs = { ...sigRij, ...akkoord }
      }
    } catch { }

    // ── Ingevulde veldwaarden bewaren — best effort (kolom kan ontbreken) ─────
    if (field_values && typeof field_values === 'object') {
      try { await admin.from('contracts').update({ field_values: ingevuld.waarden }).eq('id', contract_id) } catch { }
    }

    // ── Audit-log ─────────────────────────────────────────────────────────────
    if (Object.keys(ingevuld.waarden).length > 0) {
      await logContractEvent(admin, contract_id, 'filled', { actor: signer_email, ip, ua: userAgent })
    }
    await logContractEvent(admin, contract_id, 'signed', { actor: signer_email, ip, ua: userAgent, meta: { akkoord_algemene_voorwaarden: true, akkoord_privacyverklaring: true, privacy_versie: PRIVACY_VERSIE, ...(bewijs ? { bewijs } : {}) } })
    if (signedPdfPath) await logContractEvent(admin, contract_id, 'pdf_generated', { actor: signer_email, ip, ua: userAgent })

    // Facturen: elke factuur van het contract komt meteen bij "Te factureren"
    // (lib/facturatie/contract-plan-server.ts), na het antwoord aan de klant.
    waitUntil(planNaOndertekening(admin, contract_id, signer_email))

    // ── Contractarchief + interne melding — best-effort ───────────────────────
    // Onveranderlijke kopie (getekende PDF, certificaat, dossier) in de
    // beschermde archiefbucket, en één mail naar het team met beide PDF's,
    // zodat de factuur meteen kan vertrekken.
    await naOndertekening(admin, contract_id, 'tekenlink', null, signer_email)

    // ── Wij tekenen ook: een taak voor de verantwoordelijke (ClickUp, op de projectkaart) ──
    waitUntil(maakTegentekenTaak(admin, contract_id).catch((e) => console.warn('[sign] taak tegentekenen:', e instanceof Error ? e.message : e)))

    // ── Invalidate caches so admin/portal pages refresh immediately ───────────
    try {
      revalidatePath('/admin/contracts')
      revalidatePath(`/admin/contracts/${contract_id}`)
      revalidatePath('/portal/contracts')
      revalidatePath('/portal')
      if (contract.client_id) {
        revalidatePath(`/admin/clients/${contract.client_id}`)
      }
    } catch { }

    // ── Generate download URL for signed PDF ──────────────────────────────────
    let signedPdfUrl: string | null = null
    if (signedPdfPath) {
      const { data: urlData } = await admin.storage
        .from('contracts')
        .createSignedUrl(signedPdfPath, 3600 * 24) // 24h
      signedPdfUrl = urlData?.signedUrl ?? null
    }

    return NextResponse.json({ ok: true, signed_pdf_url: signedPdfUrl })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['tegentekenen'], postMetAkkoord)
