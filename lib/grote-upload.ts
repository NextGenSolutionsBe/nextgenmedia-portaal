'use client'

import * as tus from 'tus-js-client'
import { createClient } from '@/lib/supabase/client'

/**
 * Grote bestanden rechtstreeks van de browser naar de opslag, met een
 * ondertekende uploadlink van de server: hervatbaar in stukjes van 6 MB (TUS),
 * met terugval op een gewone upload. De app ziet de bytes nooit, dus geen
 * limiet van Vercel. Gebruikt door Opleveringen en Werkopdrachten.
 */

export type Voortgang = { geladen: number; totaal: number; fase: 'voorbereiden' | 'opladen' | 'afronden' }

export const STANDAARD_UPLOAD_MAX = 5 * 1024 * 1024 * 1024
export const TE_GROOT = 'Dit bestand is groter dan de limiet van de opslag. Zet in Supabase bij Storage > Settings de "Global file size limit" hoger (bv. 50 GB) en probeer opnieuw.'
export const isTeGroot = (e: unknown) => /413|too large|maximum allowed size|exceeded/i.test(String((e as Error)?.message ?? e))

function storageHost(): string {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
  // https://<ref>.supabase.co → https://<ref>.storage.supabase.co (aangeraden voor grote uploads)
  return url.replace(/^https:\/\/([a-z0-9]+)\.supabase\.co$/i, 'https://$1.storage.supabase.co')
}
const anonKey = () => process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

export function tusUpload(f: File, bucket: string, pad: string, token: string, onVoortgang: (g: Voortgang) => void, signaal?: AbortSignal): Promise<void> {
  return new Promise((ok, fout) => {
    const upload = new tus.Upload(f, {
      endpoint: `${storageHost()}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000, 30000],
      headers: { 'x-signature': token, apikey: anonKey(), 'x-upsert': 'false' },
      uploadDataDuringCreation: true,
      // Elke poging krijgt een nieuw pad: nooit een oude upload (naar een ander pad) hervatten.
      // Binnen één poging hervat tus wel zelf na een haperend netwerk (retryDelays).
      storeFingerprintForResuming: false,
      metadata: { bucketName: bucket, objectName: pad, contentType: f.type || 'application/octet-stream', cacheControl: '3600' },
      chunkSize: 6 * 1024 * 1024, // vereist door Supabase
      onProgress: (geladen, totaal) => onVoortgang({ geladen, totaal, fase: 'opladen' }),
      onSuccess: () => ok(),
      onError: (e) => fout(e),
    })
    signaal?.addEventListener('abort', () => { upload.abort(true).catch(() => null); fout(new DOMException('Gestopt', 'AbortError')) })
    upload.start()
  })
}

/** Terugval: gewone ondertekende upload (tot 5 GB), met voortgang via XHR. */
export function gewoneUpload(f: File, bucket: string, pad: string, token: string, onVoortgang: (g: Voortgang) => void, signaal?: AbortSignal): Promise<void> {
  return new Promise((ok, fout) => {
    const basis = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
    const url = `${basis}/storage/v1/object/upload/sign/${bucket}/${pad.split('/').map(encodeURIComponent).join('/')}?token=${encodeURIComponent(token)}`
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('apikey', anonKey())
    xhr.setRequestHeader('Authorization', `Bearer ${anonKey()}`)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onVoortgang({ geladen: e.loaded, totaal: e.total, fase: 'opladen' }) }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? ok() : fout(new Error(`Opladen mislukt (${xhr.status}): ${xhr.responseText.slice(0, 200)}`)))
    xhr.onerror = () => fout(new Error('Netwerkfout tijdens het opladen.'))
    signaal?.addEventListener('abort', () => { xhr.abort(); fout(new DOMException('Gestopt', 'AbortError')) })
    const fd = new FormData(); fd.append('cacheControl', '3600'); fd.append('', f)
    xhr.send(fd)
  })
}


/**
 * Eén bestand naar een ondertekende uploadlink. Kleine bestanden in één keer,
 * grote hervatbaar; lukt hervatbaar niet, dan een gewone upload (tot 5 GB).
 */
export async function laadOpNaarLink(o: { bestand: File; bucket: string; pad: string; token: string; onVoortgang?: (g: Voortgang) => void; signaal?: AbortSignal }): Promise<void> {
  const f = o.bestand
  const voortgang = o.onVoortgang ?? (() => undefined)
  voortgang({ geladen: 0, totaal: f.size, fase: 'opladen' })
  if (f.size <= 20 * 1024 * 1024) {
    const { error } = await createClient().storage.from(o.bucket).uploadToSignedUrl(o.pad, o.token, f, { contentType: f.type || 'application/octet-stream', upsert: false })
    if (error) throw isTeGroot(error) ? new Error(TE_GROOT) : new Error(error.message)
    voortgang({ geladen: f.size, totaal: f.size, fase: 'afronden' })
    return
  }
  try {
    await tusUpload(f, o.bucket, o.pad, o.token, voortgang, o.signaal)
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    if (isTeGroot(e)) throw new Error(TE_GROOT)
    if (f.size > STANDAARD_UPLOAD_MAX) throw new Error(`Opladen mislukt: ${(e as Error)?.message ?? e}`)
    try { await gewoneUpload(f, o.bucket, o.pad, o.token, voortgang, o.signaal) } catch (e2) { throw isTeGroot(e2) ? new Error(TE_GROOT) : e2 }
  }
  voortgang({ geladen: f.size, totaal: f.size, fase: 'afronden' })
}
