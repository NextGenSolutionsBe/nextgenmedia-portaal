// Een echte png-handtekening voor de tests: groot genoeg voor leesHandtekening en te stempelen op een pdf.
import { crc32, deflateSync } from 'node:zlib'

export function handtekening(): string {
  const blok = (soort: string, inhoud: Uint8Array) => { const l = Buffer.alloc(4); l.writeUInt32BE(inhoud.length); const k = Buffer.concat([Buffer.from(soort), inhoud]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(k) >>> 0); return Buffer.concat([l, k, c]) }
  const kop = Buffer.alloc(13); kop.writeUInt32BE(80, 0); kop.writeUInt32BE(22, 4); kop[8] = 8; kop[9] = 6
  const beeld = deflateSync(Buffer.from(Array.from({ length: 321 * 22 }, (_, i) => (i % 321 === 0 ? 0 : (i * i * 31) % 251))))
  return `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), blok('IHDR', kop), blok('IDAT', beeld), blok('IEND', Buffer.alloc(0))]).toString('base64')}`
}
