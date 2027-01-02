'use client'

import { createClient } from '@/lib/supabase/client'

/**
 * Een bestand rechtstreeks naar de opslag en daarna bewaren, in twee stappen op dezelfde route:
 * { link: true, naam, grootte } geeft een uploadlink, { pad, naam, mime } bewaart het bestand.
 * Vercel weigert alles boven 4,5 MB, dus een groter bestand mag nooit door onze eigen route.
 */
export async function laadOpViaLink<T = Record<string, unknown>>(route: string, file: File, opties: { maxMb: number; velden?: Record<string, unknown> }): Promise<T> {
  if (file.size > opties.maxMb * 1024 * 1024) throw new Error(`"${file.name}" is te groot (max ${opties.maxMb} MB).`)
  const vraag = async (body: Record<string, unknown>) => {
    const r = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...opties.velden, ...body }) })
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>
    if (!r.ok) throw new Error(typeof j.error === 'string' ? j.error : 'Opladen mislukt')
    return j
  }
  const naam = file.name || 'bijlage'
  const l = await vraag({ link: true, naam, grootte: file.size })
  // De browser kent het type van bv. een csv niet altijd: zegt de route welk type het is, dan geldt dat.
  const mime = typeof l.mime === 'string' && l.mime ? l.mime : file.type
  const { error } = await createClient().storage.from(String(l.bucket)).uploadToSignedUrl(String(l.pad), String(l.token), file, { contentType: mime || 'application/octet-stream', upsert: false })
  if (error) throw new Error(`Opladen mislukt: ${error.message}`)
  return (await vraag({ pad: l.pad, naam, mime: mime || null })) as T
}
