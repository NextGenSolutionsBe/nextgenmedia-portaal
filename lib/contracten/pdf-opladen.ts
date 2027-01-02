'use client'

import { createClient } from '@/lib/supabase/client'
import { MAX_PDF_MB, pdfTeGroot } from '@/lib/upload'
import { laadOpViaLink } from '@/lib/opladen-via-link'

/**
 * Een contract- of templatepdf rechtstreeks naar de opslag (tot 10 MB) en het pad
 * terug. Het aanmaken (POST /api/admin/contracts of contract-templates met `pdf_pad`)
 * haalt de pdf daar op. Zo weigert Vercel niets meer boven 4 MB.
 */
export async function laadContractPdfOp(file: File): Promise<string> {
  if (pdfTeGroot(file)) throw new Error(`PDF te groot — max ${MAX_PDF_MB} MB.`)
  const naam = /\.pdf$/i.test(file.name) ? file.name : `${file.name}.pdf`
  const r = await fetch('/api/admin/contracts/upload-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam, grootte: file.size }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Opladen mislukt')
  const { error } = await createClient().storage.from(j.bucket).uploadToSignedUrl(j.pad, j.token, file, { contentType: 'application/pdf', upsert: false })
  if (error) throw new Error(`Opladen mislukt: ${error.message}`)
  return j.pad as string
}

/**
 * Een bijlage bij een contract (getekende pdf, bestelbon, foto, mail) tot 10 MB:
 * eerst een uploadlink, dan rechtstreeks naar de opslag, dan registreren.
 */
export async function laadContractBijlageOp(contractId: string, file: File): Promise<void> {
  await laadOpViaLink(`/api/admin/contracts/${contractId}/bijlagen`, file, { maxMb: MAX_PDF_MB })
}
