/**
 * Het zegel op de signaling van een sessie. Iedereen die een laptop mag overnemen,
 * leest en schrijft op hetzelfde kanaal; het sessie-id is daar dus geen geheim. Met
 * een sleutel per sessie (remote_sessies.sleutel, enkel voor wie ze startte, de
 * eigenaar en de laptop) weten gsm en laptop dat een bericht echt van de ander komt.
 *
 * Gedeeld door portaal, server en agent (WebCrypto), zonder imports.
 */

/** Vanaf deze agentversie. Een oudere agent kent het zegel niet: die sessie krijgt geen sleutel. */
export const ZEGEL_VANAF = '0.1.2'

/** Elk veld op een vaste plek: het kanaal mag de volgorde van de JSON veranderen. */
function inhoud(event: string, b: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const k = b.kandidaat && typeof b.kandidaat === 'object' ? (b.kandidaat as Record<string, unknown>) : null
  return new TextEncoder().encode(JSON.stringify([
    event, b.van ?? null, b.sessie_id ?? null, b.sdp ?? null, b.herstart === true, b.reden ?? null, b.scherm ?? null, b.kwaliteit ?? null,
    k ? [k.candidate ?? null, k.sdpMid ?? null, k.sdpMLineIndex ?? null, k.usernameFragment ?? null] : null,
  ])) as Uint8Array<ArrayBuffer>
}

function leesSleutel(sleutel: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(sleutel) as Uint8Array<ArrayBuffer>, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Hetzelfde bericht met zijn zegel erbij. Zonder sleutel blijft het zoals het is. */
export async function metZegel<T extends object>(sleutel: string | null, event: string, b: T): Promise<T & { zegel?: string }> {
  if (!sleutel) return b
  const mac = await crypto.subtle.sign('HMAC', await leesSleutel(sleutel), inhoud(event, b as Record<string, unknown>))
  return { ...b, zegel: [...new Uint8Array(mac)].map((x) => x.toString(16).padStart(2, '0')).join('') }
}

/** Is dit bericht verzegeld met de sleutel van deze sessie? Zonder sleutel (oudere agent) valt er niets na te kijken. */
export async function zegelKlopt(sleutel: string | null, event: string, b: object): Promise<boolean> {
  if (!sleutel) return true
  const z = (b as { zegel?: unknown }).zegel
  if (typeof z !== 'string' || !/^[0-9a-f]{64}$/.test(z)) return false
  const mac = Uint8Array.from(z.match(/../g)!, (h) => parseInt(h, 16)) as Uint8Array<ArrayBuffer>
  return crypto.subtle.verify('HMAC', await leesSleutel(sleutel), mac, inhoud(event, b as Record<string, unknown>))
}
