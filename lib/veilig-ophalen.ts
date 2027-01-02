// Een adres ophalen dat een mens of een ander systeem ingaf (website van een lead, monitor van
// Care). Bewust zonder 'server-only': scripts gebruiken het ook. Security review, 25 dec 2026.
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

// Alles wat geen gewoon adres op het internet is: eigen machine, intern netwerk, metadata, multicast.
const DICHT = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) DICHT.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) DICHT.addSubnet(net, bits, 'ipv6')

/** Is dit IP-adres een gewoon, publiek adres? IPv4 in een IPv6-jasje (::ffff:127.0.0.1) telt als IPv4. */
export function isPubliekIp(ip: string): boolean {
  const kaal = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const v4 = kaal.match(/^::(?:ffff:(?:0:)?)?(\d+\.\d+\.\d+\.\d+)$/)?.[1]
  if (v4) return isPubliekIp(v4)
  const hex = kaal.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
  if (hex) { const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16); return isPubliekIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`) }
  const soort = isIP(kaal)
  return soort === 4 ? !DICHT.check(kaal, 'ipv4') : soort === 6 ? !DICHT.check(kaal, 'ipv6') : false
}

export type Zoek = (host: string) => Promise<{ address: string }[]>
const zoekEcht: Zoek = (host) => lookup(host, { all: true })

/** Mag de server dit adres openen? Enkel http(s), zonder login in het adres, en elk IP-adres erachter publiek. */
export async function controleerAdres(adres: string | URL, opties: { enkelHttps?: boolean; zoek?: Zoek } = {}): Promise<URL> {
  const u = new URL(adres)
  if (u.protocol !== 'https:' && (opties.enkelHttps || u.protocol !== 'http:')) throw new Error('Enkel een gewoon webadres kan nagekeken worden')
  if (u.username || u.password) throw new Error('Een adres met een login erin kan niet nagekeken worden')
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const adressen = isIP(host) ? [{ address: host }] : await (opties.zoek ?? zoekEcht)(host)
  if (!adressen.length || !adressen.every((a) => isPubliekIp(a.address))) throw new Error('Dit adres staat niet op het publieke internet')
  return u
}

/**
 * fetch() voor een adres van buiten: kijkt elk adres na vóór het vertrekt, ook elke doorverwijzing
 * (hoogstens vijf), zodat niemand onze server naar een intern adres kan sturen.
 */
export async function veiligOphalen(adres: string, init: RequestInit = {}, opties: { enkelHttps?: boolean; maxOmleidingen?: number; zoek?: Zoek } = {}): Promise<Response> {
  let u = await controleerAdres(adres, opties)
  for (let n = 0; ; n++) {
    init.signal?.throwIfAborted()
    const r = await fetch(u, { ...init, redirect: 'manual' })
    const naar = [301, 302, 303, 307, 308].includes(r.status) ? r.headers.get('location') : null
    if (!naar) return r
    void r.body?.cancel().catch(() => {})
    if (n >= (opties.maxOmleidingen ?? 5)) throw new Error('Te veel doorverwijzingen')
    u = await controleerAdres(new URL(naar, u), opties)
  }
}

/** De tekst van een antwoord, hoogstens `max` bytes (een eindeloze pagina mag de server niet vullen). */
export async function leesTekst(r: Response, max = 2_000_000): Promise<string> {
  if (!r.body) return ''
  const lezer = r.body.getReader(), stukken: Uint8Array[] = []
  let n = 0
  while (n < max) {
    const { done, value } = await lezer.read()
    if (done) break
    stukken.push(value); n += value.length
  }
  void lezer.cancel().catch(() => {})
  return new TextDecoder().decode(Buffer.concat(stukken).subarray(0, max))
}
