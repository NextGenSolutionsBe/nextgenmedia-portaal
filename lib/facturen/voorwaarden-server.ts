// De pdf van de algemene voorwaarden lezen (server-only), voor de bijlage bij Peppol.
// Eerst uit het bestand in public/ (mee in de functie via outputFileTracingIncludes),
// anders van de eigen website. Per serverinstantie onthouden.
import 'server-only'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { VOORWAARDEN_PAD, VOORWAARDEN_URL } from './voorwaarden'

let cache: Uint8Array | null = null

export async function voorwaardenPdf(): Promise<Uint8Array | null> {
  if (cache) return cache
  try {
    cache = new Uint8Array(await readFile(path.join(process.cwd(), 'public', ...VOORWAARDEN_PAD.split('/').filter(Boolean))))
    return cache
  } catch { /* niet in de functie: van de website */ }
  try {
    const r = await fetch(VOORWAARDEN_URL, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    const b = new Uint8Array(await r.arrayBuffer())
    if (b.length < 1000 || String.fromCharCode(...b.slice(0, 4)) !== '%PDF') return null
    cache = b
    return cache
  } catch { return null }
}
