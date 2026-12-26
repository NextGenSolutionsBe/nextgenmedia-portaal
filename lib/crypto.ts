import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes, createHash, hkdfSync } from 'crypto'
import { leesSleutel } from '@/lib/twofa/geheimen'

// AES-256-GCM versleuteling voor gevoelige secrets (Google-koppelingen, Framer API key,
// rijksregisternummer en IBAN). De sleutel is BLOG_ENC_KEY als die ingevuld is, en anders een
// eigen sleutel die (HKDF, dus niet terug te rekenen) uit TOTP_ENC_KEY komt.
//
// 25 dec 2026: in productie bestaat BLOG_ENC_KEY, maar leeg. Alles stond dus onversleuteld in de
// databank ('plain:'). Sindsdien schrijft de app met de afgeleide sleutel, en wat nog 'plain:' was,
// zet lib/versleutel-rest-server.ts om. Zet de app daarom nooit terug naar een versie van voor
// 8e8d2aa (25 dec 2026): die kan deze waarden niet lezen. TOTP_ENC_KEY wijzigen = alles opnieuw koppelen.

/** Alle sleutels waarmee iets versleuteld kan zijn; de eerste is die om mee te schrijven. */
function sleutels(): Buffer[] {
  const uit: Buffer[] = []
  // Sleutel normaliseren naar 32 bytes via SHA-256 (accepteert elke lengte).
  if (process.env.BLOG_ENC_KEY) uit.push(createHash('sha256').update(process.env.BLOG_ENC_KEY).digest())
  const basis = leesSleutel()
  if (basis) uit.push(Buffer.from(hkdfSync('sha256', basis, Buffer.alloc(0), 'ngm-app-geheimen', 32)))
  return uit
}

/** Versleutelt een geheim. Geeft 'enc:<iv>:<tag>:<data>' of 'plain:<data>'. */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return ''
  const [k] = sleutels()
  if (!k) return `plain:${plaintext}`
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', k, iv)
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `enc:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`
}

/** Ontsleutelt een waarde uit encryptSecret. Leeg → ''. Niet te lezen → '' (zie `isOnleesbaar`). */
export function decryptSecret(stored: string | null | undefined): string {
  if (!stored) return ''
  if (stored.startsWith('plain:')) return stored.slice(6)
  if (!stored.startsWith('enc:')) return stored // legacy/onbekend → ongewijzigd
  const [, ivB64, tagB64, dataB64] = stored.split(':')
  for (const k of sleutels()) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(ivB64, 'base64'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
    } catch { /* andere sleutel, of beschadigd */ }
  }
  console.error('[crypto] een versleutelde waarde is hier niet te lezen (sleutel ontbreekt of is veranderd)')
  return ''
}

/**
 * Versleuteld bewaard, maar in deze omgeving niet te lezen (bv. een preview zonder sleutel). Dat is
 * iets anders dan "er staat niets": wie dat verwart, wist een werkende koppeling of een gegeven.
 */
export function isOnleesbaar(stored: string | null | undefined): boolean {
  return isEncrypted(stored) && !decryptSecret(stored)
}

/** Is deze opslagwaarde echt versleuteld (niet plain)? */
export function isEncrypted(stored: string | null | undefined): boolean {
  return !!stored && stored.startsWith('enc:')
}
