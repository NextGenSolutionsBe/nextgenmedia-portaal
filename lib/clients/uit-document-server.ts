import 'server-only'
import { geldigOffertePad } from '@/lib/offertes'
import { KLANT_JSON, klantUitAntwoord, type KlantUitDocument } from './uit-document'
import { nietTeLezen } from '@/lib/leesfout'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

/**
 * De klant uit een pdf laten lezen (contract of offerte), met Claude. Enkel de
 * pdf gaat naar de AI, niets wordt bewaard: het antwoord is een voorstel voor de
 * klantkiezer.
 */

export class KlantDocFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const MODEL = () => process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6'
/** De AI aanvaardt ±32 MB per vraag; base64 maakt het een derde groter. */
const MAX_LEZEN = 15 * 1024 * 1024

export type DocSoort = 'contract' | 'offerte' | 'document'

export async function leesKlantUitPdf(bytes: Uint8Array, soort: DocSoort): Promise<KlantUitDocument | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new KlantDocFout('AI niet geconfigureerd in deze omgeving.', 503)
  if (!bytes.length || bytes.length > MAX_LEZEN) return null
  if (Buffer.from(bytes.slice(0, 1024)).toString('latin1').indexOf('%PDF') === -1) throw new KlantDocFout('Dit is geen PDF.')
  const wat = soort === 'offerte' ? 'een offerte' : soort === 'contract' ? 'een contract' : 'een document'
  const prompt = `Dit is ${wat} tussen NextGen Agency BV (handelsnamen NextGenMedia en NextGenSolutions, Kempische Steenweg 293/16 B, 3500 Hasselt, btw BE1044.961.303; zaakvoerders Marco Castermans, Bram Reinquin en Chiara Walmagh) en een andere partij: de klant.

Geef de gegevens van die andere partij zoals ze in het document staan. Nooit die van NextGen Agency BV, NextGenMedia of NextGenSolutions, en nooit Marco, Bram of Chiara als contactpersoon.

Geef UITSLUITEND geldige JSON:
{
  "klant": ${KLANT_JSON}
}

Staat er geen andere partij in het document, geef dan {"klant": null}. Verzin niets: wat niet in het document staat, wordt null.`
  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(), max_tokens: 600,
        messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: prompt }] }],
      }),
    })
  } catch { throw new KlantDocFout('Kan de AI-dienst niet bereiken.', 502) }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new KlantDocFout(`AI-fout: ${json?.error?.message || `HTTP ${res.status}`}`, 502)
  const text: string = (json?.content ?? []).map((b: { text?: string }) => b.text ?? '').join('')
  return klantUitAntwoord(text)
}

/** Waar de pdf staat: een net opgeladen contract of offerte, of de pdf van een bestaand contract. */
export type DocBron =
  | { soort: 'contract_upload'; pad: string }
  | { soort: 'offerte_upload'; pad: string }
  | { soort: 'contract'; id: string }
  | { soort: 'algemeen_contract'; id: string }

export function leesDocBron(b: Record<string, unknown>): DocBron | null {
  const pad = typeof b.pad === 'string' ? b.pad : ''
  const id = typeof b.id === 'string' ? b.id : ''
  if (b.soort === 'contract_upload' && /^opladen\/[0-9a-f-]{36}\.pdf$/i.test(pad)) return { soort: 'contract_upload', pad }
  if (b.soort === 'offerte_upload' && geldigOffertePad(pad)) return { soort: 'offerte_upload', pad }
  if (b.soort === 'contract' && /^[0-9a-f-]{36}$/i.test(id)) return { soort: 'contract', id }
  if (b.soort === 'algemeen_contract' && /^[0-9a-f-]{36}$/i.test(id)) return { soort: 'algemeen_contract', id }
  return null
}

async function download(admin: Admin, bucket: string, pad: string): Promise<Uint8Array> {
  const { data, error } = await admin.storage.from(bucket).download(pad)
  if (error || !data) throw new KlantDocFout('De pdf is niet (volledig) opgeladen.', 404)
  return new Uint8Array(await data.arrayBuffer())
}

/** De pdf ophalen en de klant laten lezen. Rechten controleert de route. */
export async function klantUitBron(admin: Admin, bron: DocBron): Promise<KlantUitDocument | null> {
  if (bron.soort === 'contract_upload') return leesKlantUitPdf(await download(admin, 'contracts', bron.pad), 'contract')
  if (bron.soort === 'offerte_upload') {
    const { OFFERTE_BUCKET } = await import('@/lib/offertes')
    return leesKlantUitPdf(await download(admin, OFFERTE_BUCKET, bron.pad), 'offerte')
  }
  if (bron.soort === 'algemeen_contract') {
    // Het opgeladen origineel (nooit een getekende kopie): daar staat de andere partij zoals ze het aanleverde.
    const { data: a, error: aFout } = await admin.from('algemene_contracten').select('bestand_pad').eq('id', bron.id).maybeSingle()
    nietTeLezen(aFout)
    if (!a?.bestand_pad) throw new KlantDocFout('Dit contract heeft geen pdf.', 404)
    return leesKlantUitPdf(await download(admin, 'algemene-contracten', a.bestand_pad as string), 'document')
  }
  const { data: c, error: cFout } = await admin.from('contracts').select('id, pdf_path').eq('id', bron.id).maybeSingle()
  nietTeLezen(cFout)
  if (!c?.pdf_path) throw new KlantDocFout('Dit contract heeft geen pdf.', 404)
  return leesKlantUitPdf(await download(admin, 'contracts', c.pdf_path as string), 'contract')
}
